import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import forge from 'node-forge'
import {
  getBundledCcaRoots,
  verifyCertificateChainAgainstRoots,
  verifyPdfSignatures,
} from './pdf-signature-verify'

/**
 * Helper: builds a genuine PKCS#7-signed PDF buffer with valid /ByteRange,
 * /Contents, /FT /Sig widget /Rect, and an RSA-2048 X.509 certificate.
 */
function buildSignedPdfFixture(options: {
  signerCN: string
  signerO: string
  issuerCN: string
  issuerO: string
  reason?: string
  location?: string
  tamperAfterSign?: boolean
}): Uint8Array {
  const keys = forge.pki.rsa.generateKeyPair(1024)
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = '01a2b3c4d5'
  cert.validity.notBefore = new Date(Date.now() - 86_400_000)
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000)

  cert.setSubject([
    { name: 'commonName', value: options.signerCN },
    { name: 'organizationName', value: options.signerO },
    { name: 'countryName', value: 'IN' },
  ])
  cert.setIssuer([
    { name: 'commonName', value: options.issuerCN },
    { name: 'organizationName', value: options.issuerO },
    { name: 'countryName', value: 'IN' },
  ])
  cert.sign(keys.privateKey, forge.md.sha256.create())

  // Minimal PDF skeleton with placeholder ByteRange + Contents hex slot
  const PLACEHOLDER_HEX_LEN = 6000
  const prefix =
    `%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n` +
    `2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n` +
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Annots [4 0 R] >>\nendobj\n` +
    `4 0 obj\n<< /Type /Annot /Subtype /Widget /FT /Sig /Rect [360 120 550 205] /V 5 0 R >>\nendobj\n` +
    `5 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached ` +
    `/Reason (${options.reason ?? 'Digitally verified document'}) ` +
    `/Location (${options.location ?? 'Kolkata, India'}) ` +
    `/ByteRange [`

  const byteRangePlaceholder = '0000000000 0000000000 0000000000 0000000000'
  const mid = `] /Contents <`
  const suffix = `> >>\nendobj\n%%EOF\n`

  const beforeContents = prefix + byteRangePlaceholder + mid
  const contentsStart = beforeContents.length - 1 // position of '<'
  const contentsEnd = contentsStart + 1 + PLACEHOLDER_HEX_LEN + 1 // right after '>'
  const totalLen = contentsEnd + suffix.length

  const b0 = 0
  const l0 = contentsStart
  const b1 = contentsEnd
  const l1 = totalLen - contentsEnd
  const brStr = `${b0} ${l0} ${b1} ${l1}`.padEnd(byteRangePlaceholder.length, ' ')

  const part1 = prefix + brStr + mid.slice(0, -1) // ends right before '<'
  const part2 = suffix
  assert.equal(part1.length, l0)
  assert.equal(part2.length, l1)

  const p7 = forge.pkcs7.createSignedData()
  p7.content = forge.util.createBuffer(part1 + part2, 'raw')
  p7.addCertificate(cert)
  p7.addSigner({
    key: keys.privateKey,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() as unknown as string },
    ],
  })
  p7.sign({ detached: true })

  const derHex = forge.util.bytesToHex(forge.asn1.toDer(p7.toAsn1()).getBytes())
  assert.ok(derHex.length <= PLACEHOLDER_HEX_LEN)
  const paddedHex = derHex.padEnd(PLACEHOLDER_HEX_LEN, '0')

  const finalStr = `${part1}<${paddedHex}>${part2}`
  const out = new Uint8Array(finalStr.length)
  for (let i = 0; i < finalStr.length; i++) out[i] = finalStr.charCodeAt(i)

  if (options.tamperAfterSign) {
    // Flip a byte inside the signed region (obj 1) after signing
    out[20] = out[20] === 65 ? 66 : 65
  }
  return out
}

describe('Offline PDF Digital Signature Verifier (PKCS#7 / CMS)', () => {
  it('returns unsigned report cleanly for regular PDFs without digital signatures', () => {
    const plain = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n')
    const report = verifyPdfSignatures(plain)
    assert.equal(report.hasSignatures, false)
    assert.equal(report.overallStatus, 'unsigned')
    assert.equal(report.signatures.length, 0)
  })

  it('verifies a genuinely signed Indian Government / CA PDF and extracts signer + widget rect', () => {
    const pdfBytes = buildSignedPdfFixture({
      signerCN: 'DS UNIQUE IDENTIFICATION AUTHORITY OF INDIA 03',
      signerO: 'Unique Identification Authority of India',
      issuerCN: '(n)Code Solutions Sub-CA for DSC 2022',
      issuerO: 'Gujarat Narmada Valley Fertilizers & Chemicals Ltd',
      reason: 'e-Aadhaar Issuance',
      location: 'New Delhi',
    })

    const report = verifyPdfSignatures(pdfBytes)
    assert.equal(report.hasSignatures, true)
    assert.equal(report.overallStatus, 'valid')
    assert.equal(report.signatures.length, 1)

    const sig = report.signatures[0]
    assert.equal(sig.integrityValid, true)
    assert.equal(sig.digestMatches, true)
    assert.equal(sig.cryptoSignatureValid, true)
    assert.equal(sig.coversWholeDocument, true)
    assert.equal(sig.recognizedAuthority, true)
    assert.equal(sig.digestAlgorithm, 'SHA-256')
    assert.equal(sig.signer.commonName, 'DS UNIQUE IDENTIFICATION AUTHORITY OF INDIA 03')
    assert.equal(sig.reason, 'e-Aadhaar Issuance')
    assert.equal(sig.location, 'New Delhi')
    assert.ok(sig.signingTime, 'Signing time attribute should be extracted')
    assert.deepEqual(report.widgetRect, { x1: 360, y1: 120, x2: 550, y2: 205 })
  })

  it('detects tampering immediately when even 1 byte is altered after signing', () => {
    const tamperedBytes = buildSignedPdfFixture({
      signerCN: 'DS UNIQUE IDENTIFICATION AUTHORITY OF INDIA 03',
      signerO: 'Unique Identification Authority of India',
      issuerCN: 'eMudhra Sub CA',
      issuerO: 'eMudhra Limited',
      tamperAfterSign: true,
    })

    const report = verifyPdfSignatures(tamperedBytes)
    assert.equal(report.hasSignatures, true)
    assert.equal(report.overallStatus, 'tampered')
    assert.equal(report.signatures[0].integrityValid, false)
    assert.equal(report.signatures[0].digestMatches, false)
  })

  it('marks valid self-signed / unknown-CA PDFs honestly as unverified-ca while confirming integrity', () => {
    const selfSigned = buildSignedPdfFixture({
      signerCN: 'Local Test Office',
      signerO: 'Private Org',
      issuerCN: 'Local Test Office',
      issuerO: 'Private Org',
    })

    const report = verifyPdfSignatures(selfSigned)
    assert.equal(report.hasSignatures, true)
    assert.equal(report.overallStatus, 'unverified-ca')
    assert.equal(report.signatures[0].integrityValid, true)
    assert.equal(report.signatures[0].isSelfSigned, true)
    assert.equal(report.signatures[0].recognizedAuthority, false)
    assert.equal(report.signatures[0].rootTrusted, false)
  })

  it('loads all 4 official bundled Government of India CCA Root CA certificates', () => {
    const roots = getBundledCcaRoots()
    const labels = roots.map((r) => r.label)
    assert.equal(roots.length, 4)
    assert.ok(labels.includes('CCA India 2022'))
    assert.ok(labels.includes('CCA India 2022 SPL'))
    assert.ok(labels.includes('CCA India 2015 SPL'))
    assert.ok(labels.includes('CCA India 2014'))
  })

  it('cryptographically verifies 3-level X.509 chain (Leaf -> Sub-CA -> Root) and rejects forged roots', () => {
    const rootKeys = forge.pki.rsa.generateKeyPair(1024)
    const subKeys = forge.pki.rsa.generateKeyPair(1024)
    const leafKeys = forge.pki.rsa.generateKeyPair(1024)

    const rootCert = forge.pki.createCertificate()
    rootCert.publicKey = rootKeys.publicKey
    rootCert.serialNumber = '01'
    rootCert.validity.notBefore = new Date(Date.now() - 86_400_000)
    rootCert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000)
    const rootAttrs = [{ name: 'commonName', value: 'CCA India Test Root' }]
    rootCert.setSubject(rootAttrs)
    rootCert.setIssuer(rootAttrs)
    rootCert.setExtensions([{ name: 'basicConstraints', cA: true }])
    rootCert.sign(rootKeys.privateKey, forge.md.sha256.create())

    const subCert = forge.pki.createCertificate()
    subCert.publicKey = subKeys.publicKey
    subCert.serialNumber = '02'
    subCert.validity.notBefore = new Date(Date.now() - 86_400_000)
    subCert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000)
    const subAttrs = [{ name: 'commonName', value: 'Sub-CA India Test' }]
    subCert.setSubject(subAttrs)
    subCert.setIssuer(rootAttrs)
    subCert.setExtensions([{ name: 'basicConstraints', cA: true }])
    subCert.sign(rootKeys.privateKey, forge.md.sha256.create())

    const leafCert = forge.pki.createCertificate()
    leafCert.publicKey = leafKeys.publicKey
    leafCert.serialNumber = '03'
    leafCert.validity.notBefore = new Date(Date.now() - 86_400_000)
    leafCert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000)
    leafCert.setSubject([{ name: 'commonName', value: 'DS GOVT AUTHORITY' }])
    leafCert.setIssuer(subAttrs)
    leafCert.sign(subKeys.privateKey, forge.md.sha256.create())

    // Anchored against matching root -> rootTrusted: true
    const verified = verifyCertificateChainAgainstRoots(leafCert, [leafCert, subCert], [
      { label: 'CCA India Test Root', cert: rootCert },
    ])
    assert.equal(verified.chainVerified, true)
    assert.equal(verified.rootTrusted, true)
    assert.equal(verified.trustedRootName, 'CCA India Test Root')

    // Against real official CCA roots (unrelated to synthetic test root) -> rootTrusted: false
    const untrusted = verifyCertificateChainAgainstRoots(leafCert, [leafCert, subCert])
    assert.equal(untrusted.chainVerified, true)
    assert.equal(untrusted.rootTrusted, false)
  })
})
