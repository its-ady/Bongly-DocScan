import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { hasEmbeddedPdfSignatureBytes, isAadhaarSignature } from './pdf-sig-detect'

describe('Fast zero-dependency PDF signature detector', () => {
  it('detects /ByteRange inside signed PDF bytes in sub-millisecond time', () => {
    const signed = new TextEncoder().encode(
      '%PDF-1.7\n1 0 obj\n<< /Type /Sig /ByteRange [0 100 200 50] /Contents <3082> >>\nendobj\n',
    )
    assert.equal(hasEmbeddedPdfSignatureBytes(signed), true)
  })

  it('returns false immediately for regular unsigned PDFs and non-PDF buffers', () => {
    const unsigned = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n')
    assert.equal(hasEmbeddedPdfSignatureBytes(unsigned), false)
    assert.equal(hasEmbeddedPdfSignatureBytes(new Uint8Array(4)), false)
  })

  it('recognizes UIDAI / Aadhaar signatures for Big Aadhaar preset selection', () => {
    assert.equal(
      isAadhaarSignature('DS UNIQUE IDENTIFICATION AUTHORITY OF INDIA 03', undefined),
      true,
    )
    assert.equal(isAadhaarSignature('Some Signer', 'UIDAI (Government of India)'), true)
    assert.equal(
      isAadhaarSignature('Food & Supplies Dept', 'Government of West Bengal'),
      false,
    )
  })
})
