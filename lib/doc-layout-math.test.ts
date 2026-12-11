import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  A4_W_MM,
  CARD_GAP_MM,
  OLD_LONG_MM,
  RATION_OLD_LONG_MM,
  STD_LONG_MM,
  TOP_MARGIN_MM,
  computeDocLayoutMM,
  realSizeMM,
} from './doc-layout-math'

describe('A4 document card sizing & placement (realSizeMM + computeDocLayoutMM)', () => {
  it('sizes digital ID-size Ration cards (ratio >= 1.46) to exact 85.6 × 54 mm PVC size', () => {
    const size = realSizeMM({ w: 856, h: 540 }, 'ration')
    assert.equal(size.w, STD_LONG_MM)
    assert.ok(Math.abs(size.h - 54) < 0.05)

    // Front + Back landscape stack centered top-to-bottom with 35 mm top margin and 10 mm gap
    const boxes = computeDocLayoutMM(
      [
        { w: 856, h: 540 },
        { w: 856, h: 540 },
      ],
      'ration',
    )
    assert.equal(boxes.length, 2)
    assert.equal(boxes[0].w, 85.6)
    assert.ok(Math.abs(boxes[0].x - (A4_W_MM - 85.6) / 2) < 0.01)
    assert.equal(boxes[0].y, TOP_MARGIN_MM)
    assert.ok(Math.abs(boxes[1].y - (TOP_MARGIN_MM + boxes[0].h + CARD_GAP_MM)) < 0.01)
  })

  it('sizes older/larger RKSY-1 & RKSY-2 Ration cards (ratio < 1.46) to 105 mm long edge', () => {
    // Landscape RKSY card (ratio ~1.316)
    const landscape = realSizeMM({ w: 1000, h: 760 }, 'ration')
    assert.equal(landscape.w, RATION_OLD_LONG_MM)
    assert.ok(Math.abs(landscape.h - 79.8) < 0.1)

    const stacked = computeDocLayoutMM(
      [
        { w: 1000, h: 760 },
        { w: 1000, h: 760 },
      ],
      'ration',
    )
    assert.equal(stacked.length, 2)
    assert.equal(stacked[0].w, 105)
    assert.equal(stacked[0].y, TOP_MARGIN_MM)
    assert.ok(stacked[1].y + stacked[1].h < 220, 'Leaves ample bottom margin on A4')

    // Portrait RKSY Front + Back (760 × 1000 px) fit side-by-side cleanly within A4 margins
    const sideBySide = computeDocLayoutMM(
      [
        { w: 760, h: 1000 },
        { w: 760, h: 1000 },
      ],
      'ration',
    )
    assert.equal(sideBySide.length, 2)
    assert.equal(sideBySide[0].h, RATION_OLD_LONG_MM)
    assert.equal(sideBySide[0].y, TOP_MARGIN_MM)
    assert.equal(sideBySide[1].y, TOP_MARGIN_MM)
    assert.ok(sideBySide[0].x >= 12)
    assert.ok(sideBySide[1].x + sideBySide[1].w <= A4_W_MM - 12)
    assert.ok(Math.abs(sideBySide[1].x - (sideBySide[0].x + sideBySide[0].w + CARD_GAP_MM)) < 0.01)
  })

  it('preserves Aadhaar, PAN, and Voter sizing rules unchanged (85.6 mm standard, 90 mm old voter)', () => {
    const aadhaar = realSizeMM({ w: 856, h: 540 }, 'aadhaar')
    assert.equal(aadhaar.w, STD_LONG_MM)
    assert.ok(Math.abs(aadhaar.h - 54) < 0.05)

    const pan = realSizeMM({ w: 856, h: 540 }, 'pan')
    assert.equal(pan.w, STD_LONG_MM)

    const newVoter = realSizeMM({ w: 856, h: 540 }, 'voter')
    assert.equal(newVoter.w, STD_LONG_MM)

    const oldVoter = realSizeMM({ w: 900, h: 700 }, 'voter')
    assert.equal(oldVoter.w, OLD_LONG_MM)
    assert.ok(Math.abs(oldVoter.h - 70) < 0.05)
  })
})
