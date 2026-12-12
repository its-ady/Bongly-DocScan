/**
 * Zero-dependency, sub-millisecond PDF digital signature presence detector.
 * Scans raw bytes for ASCII "/ByteRange" without allocating strings or importing node-forge,
 * so normal images and unsigned PDFs pay 0 ms and 0 KB bundle overhead.
 */

const BYTE_RANGE_ASCII = [47, 66, 121, 116, 101, 82, 97, 110, 103, 101] // "/ByteRange"

export function hasEmbeddedPdfSignatureBytes(buffer: ArrayBuffer | Uint8Array): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  const needleLen = BYTE_RANGE_ASCII.length
  if (bytes.length < needleLen + 8) return false

  const limit = bytes.length - needleLen
  outer: for (let i = 0; i <= limit; i++) {
    if (bytes[i] !== 47) continue // fast skip until '/'
    for (let j = 1; j < needleLen; j++) {
      if (bytes[i + j] !== BYTE_RANGE_ASCII[j]) continue outer
    }
    return true
  }
  return false
}

export function isAadhaarSignature(signerCN?: string, authorityLabel?: string): boolean {
  const combined = `${signerCN ?? ''} ${authorityLabel ?? ''}`
  return /uidai|unique identification authority|aadhaar/i.test(combined)
}
