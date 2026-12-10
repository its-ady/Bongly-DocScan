import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PRINT_PAPERS,
  DOC_PRESETS,
  TOP_MARGIN_MM,
  SAFE_MARGIN_MM,
  getDocPreset,
  getTargetPixels300Dpi,
  computeInitialCropRectPx,
  getPaperDimensionsMm,
  getItemBoxMm,
  computeItemOverflowMm,
  findNextSlotMm,
  computeFreeSpaceMm,
  getRecommendedPaper,
  type SheetItem,
} from './id-print-layout'
import { fullImageQuad, rotateQuad90Cw } from './image-utils'
import { createSafeId } from './utils'

function makeItem(overrides: Partial<SheetItem> = {}): SheetItem {
  return {
    id: overrides.id ?? 'item-1',
    presetId: overrides.presetId ?? 'standard-id',
    label: overrides.label ?? 'Standard ID',
    frontSrc: 'data:image/png;base64,AAAA',
    backSrc: overrides.backSrc,
    pairArrangement: overrides.pairArrangement ?? 'side-by-side',
    pairGapMm: overrides.pairGapMm ?? 3,
    xMm: overrides.xMm ?? 4,
    yMm: overrides.yMm ?? 4,
    swappedMm: overrides.swappedMm,
    rotated: overrides.rotated ?? false,
  }
}

test('only 4 approved paper sizes exist (no Legal) and 5 locked document/passport presets exist', () => {
  const ids = PRINT_PAPERS.map((p) => p.id)
  assert.deepEqual(ids, ['a4', 'a5', '4x6', '5x7'])
  assert.deepEqual(
    DOC_PRESETS.map((d) => d.id),
    ['standard-id', 'big-aadhaar', 'admit-half-a4', 'full-a4', 'passport-photo'],
  )
})

test('Big Aadhaar produces 186×85 mm in both Single Side and Front + Back modes, fits cleanly on A4, and moves as one pair', () => {
  const big = getDocPreset('big-aadhaar')
  assert.equal(big.defaultDualSide, true)
  assert.equal(big.supportsDualSide, true)
  assert.equal(big.singleWidthMm, 186)
  assert.equal(big.singleHeightMm, 85)
  assert.equal(big.splitWidthMm, 186)
  assert.equal(big.splitHeightMm, 85)

  // Default crop box opens generously wide in exact 186×85 ratio for both Single Side and Front + Back
  const rectSingle = computeInitialCropRectPx(1980, 2800, 'big-aadhaar', false, false)
  const rectDual = computeInitialCropRectPx(1980, 2800, 'big-aadhaar', true, false)
  assert.ok(rectSingle.width >= 1980 * 0.8, 'Big Aadhaar Single Side should open generously wide')
  assert.equal(rectSingle.width, rectDual.width, 'Single Side and Front + Back share identical 186×85 dimensions')
  assert.equal(rectSingle.height, rectDual.height)
  assert.ok(Math.abs(rectSingle.width / rectSingle.height - 186 / 85) < 0.01)

  // Standard ID & Passport Photo on both portrait PDF and landscape photo open comfortably large
  const stdIdLandscape = computeInitialCropRectPx(1600, 1200, 'standard-id', true, false)
  assert.ok(stdIdLandscape.width >= 1600 * 0.75, 'Standard ID should fill >= 75% width on landscape photo')
  const passportPortrait = computeInitialCropRectPx(1200, 1600, 'passport-photo', false, false)
  assert.ok(passportPortrait.width >= 1200 * 0.65, 'Passport Photo should fill >= 65% width on portrait photo')

  const { widthMm, heightMm } = getPaperDimensionsMm('a4', 'portrait')

  // Single Side Big Aadhaar (186×85 mm): 3 cards fit cleanly on A4 Portrait
  const singlePlaced: SheetItem[] = []
  for (let i = 0; i < 3; i++) {
    const template = makeItem({
      id: `big-single-${i}`,
      presetId: 'big-aadhaar',
    })
    const box = getItemBoxMm(template)
    assert.equal(box.widthMm, 186)
    assert.equal(box.heightMm, 85)
    assert.equal(box.cards.length, 1)
    const slot = findNextSlotMm(singlePlaced, box.widthMm, box.heightMm, widthMm, heightMm)
    assert.equal(slot.fitsInsidePaper, true, `Single Big Aadhaar #${i + 1} should fit on A4`)
    singlePlaced.push({ ...template, xMm: slot.xMm, yMm: slot.yMm })
  }

  // Front + Back Big Aadhaar (two 186×85 mm cards stacked top-bottom = 186×173 mm) fits on A4 Portrait with 0 overflow
  const dualTemplate = makeItem({
    id: 'big-dual-1',
    presetId: 'big-aadhaar',
    backSrc: 'data:image/png;base64,BBBB',
    pairArrangement: 'top-bottom',
  })
  const dualBox = getItemBoxMm(dualTemplate)
  assert.equal(dualBox.widthMm, 186)
  assert.equal(dualBox.heightMm, 173) // 85 + 3 + 85
  assert.equal(dualBox.cards.length, 2)
  assert.equal(dualBox.cards[1].yMm - dualBox.cards[0].yMm, 88) // 85 + 3 gap moves together
  const dualSlot = findNextSlotMm([], dualBox.widthMm, dualBox.heightMm, widthMm, heightMm)
  assert.equal(dualSlot.fitsInsidePaper, true)
  const placedDual = { ...dualTemplate, xMm: dualSlot.xMm, yMm: dualSlot.yMm }
  assert.equal(computeItemOverflowMm(placedDual, widthMm, heightMm).isOverflowing, false)

  // Moving the pair by (+10, +15) moves both Front & Back sub-cards together by (+10, +15)
  const before = getItemBoxMm(placedDual)
  const moved = getItemBoxMm({ ...placedDual, xMm: placedDual.xMm + 10, yMm: placedDual.yMm + 15 })
  assert.equal(moved.cards[0].xMm - before.cards[0].xMm, 10)
  assert.equal(moved.cards[1].xMm - before.cards[1].xMm, 10)
  assert.equal(moved.cards[0].yMm - before.cards[0].yMm, 15)
  assert.equal(moved.cards[1].yMm - before.cards[1].yMm, 15)
})

test('90° crop box rotation cleanly swaps initial box proportions & 300 DPI output dimensions', () => {
  const normalIdRect = computeInitialCropRectPx(2000, 2000, 'standard-id', true, false)
  const rotatedIdRect = computeInitialCropRectPx(2000, 2000, 'standard-id', true, true)
  const normalRatio = normalIdRect.width / normalIdRect.height
  const rotatedRatio = rotatedIdRect.width / rotatedIdRect.height
  assert.ok(Math.abs(normalRatio * rotatedRatio - 1) < 1e-3)
  assert.ok(normalRatio > 1 && rotatedRatio < 1)

  const normalPassportRect = computeInitialCropRectPx(2000, 2000, 'passport-photo', false, false)
  const rotatedPassportRect = computeInitialCropRectPx(2000, 2000, 'passport-photo', false, true)
  assert.ok(Math.abs(normalPassportRect.width / normalPassportRect.height - 35 / 45) < 1e-3)
  assert.ok(Math.abs(rotatedPassportRect.width / rotatedPassportRect.height - 45 / 35) < 1e-3)

  // Swapped 300 DPI output & sheet box dimensions when cropped with Rotate Box 90°
  const rotTarget = getTargetPixels300Dpi('standard-id', false, 300, true)
  assert.equal(rotTarget.widthMm, 54)
  assert.equal(rotTarget.heightMm, 85.6)
  assert.ok(rotTarget.heightPx > rotTarget.widthPx)

  const rotItem = makeItem({ id: 'rot-id', presetId: 'standard-id', swappedMm: true })
  const rotBox = getItemBoxMm(rotItem)
  assert.equal(rotBox.widthMm, 54)
  assert.equal(rotBox.heightMm, 85.6)

  // Safe ID generator returns unique non-empty strings
  const a = createSafeId('sheet')
  const b = createSafeId('sheet')
  assert.ok(a.length > 6 && b.length > 6 && a !== b)
})

test('Standard ID pair fits 5 cards on A4 Portrait without overflowing', () => {
  const { widthMm, heightMm } = getPaperDimensionsMm('a4', 'portrait')
  const placed: SheetItem[] = []

  for (let i = 0; i < 5; i++) {
    const template = makeItem({ id: `id-${i}`, backSrc: 'data:image/png;base64,BBBB' })
    const box = getItemBoxMm(template)
    assert.equal(Math.round(box.widthMm * 10) / 10, 174.2) // 85.6*2 + 3
    assert.equal(box.heightMm, 54)
    const slot = findNextSlotMm(placed, box.widthMm, box.heightMm, widthMm, heightMm)
    assert.equal(slot.fitsInsidePaper, true, `ID #${i + 1} should fit on A4`)
    const item = { ...template, xMm: slot.xMm, yMm: slot.yMm }
    assert.equal(computeItemOverflowMm(item, widthMm, heightMm).isOverflowing, false)
    placed.push(item)
  }
})

test('Mixed sheet: Standard ID + Admit Card + 5 India Passport Photos (35×45 mm) fit together on A4 with 0 overflow', () => {
  const { widthMm, heightMm } = getPaperDimensionsMm('a4', 'portrait')
  const placed: SheetItem[] = []

  const idTemplate = makeItem({ id: 'id-1', backSrc: 'data:image/png;base64,BBBB' })
  const idSlot = findNextSlotMm(placed, getItemBoxMm(idTemplate).widthMm, getItemBoxMm(idTemplate).heightMm, widthMm, heightMm)
  placed.push({ ...idTemplate, xMm: idSlot.xMm, yMm: idSlot.yMm })

  const admitTemplate = makeItem({ id: 'admit-1', presetId: 'admit-half-a4' })
  const admitSlot = findNextSlotMm(placed, getItemBoxMm(admitTemplate).widthMm, getItemBoxMm(admitTemplate).heightMm, widthMm, heightMm)
  assert.equal(admitSlot.fitsInsidePaper, true)
  placed.push({ ...admitTemplate, xMm: admitSlot.xMm, yMm: admitSlot.yMm })

  const freeBeforePassports = computeFreeSpaceMm(placed, widthMm, heightMm)
  assert.ok(freeBeforePassports !== null)
  assert.ok(freeBeforePassports.passportPhotosFit >= 5)

  for (let i = 0; i < 5; i++) {
    const pp = makeItem({ id: `pp-${i}`, presetId: 'passport-photo' })
    const box = getItemBoxMm(pp)
    assert.equal(box.widthMm, 35)
    assert.equal(box.heightMm, 45)
    const slot = findNextSlotMm(placed, box.widthMm, box.heightMm, widthMm, heightMm)
    assert.equal(slot.fitsInsidePaper, true, `Passport Photo #${i + 1} should fit in remaining A4 space`)
    const item = { ...pp, xMm: slot.xMm, yMm: slot.yMm }
    assert.equal(computeItemOverflowMm(item, widthMm, heightMm).isOverflowing, false)
    placed.push(item)
  }
  // All 5 passport photos should share the exact same Y row neatly left-to-right
  const ppYs = placed.slice(2).map((p) => p.yMm)
  assert.equal(new Set(ppYs).size, 1)
})

test('6 India Passport Photos (35×45 mm) fit cleanly on 4×6 Photo paper', () => {
  const { widthMm, heightMm } = getPaperDimensionsMm('4x6', 'portrait') // 102 × 152 mm
  const placed: SheetItem[] = []
  for (let i = 0; i < 6; i++) {
    const pp = makeItem({ id: `pp46-${i}`, presetId: 'passport-photo' })
    const slot = findNextSlotMm(placed, 35, 45, widthMm, heightMm)
    assert.equal(slot.fitsInsidePaper, true, `Passport #${i + 1} should fit on 4×6`)
    const item = { ...pp, xMm: slot.xMm, yMm: slot.yMm }
    assert.equal(computeItemOverflowMm(item, widthMm, heightMm).isOverflowing, false)
    placed.push(item)
  }
})

test('Wrong paper: Admit Card (195×135 mm) on 4×6 Portrait overflows without shrinking and recommends A5 Landscape or A4', () => {
  const { widthMm, heightMm } = getPaperDimensionsMm('4x6', 'portrait') // 102 × 152 mm
  const admit = makeItem({ presetId: 'admit-half-a4', xMm: 0, yMm: 4 })
  const overflow = computeItemOverflowMm(admit, widthMm, heightMm)
  assert.equal(overflow.isOverflowing, true)
  assert.equal(overflow.cutRightMm, 93) // 195 - 102 = 93 mm
  assert.equal(overflow.reason, 'too-wide')

  const rec = getRecommendedPaper([admit], '4x6', 'portrait')
  assert.ok(rec !== null)
  assert.ok(rec.paperId === 'a5' || rec.paperId === 'a4')
})

test('Standard ID pair in Top-Bottom mode fits cleanly on 4×6 Photo paper', () => {
  const { widthMm, heightMm } = getPaperDimensionsMm('4x6', 'portrait') // 102 × 152 mm
  const idPair = makeItem({
    presetId: 'standard-id',
    backSrc: 'data:image/png;base64,BBBB',
    pairArrangement: 'top-bottom',
  })
  const box = getItemBoxMm(idPair)
  const slot = findNextSlotMm([], box.widthMm, box.heightMm, widthMm, heightMm)
  assert.equal(slot.fitsInsidePaper, true)
  const placed = { ...idPair, xMm: slot.xMm, yMm: slot.yMm }
  assert.equal(computeItemOverflowMm(placed, widthMm, heightMm).isOverflowing, false)
})

test('Shared free-crop quad helpers: fullImageQuad and 4× rotateQuad90Cw round-trip skewed corners', () => {
  const full = fullImageQuad(1000, 1400)
  assert.deepEqual(full, {
    tl: { x: 0, y: 0 },
    tr: { x: 1000, y: 0 },
    br: { x: 1000, y: 1400 },
    bl: { x: 0, y: 1400 },
  })

  const skewed = {
    tl: { x: 120, y: 90 },
    tr: { x: 780, y: 130 },
    br: { x: 740, y: 520 },
    bl: { x: 95, y: 490 },
  }
  const r1 = rotateQuad90Cw(skewed, 1000, 1400)
  const r2 = rotateQuad90Cw(r1, 1400, 1000)
  const r3 = rotateQuad90Cw(r2, 1000, 1400)
  const r4 = rotateQuad90Cw(r3, 1400, 1000)
  assert.deepEqual(r4, skewed)
})

test('Top margin is 6 mm for all paper sizes in both Portrait and Landscape while side/bottom stay 4 mm', () => {
  assert.equal(TOP_MARGIN_MM, 6)
  assert.equal(SAFE_MARGIN_MM, 4)

  for (const paper of PRINT_PAPERS) {
    for (const orientation of ['portrait', 'landscape'] as const) {
      const { widthMm, heightMm } = getPaperDimensionsMm(paper.id, orientation)
      const slot = findNextSlotMm([], 35, 45, widthMm, heightMm)
      assert.equal(slot.fitsInsidePaper, true, `${paper.id} ${orientation} should fit 35×45`)
      assert.equal(slot.yMm, 6, `${paper.id} ${orientation} top gap must be 6 mm`)
      assert.equal(slot.xMm, 4, `${paper.id} ${orientation} left gap must remain 4 mm`)
    }
  }
})

test('computeFreeSpaceMm detects open space on right and left sides, not only below cards', () => {
  const { widthMm, heightMm } = getPaperDimensionsMm('a4', 'landscape') // 297 × 210 mm
  // A vertical rotated Big Aadhaar (85 × 186 mm) leaves only 11 mm below, but 201 × 200 mm to the right
  const verticalBig = makeItem({
    presetId: 'big-aadhaar',
    swappedMm: true,
    xMm: 4,
    yMm: 6,
  })
  const rightFree = computeFreeSpaceMm([verticalBig], widthMm, heightMm)
  assert.ok(rightFree !== null, 'Right-side free space must be detected when bottom strip is < 24 mm')
  assert.equal(rightFree.xMm, 92) // 4 + 85 + 3
  assert.equal(rightFree.yMm, 6)
  assert.equal(rightFree.widthMm, 201) // 297 - 4 - 92
  assert.equal(rightFree.heightMm, 200) // 210 - 6 - 4
  assert.ok(rightFree.passportPhotosFit > 0)

  // Dragging the same vertical card to the right edge exposes open space on the left side
  const rightEdgeBig = makeItem({
    presetId: 'big-aadhaar',
    swappedMm: true,
    xMm: 208, // 297 - 4 - 85
    yMm: 6,
  })
  const leftFree = computeFreeSpaceMm([rightEdgeBig], widthMm, heightMm)
  assert.ok(leftFree !== null, 'Left-side free space must be detected when card is on right edge')
  assert.equal(leftFree.xMm, 4)
  assert.equal(leftFree.yMm, 6)
  assert.equal(leftFree.widthMm, 201) // 208 - 3 - 4
  assert.equal(leftFree.heightMm, 200)
})

