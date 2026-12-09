import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PRINT_PAPERS,
  DOC_PRESETS,
  getDocPreset,
  getCropAspectRatio,
  computeInitialCropRectPx,
  getPaperDimensionsMm,
  getItemBoxMm,
  computeItemOverflowMm,
  findNextSlotMm,
  computeFreeSpaceMm,
  getRecommendedPaper,
  type SheetItem,
} from './id-print-layout'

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

test('Big Aadhaar defaults to separate Front + Back (half-width 92×85 mm each) vs Single Side (full 186×85 mm), and moves as one pair', () => {
  const big = getDocPreset('big-aadhaar')
  assert.equal(big.defaultDualSide, true)
  assert.equal(big.supportsDualSide, true)
  assert.equal(big.singleWidthMm, 186)
  assert.equal(big.splitWidthMm, 92)
  assert.equal(big.splitHeightMm, 85)

  // Initial crop box on an A4 PDF: F+B (92×85) must be EXACTLY same height and ~half width of Single Side (186×85)
  const rectSingle = computeInitialCropRectPx(1980, 2800, 'big-aadhaar', false, false)
  const rectDual = computeInitialCropRectPx(1980, 2800, 'big-aadhaar', true, false)
  assert.ok(Math.abs(rectSingle.height - rectDual.height) < 1, 'Height must stay identical between Single Side and F+B')
  assert.ok(
    Math.abs(rectSingle.width / rectDual.width - 186 / 92) < 0.01,
    'Single Side box width must be ~2x wider than F+B half box width',
  )

  const { widthMm, heightMm } = getPaperDimensionsMm('a4', 'portrait')
  const placed: SheetItem[] = []
  for (let i = 0; i < 3; i++) {
    const template = makeItem({
      id: `big-${i}`,
      presetId: 'big-aadhaar',
      backSrc: 'data:image/png;base64,BBBB',
    })
    const box = getItemBoxMm(template)
    assert.equal(box.widthMm, 187) // 92 + 3 + 92
    assert.equal(box.heightMm, 85)
    assert.equal(box.cards.length, 2)
    assert.equal(box.cards[1].xMm - box.cards[0].xMm, 95) // 92 + 3 gap moves together

    const slot = findNextSlotMm(placed, box.widthMm, box.heightMm, widthMm, heightMm)
    assert.equal(slot.fitsInsidePaper, true, `Big Aadhaar pair #${i + 1} should fit on A4`)
    const item = { ...template, xMm: slot.xMm, yMm: slot.yMm }
    assert.equal(computeItemOverflowMm(item, widthMm, heightMm).isOverflowing, false)
    placed.push(item)
  }

  // Moving the pair by (+10, +15) moves both Front & Back sub-cards together by (+10, +15)
  const before = getItemBoxMm(placed[0])
  const moved = getItemBoxMm({ ...placed[0], xMm: placed[0].xMm + 10, yMm: placed[0].yMm + 15 })
  assert.equal(moved.cards[0].xMm - before.cards[0].xMm, 10)
  assert.equal(moved.cards[1].xMm - before.cards[1].xMm, 10)
  assert.equal(moved.cards[0].yMm - before.cards[0].yMm, 15)
  assert.equal(moved.cards[1].yMm - before.cards[1].yMm, 15)
})

test('90° crop box rotation cleanly inverts locked aspect ratio for every preset', () => {
  const normalId = getCropAspectRatio('standard-id', true, false)
  const rotatedId = getCropAspectRatio('standard-id', true, true)
  assert.ok(Math.abs(normalId * rotatedId - 1) < 1e-6)
  assert.ok(normalId > 1 && rotatedId < 1)

  const normalPassport = getCropAspectRatio('passport-photo', false, false)
  const rotatedPassport = getCropAspectRatio('passport-photo', false, true)
  assert.ok(Math.abs(normalPassport - 35 / 45) < 1e-6)
  assert.ok(Math.abs(rotatedPassport - 45 / 35) < 1e-6)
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
