import { NextResponse } from 'next/server'
import forge from 'node-forge'
import { isAllowedCaRepositoryUrl } from '@/lib/cert-url-guard'
import { verifyCertificateChainAgainstRoots } from '@/lib/pdf-signature-verify'

export const runtime = 'nodejs'

const MAX_CERT_COUNT = 6
const MAX_PEM_CHARS = 12_000
const MAX_FETCH_BYTES = 2 * 1024 * 1024 // 2 MB cap for CA certs / CRLs
const FETCH_TIMEOUT_MS = 4500

/**
 * Extracts http(s) URLs embedded inside an X.509 extension's raw ASN.1/string value
 * (Authority Information Access caIssuers or CRL Distribution Points).
 */
function extractUrlsFromExtension(cert: forge.pki.Certificate, extName: string): string[] {
  const ext = cert.getExtension(extName) as { value?: string } | null
  if (!ext || typeof ext.value !== 'string') return []
  const matches = ext.value.match(/https?:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/g) ?? []
  return Array.from(new Set(matches.map((u) => u.replace(/[),;]+$/, ''))))
}

async function safeFetchCaBytes(url: string): Promise<Uint8Array | null> {
  if (!isAllowedCaRepositoryUrl(url)) return null
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { Accept: 'application/pkix-cert, application/pkix-crl, application/octet-stream, */*' },
    })
    if (!res.ok) return null
    const contentLen = Number(res.headers.get('content-length') ?? '0')
    if (contentLen > MAX_FETCH_BYTES) return null

    const buf = await res.arrayBuffer()
    if (buf.byteLength === 0 || buf.byteLength > MAX_FETCH_BYTES) return null
    return new Uint8Array(buf)
  } catch {
    return null
  }
}

function parseCertificateBytes(bytes: Uint8Array): forge.pki.Certificate | null {
  try {
    const text = Buffer.from(bytes).toString('latin1')
    if (text.includes('-----BEGIN CERTIFICATE-----')) {
      return forge.pki.certificateFromPem(text)
    }
    const asn1 = forge.asn1.fromDer(text, { strict: false, parseAllBytes: false } as unknown as boolean)
    return forge.pki.certificateFromAsn1(asn1)
  } catch {
    // Handle raw Base64 .cer files without PEM headers (common on Indian CCA portals)
    try {
      const cleaned = Buffer.from(bytes).toString('ascii').replace(/\s+/g, '')
      if (/^[A-Za-z0-9+/=]+$/.test(cleaned) && cleaned.length > 200) {
        const wrapped = cleaned.match(/.{1,64}/g)?.join('\n') ?? cleaned
        return forge.pki.certificateFromPem(
          `-----BEGIN CERTIFICATE-----\n${wrapped}\n-----END CERTIFICATE-----`,
        )
      }
    } catch {
      return null
    }
    return null
  }
}

/**
 * Checks whether a target leaf serial number appears inside an X.509 DER/PEM CRL.
 * Returns 'revoked' | 'good' | 'unavailable'.
 */
function checkSerialInCrlBytes(
  crlBytes: Uint8Array,
  targetSerialHex: string,
): 'revoked' | 'good' | 'unavailable' {
  try {
    let derBinary = Buffer.from(crlBytes).toString('latin1')
    if (derBinary.includes('-----BEGIN X509 CRL-----')) {
      const b64 = derBinary
        .replace(/-----BEGIN X509 CRL-----/g, '')
        .replace(/-----END X509 CRL-----/g, '')
        .replace(/\s+/g, '')
      derBinary = forge.util.decode64(b64)
    }
    const rootAsn1 = forge.asn1.fromDer(derBinary, {
      strict: false,
      parseAllBytes: false,
    } as unknown as boolean)
    if (!Array.isArray(rootAsn1.value) || rootAsn1.value.length < 1) return 'unavailable'
    const tbsCertList = rootAsn1.value[0] as forge.asn1.Asn1
    if (!Array.isArray(tbsCertList.value)) return 'unavailable'

    const normalizedTarget = targetSerialHex.replace(/^0+/, '').toLowerCase()

    // In TBSCertList, revokedCertificates is an optional SEQUENCE OF SEQUENCE { userCertificate INTEGER, revocationDate Time, ... }
    for (const child of tbsCertList.value as forge.asn1.Asn1[]) {
      if (
        child.tagClass === forge.asn1.Class.UNIVERSAL &&
        child.type === forge.asn1.Type.SEQUENCE &&
        Array.isArray(child.value) &&
        child.value.length > 0
      ) {
        const firstEntry = child.value[0] as forge.asn1.Asn1
        if (
          firstEntry.tagClass === forge.asn1.Class.UNIVERSAL &&
          firstEntry.type === forge.asn1.Type.SEQUENCE &&
          Array.isArray(firstEntry.value) &&
          firstEntry.value[0]?.type === forge.asn1.Type.INTEGER
        ) {
          for (const revokedItem of child.value as forge.asn1.Asn1[]) {
            const fields = Array.isArray(revokedItem.value)
              ? (revokedItem.value as forge.asn1.Asn1[])
              : []
            const serialNode = fields[0]
            if (serialNode && typeof serialNode.value === 'string') {
              const serialHex = forge.util
                .bytesToHex(serialNode.value)
                .replace(/^0+/, '')
                .toLowerCase()
              if (serialHex === normalizedTarget) {
                return 'revoked'
              }
            }
          }
          return 'good'
        }
      }
    }
    // Valid CRL with zero revoked entries
    return 'good'
  } catch {
    return 'unavailable'
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { certPems?: unknown }
    if (!Array.isArray(body?.certPems) || body.certPems.length === 0) {
      return NextResponse.json({ error: 'certPems array is required' }, { status: 400 })
    }
    if (body.certPems.length > MAX_CERT_COUNT) {
      return NextResponse.json({ error: 'Too many certificates' }, { status: 400 })
    }

    const certs: forge.pki.Certificate[] = []
    for (const item of body.certPems) {
      if (typeof item !== 'string' || item.length > MAX_PEM_CHARS) {
        return NextResponse.json({ error: 'Invalid certificate PEM' }, { status: 400 })
      }
      try {
        certs.push(forge.pki.certificateFromPem(item))
      } catch {
        return NextResponse.json({ error: 'Malformed X.509 certificate PEM' }, { status: 400 })
      }
    }

    const leaf = certs[0]
    let chainRes = verifyCertificateChainAgainstRoots(leaf, certs)
    let fetchedIntermediates = 0

    // Step 3 (Online AIA Completion): If the PDF omitted intermediate Sub-CA certs,
    // fetch up to 2 hops via Authority Information Access (caIssuers) from allowlisted CA hosts
    // and cryptographically verify the completed chain against CCA India Root CAs.
    if (!chainRes.rootTrusted) {
      const visitedUrls = new Set<string>()
      let frontier: forge.pki.Certificate[] = [...certs]

      for (let hop = 0; hop < 2 && !chainRes.rootTrusted; hop++) {
        const nextFrontier: forge.pki.Certificate[] = []
        for (const c of frontier) {
          const aiaUrls = extractUrlsFromExtension(c, 'authorityInfoAccess')
            .filter((u) => /\.(cer|crt|der|pem)(\?|$)/i.test(u) || /caissuers|issuer|cert/i.test(u))
            .slice(0, 2)

          for (const url of aiaUrls) {
            if (visitedUrls.has(url)) continue
            visitedUrls.add(url)
            const fetchedBytes = await safeFetchCaBytes(url)
            if (!fetchedBytes) continue
            const parsed = parseCertificateBytes(fetchedBytes)
            if (!parsed) continue
            if (!certs.some((existing) => existing.serialNumber === parsed.serialNumber)) {
              certs.push(parsed)
              nextFrontier.push(parsed)
              fetchedIntermediates++
            }
          }
        }
        chainRes = verifyCertificateChainAgainstRoots(leaf, certs)
        if (nextFrontier.length === 0) break
        frontier = nextFrontier
      }
    }

    // Step 4 (Online Live CRL Revocation Check): Check leaf serial against allowlisted CA CRL
    let revocationStatus: 'good' | 'revoked' | 'unavailable' = 'unavailable'
    const crlUrls = extractUrlsFromExtension(leaf, 'cRLDistributionPoints').slice(0, 2)
    for (const crlUrl of crlUrls) {
      const crlBytes = await safeFetchCaBytes(crlUrl)
      if (!crlBytes) continue
      const result = checkSerialInCrlBytes(crlBytes, leaf.serialNumber)
      if (result !== 'unavailable') {
        revocationStatus = result
        break
      }
    }

    return NextResponse.json({
      chainVerified: chainRes.chainVerified,
      rootTrusted: chainRes.rootTrusted,
      trustedRootName: chainRes.trustedRootName ?? null,
      fetchedIntermediates,
      revocationStatus,
      checkedAt: new Date().toISOString(),
    })
  } catch {
    return NextResponse.json({ error: 'Verification request failed' }, { status: 400 })
  }
}
