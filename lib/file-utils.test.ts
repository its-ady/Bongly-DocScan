import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  clampNumber,
  dataUrlToUint8Array,
  isPdfFile,
  toPdfBlob,
} from './file-utils'

describe('shared file-utils helpers', () => {
  it('detects PDF files by MIME type or case-insensitive extension', () => {
    const byMime = new File(['%PDF-1.7'], 'document', { type: 'application/pdf' })
    const byExt = new File(['%PDF-1.7'], 'E-AADHAAR.PDF', { type: '' })
    const notPdf = new File(['abc'], 'photo.jpg', { type: 'image/jpeg' })

    assert.equal(isPdfFile(byMime), true)
    assert.equal(isPdfFile(byExt), true)
    assert.equal(isPdfFile(notPdf), false)
  })

  it('decodes base64 data URLs into exact Uint8Array bytes', () => {
    const bytes = dataUrlToUint8Array('data:text/plain;base64,SGVsbG8h')
    assert.deepEqual(Array.from(bytes), [72, 101, 108, 108, 111, 33])
  })

  it('wraps Uint8Array and ArrayBuffer into application/pdf Blobs safely', async () => {
    const src = new Uint8Array([37, 80, 68, 70])
    const blobFromView = toPdfBlob(src)
    assert.equal(blobFromView.type, 'application/pdf')
    assert.equal(blobFromView.size, 4)
    // Mutating original buffer must not corrupt blob copy
    src[0] = 0
    assert.deepEqual(Array.from(new Uint8Array(await blobFromView.arrayBuffer())), [37, 80, 68, 70])

    const ab = new Uint8Array([1, 2, 3]).buffer
    const blobFromAb = toPdfBlob(ab)
    assert.equal(blobFromAb.type, 'application/pdf')
    assert.equal(blobFromAb.size, 3)
  })

  it('clamps finite numbers and guards NaN or inverted bounds', () => {
    assert.equal(clampNumber(15, 0, 10), 10)
    assert.equal(clampNumber(-5, 0, 10), 0)
    assert.equal(clampNumber(6, 0, 10), 6)
    assert.equal(clampNumber(Number.NaN, 2, 10), 2)
    assert.equal(clampNumber(5, 10, 4), 10)
  })
})
