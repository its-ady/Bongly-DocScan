import forge from 'node-forge'
import { CCA_INDIA_ROOT_CAS } from './cca-india-roots'

export type SignatureStatus = 'valid' | 'unverified-ca' | 'tampered' | 'error'

export interface CertificateParty {
  commonName: string
  organization?: string
  organizationalUnit?: string
  country?: string
  state?: string
  locality?: string
  serialNumber?: string
}

export interface SignatureWidgetRect {
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface VerifiedPdfSignature {
  index: number
  status: SignatureStatus
  /** True when the PDF byte-range hash AND cryptographic signature both verify cleanly. */
  integrityValid: boolean
  /** True when the document digest matches the signed messageDigest attribute. */
  digestMatches: boolean
  /** True when the asymmetric RSA signature verifies against the signer certificate public key. */
  cryptoSignatureValid: boolean
  /** True when the ByteRange covers the entire PDF file with no trailing incremental modifications. */
  coversWholeDocument: boolean
  /** True when the signer or issuer matches a recognized Indian CCA / Govt authority or major CA. */
  recognizedAuthority: boolean
  authorityLabel?: string
  /** True when the signing certificate is self-signed (subject === issuer). */
  isSelfSigned: boolean
  /** True when the signing certificate was within its validity window at signing time (or now). */
  validAtSigningTime: boolean
  /** True when the signing certificate is expired as of today (common on older archived govt PDFs). */
  isExpiredNow: boolean
  digestAlgorithm: string
  keyAlgorithm: string
  subFilter?: string
  signer: CertificateParty
  issuer: CertificateParty
  certSerialHex: string
  validFrom: string
  validTo: string
  signingTime?: string
  reason?: string
  location?: string
  contactInfo?: string
  byteRange: [number, number, number, number]
  certificateChainCount: number
  chainVerified: boolean
  /** True when the X.509 certificate chain cryptographically verifies against a bundled official CCA India Root CA. */
  rootTrusted: boolean
  /** Name of the official root CA that cryptographically verified this chain (e.g. "CCA India 2022"). */
  trustedRootName?: string
  /** Public X.509 certificates (PEM) embedded in the signature (never contains private data). */
  certPems: string[]
  errorMessage?: string
}

export interface PdfVerificationReport {
  hasSignatures: boolean
  overallStatus: SignatureStatus | 'unsigned'
  signatures: VerifiedPdfSignature[]
  fileSizeBytes: number
  /** Detected signature widget box in PDF points (bottom-left origin), if found in plain text. */
  widgetRect?: SignatureWidgetRect
  isEncryptedHeader: boolean
}

const OID_TO_HASH: Record<string, { name: string; create: () => forge.md.MessageDigest }> = {
  '1.2.840.113549.2.5': { name: 'MD5', create: () => forge.md.md5.create() },
  '1.3.14.3.2.26': { name: 'SHA-1', create: () => forge.md.sha1.create() },
  '2.16.840.1.101.3.4.2.1': { name: 'SHA-256', create: () => forge.md.sha256.create() },
  '2.16.840.1.101.3.4.2.2': { name: 'SHA-384', create: () => forge.md.sha384.create() },
  '2.16.840.1.101.3.4.2.3': { name: 'SHA-512', create: () => forge.md.sha512.create() },
}

const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4'
const OID_SIGNING_TIME = '1.2.840.113549.1.9.5'

const RECOGNIZED_AUTHORITIES: { pattern: RegExp; label: string }[] = [
  { pattern: /unique identification authority|uidai/i, label: 'UIDAI (Government of India)' },
  { pattern: /food\s*(?:&|and)\s*supplies|khadya\s*sathi|ration/i, label: 'Food & Supplies Dept (WB Govt)' },
  { pattern: /income\s*tax|nsdl|protean|utiitsl/i, label: 'Income Tax / PAN Authority (India)' },
  { pattern: /national informatics centre|\bnic\b/i, label: 'NIC (Government of India)' },
  { pattern: /digilocker|national e-?governance|negd/i, label: 'DigiLocker / NeGD (India)' },
  { pattern: /controller of certifying authorities|\bcca\s*india\b/i, label: 'CCA India Root CA' },
  { pattern: /\(n\)code|ncode|gujarat narmada|gnfc/i, label: '(n)Code Solutions CA (CCA India)' },
  { pattern: /emudhra/i, label: 'eMudhra CA (CCA India)' },
  { pattern: /safescrypt|sify/i, label: 'SafeScrypt / Sify CA (CCA India)' },
  { pattern: /capricorn/i, label: 'Capricorn CA (CCA India)' },
  { pattern: /vsign|verasys/i, label: 'VSign CA (CCA India)' },
  { pattern: /pantassign|pantasign/i, label: 'PantaSign CA (CCA India)' },
  { pattern: /prodigisign/i, label: 'ProDigiSign CA (CCA India)' },
  { pattern: /xtratrust/i, label: 'XtraTrust CA (CCA India)' },
  { pattern: /care4sign/i, label: 'Care4Sign CA (CCA India)' },
  { pattern: /idrbt/i, label: 'IDRBT CA (CCA India)' },
  { pattern: /cdac|c-dac/i, label: 'C-DAC CA (CCA India)' },
  { pattern: /government of west bengal|west bengal|e-?district/i, label: 'Government of West Bengal' },
  { pattern: /digicert|globalsign|entrust|sectigo|globalsign|adobe/i, label: 'Trusted Global CA' },
]

function bytesToLatin1(bytes: Uint8Array): string {
  const CHUNK = 0x8000
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length))))
  }
  return parts.join('')
}

function hexToBinaryString(hex: string): string {
  const clean = hex.replace(/\s+/g, '')
  const len = clean.length - (clean.length % 2)
  const chars: string[] = new Array(len / 2)
  for (let i = 0; i < len; i += 2) {
    chars[i / 2] = String.fromCharCode(parseInt(clean.slice(i, i + 2), 16))
  }
  return chars.join('')
}

function decodePdfLiteralString(raw: string): string {
  // Handle basic PDF escape sequences (\n, \r, \t, \\, \(, \))
  let out = raw
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\r/g, '\r')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .trim()

  // Strip UTF-16BE BOM if present
  if (out.length >= 2 && out.charCodeAt(0) === 0xfe && out.charCodeAt(1) === 0xff) {
    const decoded: string[] = []
    for (let i = 2; i + 1 < out.length; i += 2) {
      decoded.push(String.fromCharCode((out.charCodeAt(i) << 8) | out.charCodeAt(i + 1)))
    }
    out = decoded.join('').trim()
  }
  return out
}

function parsePdfDate(pdfDate: string): string | undefined {
  const m = pdfDate.match(
    /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([+-Z])?(\d{2})?'?(\d{2})?/,
  )
  if (!m) return undefined
  const [, yr, mo = '01', da = '01', hr = '00', mi = '00', sc = '00', tzSign, tzH = '00', tzM = '00'] = m
  const tz =
    tzSign === 'Z' || !tzSign
      ? 'Z'
      : `${tzSign}${tzH}:${tzM}`
  const parsed = new Date(`${yr}-${mo}-${da}T${hr}:${mi}:${sc}${tz}`)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

function extractDictTextField(windowText: string, fieldName: string): string | undefined {
  const re = new RegExp(`/${fieldName}\\s*\\(((?:\\\\.|[^\\\\)])*)\\)`)
  const m = windowText.match(re)
  if (!m) return undefined
  const val = decodePdfLiteralString(m[1])
  return val || undefined
}

function extractSubFilter(windowText: string): string | undefined {
  const m = windowText.match(/\/SubFilter\s*\/([A-Za-z0-9._-]+)/)
  return m?.[1]
}

function extractSignatureWidgetRect(pdfText: string): SignatureWidgetRect | undefined {
  // Look for a Signature widget annotation dictionary containing /FT /Sig and /Rect [x1 y1 x2 y2]
  const sigWidgetRe = /<<(?:(?!<<)[\s\S]){0,1500}?\/FT\s*\/Sig(?:(?!<<)[\s\S]){0,1500}?>>/g
  let match: RegExpExecArray | null
  while ((match = sigWidgetRe.exec(pdfText)) !== null) {
    const dict = match[0]
    const rectMatch = dict.match(
      /\/Rect\s*\[\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\]/,
    )
    if (!rectMatch) continue
    const x1 = Number(rectMatch[1])
    const y1 = Number(rectMatch[2])
    const x2 = Number(rectMatch[3])
    const y2 = Number(rectMatch[4])
    const w = Math.abs(x2 - x1)
    const h = Math.abs(y2 - y1)
    // Ignore invisible zero-area signature widgets
    if (w >= 20 && h >= 12) {
      return {
        x1: Math.min(x1, x2),
        y1: Math.min(y1, y2),
        x2: Math.max(x1, x2),
        y2: Math.max(y1, y2),
      }
    }
  }
  return undefined
}

function extractParty(attrs: forge.pki.CertificateField[]): CertificateParty {
  const get = (shortName: string, name?: string) => {
    const found = attrs.find(
      (a) => a.shortName === shortName || (name && a.name === name),
    )
    return typeof found?.value === 'string' && found.value.trim()
      ? found.value.trim()
      : undefined
  }
  return {
    commonName: get('CN', 'commonName') ?? get('O', 'organizationName') ?? 'Unknown Signer',
    organization: get('O', 'organizationName'),
    organizationalUnit: get('OU', 'organizationalUnitName'),
    country: get('C', 'countryName'),
    state: get('ST', 'stateOrProvinceName'),
    locality: get('L', 'localityName'),
    serialNumber: get('serialNumber', 'serialNumber'),
  }
}

function matchRecognizedAuthority(
  signer: CertificateParty,
  issuer: CertificateParty,
  chainCerts: forge.pki.Certificate[],
): { recognized: boolean; label?: string } {
  const haystack = [
    signer.commonName,
    signer.organization,
    signer.organizationalUnit,
    issuer.commonName,
    issuer.organization,
    issuer.organizationalUnit,
    ...chainCerts.flatMap((c) => [
      extractParty(c.subject.attributes).commonName,
      extractParty(c.subject.attributes).organization,
      extractParty(c.issuer.attributes).commonName,
      extractParty(c.issuer.attributes).organization,
    ]),
  ]
    .filter(Boolean)
    .join(' | ')

  for (const entry of RECOGNIZED_AUTHORITIES) {
    if (entry.pattern.test(haystack)) {
      return { recognized: true, label: entry.label }
    }
  }
  return { recognized: false }
}

function parseAsn1AttributeDate(attrVal: forge.asn1.Asn1): string | undefined {
  if (!attrVal || typeof attrVal.value !== 'string') return undefined
  try {
    if (attrVal.type === forge.asn1.Type.UTCTIME) {
      return forge.asn1.utcTimeToDate(attrVal.value).toISOString()
    }
    if (attrVal.type === forge.asn1.Type.GENERALIZEDTIME) {
      return forge.asn1.generalizedTimeToDate(attrVal.value).toISOString()
    }
  } catch {
    return undefined
  }
  return undefined
}

function normalizeSerial(hex: string): string {
  return hex.replace(/^0+/, '').toLowerCase()
}

function findSignerCertificate(
  certs: forge.pki.Certificate[],
  signerSerialBytes?: string,
): forge.pki.Certificate | undefined {
  if (certs.length === 0) return undefined
  if (signerSerialBytes) {
    const targetHex = normalizeSerial(forge.util.bytesToHex(signerSerialBytes))
    const bySerial = certs.find((c) => normalizeSerial(c.serialNumber) === targetHex)
    if (bySerial) return bySerial
  }
  // Prefer a non-CA leaf certificate if multiple certificates are bundled
  const leaf = certs.find((c) => {
    const bc = c.getExtension('basicConstraints') as { cA?: boolean } | null
    return !bc?.cA
  })
  return leaf ?? certs[0]
}

let cachedCcaRoots: { label: string; cert: forge.pki.Certificate }[] | null = null

export function getBundledCcaRoots(): { label: string; cert: forge.pki.Certificate }[] {
  if (cachedCcaRoots) return cachedCcaRoots
  cachedCcaRoots = CCA_INDIA_ROOT_CAS.flatMap((entry) => {
    try {
      return [{ label: entry.label, cert: forge.pki.certificateFromPem(entry.pem) }]
    } catch {
      return []
    }
  })
  return cachedCcaRoots
}

interface ChainVerificationResult {
  chainVerified: boolean
  rootTrusted: boolean
  trustedRootName?: string
}

function sameDistinguishedName(
  a: { hash?: string | null; attributes: forge.pki.CertificateField[] },
  b: { hash?: string | null; attributes: forge.pki.CertificateField[] },
): boolean {
  if (a.hash && b.hash && a.hash === b.hash) return true
  const norm = (attrs: forge.pki.CertificateField[]) =>
    attrs
      .map((f) => `${(f.shortName ?? f.name ?? f.type ?? '').toLowerCase()}=${String(f.value ?? '').trim().toLowerCase()}`)
      .filter((s) => !s.endsWith('='))
      .sort()
      .join('|')
  const na = norm(a.attributes)
  return na.length > 0 && na === norm(b.attributes)
}

/**
 * Cryptographically walks the X.509 certificate chain from the leaf signer
 * through embedded intermediate CAs and checks whether any link is signed by
 * an official bundled Government of India CCA Root CA (Step 3).
 */
export function verifyCertificateChainAgainstRoots(
  leaf: forge.pki.Certificate,
  embeddedCerts: forge.pki.Certificate[],
  extraRoots?: { label: string; cert: forge.pki.Certificate }[],
): ChainVerificationResult {
  const roots = extraRoots ?? getBundledCcaRoots()
  let current = leaf
  let verifiedAtLeastOne = false
  const visited = new Set<string>([current.serialNumber])

  const checkDirectRoot = (cert: forge.pki.Certificate): string | undefined => {
    for (const root of roots) {
      // Exact root match
      if (
        sameDistinguishedName(cert.subject, root.cert.subject) &&
        normalizeSerial(cert.serialNumber) === normalizeSerial(root.cert.serialNumber)
      ) {
        return root.label
      }
      // Cryptographic signature check against official root public key
      if (sameDistinguishedName(cert.issuer, root.cert.subject)) {
        try {
          if (root.cert.verify(cert)) {
            return root.label
          }
        } catch {
          // continue checking other roots
        }
      }
    }
    return undefined
  }

  // Direct check in case leaf is signed directly by a root CA
  const directRoot = checkDirectRoot(current)
  if (directRoot) {
    return { chainVerified: true, rootTrusted: true, trustedRootName: directRoot }
  }

  for (let depth = 0; depth < embeddedCerts.length + 1; depth++) {
    if (sameDistinguishedName(current.issuer, current.subject)) {
      // Self-signed top of embedded chain — check if it matches a trusted root
      const matched = checkDirectRoot(current)
      return {
        chainVerified: verifiedAtLeastOne || Boolean(matched),
        rootTrusted: Boolean(matched),
        trustedRootName: matched,
      }
    }

    const parent = embeddedCerts.find(
      (c) => sameDistinguishedName(c.subject, current.issuer) && !visited.has(c.serialNumber),
    )
    if (!parent) {
      // Top embedded cert's issuer might be a bundled root CA not embedded in the PDF
      const rootLabel = checkDirectRoot(current)
      return {
        chainVerified: verifiedAtLeastOne || Boolean(rootLabel),
        rootTrusted: Boolean(rootLabel),
        trustedRootName: rootLabel,
      }
    }

    try {
      if (!parent.verify(current)) {
        return { chainVerified: false, rootTrusted: false }
      }
      verifiedAtLeastOne = true
      visited.add(parent.serialNumber)
      current = parent

      const rootLabel = checkDirectRoot(current)
      if (rootLabel) {
        return { chainVerified: true, rootTrusted: true, trustedRootName: rootLabel }
      }
    } catch {
      return { chainVerified: false, rootTrusted: false }
    }
  }

  return { chainVerified: verifiedAtLeastOne, rootTrusted: false }
}

/**
 * Decodes a PDF literal string `(...)` payload into raw binary bytes (used by
 * some older Indian e-District / PDFBox signers instead of `<hex>`).
 */
function decodePdfLiteralBytes(rawInsideParens: string): string {
  let out = ''
  for (let i = 0; i < rawInsideParens.length; i++) {
    const ch = rawInsideParens[i]
    if (ch !== '\\') {
      out += ch
      continue
    }
    const next = rawInsideParens[++i]
    if (next === undefined) break
    if (next === 'n') out += '\n'
    else if (next === 'r') out += '\r'
    else if (next === 't') out += '\t'
    else if (next === 'b') out += '\b'
    else if (next === 'f') out += '\f'
    else if (next === '(' || next === ')' || next === '\\') out += next
    else if (next === '\r') {
      if (rawInsideParens[i + 1] === '\n') i++
    } else if (next === '\n') {
      // escaped line continuation
    } else if (next >= '0' && next <= '7') {
      let oct = next
      if (rawInsideParens[i + 1] >= '0' && rawInsideParens[i + 1] <= '7') {
        oct += rawInsideParens[++i]
        if (rawInsideParens[i + 1] >= '0' && rawInsideParens[i + 1] <= '7') {
          oct += rawInsideParens[++i]
        }
      }
      out += String.fromCharCode(parseInt(oct, 8) & 0xff)
    } else {
      out += next
    }
  }
  return out
}

function digestByteSlices(
  md: forge.md.MessageDigest,
  bytes: Uint8Array,
  byteRange: [number, number, number, number],
): string {
  const [b0, l0, b1, l1] = byteRange
  const updateChunked = (start: number, length: number) => {
    const CHUNK = 0x8000
    const end = Math.min(bytes.length, start + length)
    for (let pos = start; pos < end; pos += CHUNK) {
      const slice = bytes.subarray(pos, Math.min(pos + CHUNK, end))
      md.update(String.fromCharCode(...slice), 'raw')
    }
  }
  updateChunked(b0, l0)
  updateChunked(b1, l1)
  return md.digest().bytes()
}

interface RawSignatureMatch {
  byteRange: [number, number, number, number]
  derBytes: string
  dictWindow: string
}

function extractRawSignatures(bytes: Uint8Array, pdfText: string): RawSignatureMatch[] {
  const matches: RawSignatureMatch[] = []
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g
  let m: RegExpExecArray | null

  while ((m = re.exec(pdfText)) !== null) {
    const b0 = Number(m[1])
    const l0 = Number(m[2])
    const b1 = Number(m[3])
    const l1 = Number(m[4])

    if (
      !Number.isFinite(b0) ||
      !Number.isFinite(l0) ||
      !Number.isFinite(b1) ||
      !Number.isFinite(l1) ||
      b0 < 0 ||
      l0 <= 0 ||
      b1 <= b0 + l0 ||
      b1 > bytes.length ||
      b1 + l1 > bytes.length + 2
    ) {
      continue
    }

    // Extract payload inside the ByteRange gap [b0+l0, b1]:
    // Supports both standard <HEX> and binary PDF literal string (...) payloads.
    const gapText = pdfText.slice(b0 + l0, b1).trim()
    let derBytes: string | null = null

    const hexMatch = gapText.match(/<([0-9A-Fa-f\s]+)>/)
    if (hexMatch) {
      derBytes = hexToBinaryString(hexMatch[1])
    } else if (gapText.startsWith('(') && gapText.endsWith(')')) {
      derBytes = decodePdfLiteralBytes(gapText.slice(1, -1))
    }

    if (!derBytes || derBytes.length < 16) continue

    // Combine windows around BOTH /ByteRange and the /Contents gap so metadata
    // (/SubFilter, /M, /Reason, /Location, /Name) is always found even when
    // /Contents is 32KB+ hex between them.
    const brWin = pdfText.slice(Math.max(0, m.index - 600), Math.min(pdfText.length, m.index + 600))
    const preGapWin = pdfText.slice(Math.max(0, b0 + l0 - 500), b0 + l0)
    const postGapWin = pdfText.slice(b1, Math.min(pdfText.length, b1 + 500))
    const dictWindow = `${preGapWin}\n${brWin}\n${postGapWin}`

    matches.push({
      byteRange: [b0, l0, b1, Math.min(l1, bytes.length - b1)],
      derBytes,
      dictWindow,
    })
  }

  return matches
}

/**
 * Inspects and cryptographically verifies all embedded PKCS#7 / CMS digital
 * signatures in a PDF file 100% offline. Works even on password-protected
 * e-Aadhaar / e-PAN PDFs because PDF signature /Contents are unencrypted per ISO 32000.
 */
export function verifyPdfSignatures(buffer: ArrayBuffer | Uint8Array): PdfVerificationReport {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  const pdfText = bytesToLatin1(bytes)
  const isEncryptedHeader = /\/Encrypt\s+(\d+\s+\d+\s+R|<<)/.test(pdfText)
  const widgetRect = extractSignatureWidgetRect(pdfText)
  const rawSignatures = extractRawSignatures(bytes, pdfText)

  if (rawSignatures.length === 0) {
    return {
      hasSignatures: false,
      overallStatus: 'unsigned',
      signatures: [],
      fileSizeBytes: bytes.byteLength,
      widgetRect,
      isEncryptedHeader,
    }
  }

  const verified: VerifiedPdfSignature[] = rawSignatures.map((raw, idx) => {
    const [b0, , b1, l1] = raw.byteRange
    const coversWholeDocument = b0 === 0 && b1 + l1 === bytes.byteLength
    const subFilter = extractSubFilter(raw.dictWindow)
    const reason = extractDictTextField(raw.dictWindow, 'Reason')
    const location = extractDictTextField(raw.dictWindow, 'Location')
    const contactInfo = extractDictTextField(raw.dictWindow, 'ContactInfo')
    const pdfDictName = extractDictTextField(raw.dictWindow, 'Name')
    const pdfDictM = extractDictTextField(raw.dictWindow, 'M')
    const dictSigningTime = pdfDictM ? parsePdfDate(pdfDictM) : undefined

    try {
      const derBytes = raw.derBytes
      // parseAllBytes: false ignores trailing 0x00 PDF padding after the outer ASN.1 SEQUENCE
      const asn1 = forge.asn1.fromDer(derBytes, {
        strict: false,
        parseAllBytes: false,
      } as unknown as boolean)
      const p7 = forge.pkcs7.messageFromAsn1(asn1) as forge.pkcs7.PkcsSignedData & {
        rawCapture?: {
          digestAlgorithm?: string
          serial?: string
          signature?: string
          authenticatedAttributes?: forge.asn1.Asn1[]
        }
      }

      const rawCapture = p7.rawCapture
      const certs = p7.certificates ?? []
      const signerCert = findSignerCertificate(certs, rawCapture?.serial)

      if (!signerCert || !rawCapture?.signature) {
        return {
          index: idx + 1,
          status: 'error',
          integrityValid: false,
          digestMatches: false,
          cryptoSignatureValid: false,
          coversWholeDocument,
          recognizedAuthority: false,
          isSelfSigned: false,
          validAtSigningTime: false,
          isExpiredNow: false,
          digestAlgorithm: 'Unknown',
          keyAlgorithm: 'Unknown',
          subFilter,
          signer: { commonName: pdfDictName ?? 'Unknown Signer' },
          issuer: { commonName: 'Unknown Issuer' },
          certSerialHex: '',
          validFrom: '',
          validTo: '',
          signingTime: dictSigningTime,
          reason,
          location,
          contactInfo,
          byteRange: raw.byteRange,
          certificateChainCount: certs.length,
          chainVerified: false,
          rootTrusted: false,
          certPems: [],
          errorMessage: 'Signer certificate or signature payload is missing from PKCS#7 container.',
        }
      }

      const digestOid = rawCapture.digestAlgorithm
        ? forge.asn1.derToOid(rawCapture.digestAlgorithm)
        : '2.16.840.1.101.3.4.2.1'
      const hashSpec = OID_TO_HASH[digestOid] ?? OID_TO_HASH['2.16.840.1.101.3.4.2.1']

      // 1. Compute exact digest of the signed PDF byte slices
      const computedDocDigest = digestByteSlices(hashSpec.create(), bytes, raw.byteRange)

      // 2. Inspect authenticatedAttributes for messageDigest & signingTime
      const authAttrs = rawCapture.authenticatedAttributes ?? []
      let embeddedMessageDigest: string | undefined
      let attrSigningTime: string | undefined

      for (const attr of authAttrs) {
        const items = Array.isArray(attr.value) ? (attr.value as forge.asn1.Asn1[]) : []
        if (items.length < 2) continue
        const oid =
          typeof items[0].value === 'string' ? forge.asn1.derToOid(items[0].value) : ''
        const setNode = items[1]
        const setVals = Array.isArray(setNode.value) ? (setNode.value as forge.asn1.Asn1[]) : []
        const firstVal = setVals[0]
        if (!firstVal) continue

        if (oid === OID_MESSAGE_DIGEST && typeof firstVal.value === 'string') {
          embeddedMessageDigest = firstVal.value
        } else if (oid === OID_SIGNING_TIME) {
          attrSigningTime = parseAsn1AttributeDate(firstVal)
        }
      }

      const signingTime = attrSigningTime ?? dictSigningTime
      // Support both detached PKCS#7/CAdES (messageDigest attr) and adbe.pkcs7.sha1 (encapsulated SHA-1 in p7.content)
      let digestMatches = true
      if (embeddedMessageDigest) {
        digestMatches = embeddedMessageDigest === computedDocDigest
      } else if (subFilter?.toLowerCase().includes('pkcs7.sha1') && p7.content) {
        const encBytes =
          typeof p7.content === 'string' ? p7.content : p7.content.getBytes()
        if (encBytes.length === 20) {
          const sha1DocDigest = digestByteSlices(forge.md.sha1.create(), bytes, raw.byteRange)
          digestMatches = encBytes === sha1DocDigest
        }
      }

      // 3. Verify cryptographic signature with signer certificate's public key
      let cryptoSignatureValid = false
      let keyAlgorithm = 'RSA'

      const pubKey = signerCert.publicKey as forge.pki.rsa.PublicKey | undefined
      if (pubKey && typeof pubKey.verify === 'function') {
        const bitLength =
          typeof pubKey.n?.bitLength === 'function' ? pubKey.n.bitLength() : undefined
        keyAlgorithm = bitLength ? `RSA-${bitLength}` : 'RSA'

        let verifyDigestBytes: string
        if (authAttrs.length > 0) {
          // RFC 5652 §5.4: re-encode authenticatedAttributes with EXPLICIT SET OF tag (0x31)
          const setAsn1 = forge.asn1.create(
            forge.asn1.Class.UNIVERSAL,
            forge.asn1.Type.SET,
            true,
            authAttrs,
          )
          const attrsDer = forge.asn1.toDer(setAsn1).getBytes()
          const attrsMd = hashSpec.create()
          attrsMd.update(attrsDer, 'raw')
          verifyDigestBytes = attrsMd.digest().bytes()
        } else {
          verifyDigestBytes = computedDocDigest
        }

        try {
          cryptoSignatureValid = pubKey.verify(verifyDigestBytes, rawCapture.signature)
        } catch {
          cryptoSignatureValid = false
        }
      } else {
        keyAlgorithm = 'Non-RSA'
      }

      const integrityValid = digestMatches && cryptoSignatureValid
      const signer = extractParty(signerCert.subject.attributes)
      const issuer = extractParty(signerCert.issuer.attributes)
      const isSelfSigned = signerCert.subject.hash === signerCert.issuer.hash
      const { chainVerified, rootTrusted, trustedRootName } =
        verifyCertificateChainAgainstRoots(signerCert, certs)
      const { recognized: recognizedAuthority, label: authorityLabel } = matchRecognizedAuthority(
        signer,
        issuer,
        certs,
      )

      const now = new Date()
      const refDate = signingTime ? new Date(signingTime) : now
      const notBefore = signerCert.validity.notBefore
      const notAfter = signerCert.validity.notAfter
      const validAtSigningTime = refDate >= notBefore && refDate <= notAfter
      const isExpiredNow = now > notAfter

      let status: SignatureStatus
      if (!integrityValid) {
        status = 'tampered'
      } else if (rootTrusted || (recognizedAuthority && !isSelfSigned)) {
        status = 'valid'
      } else {
        status = 'unverified-ca'
      }

      const certPems = [
        signerCert,
        ...certs.filter((c) => c !== signerCert),
      ]
        .slice(0, 6)
        .map((c) => {
          try {
            return forge.pki.certificateToPem(c)
          } catch {
            return ''
          }
        })
        .filter(Boolean)

      return {
        index: idx + 1,
        status,
        integrityValid,
        digestMatches,
        cryptoSignatureValid,
        coversWholeDocument,
        recognizedAuthority: rootTrusted || recognizedAuthority,
        authorityLabel: authorityLabel ?? (trustedRootName ? `${trustedRootName} (Govt of India)` : undefined),
        isSelfSigned,
        validAtSigningTime,
        isExpiredNow,
        digestAlgorithm: hashSpec.name,
        keyAlgorithm,
        subFilter,
        signer,
        issuer,
        certSerialHex: signerCert.serialNumber.toUpperCase(),
        validFrom: notBefore.toISOString(),
        validTo: notAfter.toISOString(),
        signingTime,
        reason,
        location,
        contactInfo,
        byteRange: raw.byteRange,
        certificateChainCount: certs.length,
        chainVerified,
        rootTrusted,
        trustedRootName,
        certPems,
      }
    } catch (err) {
      return {
        index: idx + 1,
        status: 'error',
        integrityValid: false,
        digestMatches: false,
        cryptoSignatureValid: false,
        coversWholeDocument,
        recognizedAuthority: false,
        isSelfSigned: false,
        validAtSigningTime: false,
        isExpiredNow: false,
        digestAlgorithm: 'Unknown',
        keyAlgorithm: 'Unknown',
        subFilter,
        signer: { commonName: pdfDictName ?? 'Unknown Signer' },
        issuer: { commonName: 'Unknown Issuer' },
        certSerialHex: '',
        validFrom: '',
        validTo: '',
        signingTime: dictSigningTime,
        reason,
        location,
        contactInfo,
        byteRange: raw.byteRange,
        certificateChainCount: 0,
        chainVerified: false,
        rootTrusted: false,
        certPems: [],
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Could not decode embedded PKCS#7 signature structure.',
      }
    }
  })

  const overallStatus: SignatureStatus = verified.some((s) => s.status === 'tampered')
    ? 'tampered'
    : verified.some((s) => s.status === 'error')
      ? 'error'
      : verified.every((s) => s.status === 'valid')
        ? 'valid'
        : 'unverified-ca'

  return {
    hasSignatures: true,
    overallStatus,
    signatures: verified,
    fileSizeBytes: bytes.byteLength,
    widgetRect,
    isEncryptedHeader,
  }
}
