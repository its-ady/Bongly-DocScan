import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeAdobeStampAspect,
  formatAdobeIstDate,
  wrapWordsToWidth,
} from './adobe-signature-stamp'

describe('Adobe Signature Stamp helpers', () => {
  it('formats timestamps strictly in IST (UTC+05:30) matching Adobe Acrobat format', () => {
    // 2018-10-26T16:21:23Z === 2018.10.26 21:51:23 IST
    assert.equal(formatAdobeIstDate('2018-10-26T16:21:23.000Z'), '2018.10.26 21:51:23 IST')
    // 2026-02-18T06:12:15Z === 2026.02.18 11:42:15 IST
    assert.equal(formatAdobeIstDate('2026-02-18T06:12:15.000Z'), '2026.02.18 11:42:15 IST')
  })

  it('computes clamped aspect ratios matching the PDF signature widget rect', () => {
    assert.equal(computeAdobeStampAspect(undefined), 0.52)
    // 185 x 95 box -> 0.5135...
    const ratio = computeAdobeStampAspect({ x1: 350, y1: 600, x2: 535, y2: 695 })
    assert.ok(Math.abs(ratio - 95 / 185) < 0.001)
    // Extreme flat box clamps cleanly at 0.34
    assert.equal(computeAdobeStampAspect({ x1: 0, y1: 0, x2: 400, y2: 40 }), 0.34)
  })

  it('wraps long UIDAI signer names without dropping any trailing words', () => {
    const lines = wrapWordsToWidth(
      'Digitally signed by DS UNIQUE IDENTIFICATION AUTHORITY OF INDIA 03',
      24,
      (s) => s.length,
      3,
    )
    assert.equal(lines.join(' '), 'Digitally signed by DS UNIQUE IDENTIFICATION AUTHORITY OF INDIA 03')
    assert.equal(lines.length, 3)
  })
})
