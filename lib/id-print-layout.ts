/**
 * Pure millimeter-accurate layout, packing, free-space, and overflow math
 * for Bongly DocScan's ID Print Studio.
 *
 * All dimensions are strictly physical millimeters (mm) — items NEVER auto-shrink
 * to squeeze onto an undersized paper.
 */

export type PrintPaperId = 'a4' | 'a5' | '4x6' | '5x7'
export type PaperOrientation = 'portrait' | 'landscape'
export type DocPresetId =
  | 'standard-id'
  | 'big-aadhaar'
  | 'admit-half-a4'
  | 'full-a4'
  | 'passport-photo'
export type PairArrangement = 'side-by-side' | 'top-bottom'

export interface PaperSpec {
  id: PrintPaperId
  label: string
  shortLabel: string
  widthMm: number
  heightMm: number
  hint: string
}

export interface DocPresetSpec {
  id: DocPresetId
  label: string
  shortLabel: string
  /** Locked physical width of a single cropped card/side in mm */
  singleWidthMm: number
  /** Locked physical height of a single cropped card/side in mm */
  singleHeightMm: number
  /** When cropping Front + Back separately (e.g. Big Aadhaar split halves), width of each side */
  splitWidthMm: number
  splitHeightMm: number
  pouchNote: string
  defaultDualSide: boolean
  supportsDualSide: boolean
}

export interface SheetItem {
  id: string
  presetId: DocPresetId
  label: string
  /** Primary (front or single) image data URL */
  frontSrc: string
  /** Optional back image data URL when dual-side */
  backSrc?: string
  /** Arrangement of front+back pair when backSrc is present */
  pairArrangement: PairArrangement
  /** Gap between front and back in mm (default 3 mm for easy scissor/fold cutting) */
  pairGapMm: number
  /** Top-left position on sheet in mm */
  xMm: number
  yMm: number
  /** Rotated 90° clockwise on the sheet */
  rotated: boolean
}

export interface ItemBoxMm {
  xMm: number
  yMm: number
  widthMm: number
  heightMm: number
  /** Individual sub-card rectangles inside this item (1 for single, 2 for front+back) */
  cards: Array<{
    side: 'front' | 'back'
    xMm: number
    yMm: number
    widthMm: number
    heightMm: number
  }>
}

export interface OverflowInfo {
  isOverflowing: boolean
  cutRightMm: number
  cutBottomMm: number
  cutLeftMm: number
  cutTopMm: number
  maxCutMm: number
  reason: 'fits' | 'too-wide' | 'too-tall' | 'too-large' | 'out-of-bounds'
}

export interface FreeSpaceInfo {
  xMm: number
  yMm: number
  widthMm: number
  heightMm: number
  fitsStandardIdPair: boolean
  fitsStandardIdSingle: boolean
  fitsBigAadhaar: boolean
  fitsAdmitCard: boolean
  passportPhotosFit: number
  summary: string
}

export interface PaperRecommendation {
  paperId: PrintPaperId
  orientation: PaperOrientation
  label: string
}

export const SAFE_MARGIN_MM = 4
export const ITEM_GAP_MM = 3
export const DEFAULT_PAIR_GAP_MM = 3

/** 4 real-world Indian Cyber Cafe / CSC print paper sizes (NO Legal) */
export const PRINT_PAPERS: PaperSpec[] = [
  {
    id: 'a4',
    label: 'A4',
    shortLabel: 'A4',
    widthMm: 210,
    heightMm: 297,
    hint: '210 × 297 mm · 5 IDs or 2 Admits',
  },
  {
    id: 'a5',
    label: 'A5',
    shortLabel: 'A5',
    widthMm: 148,
    heightMm: 210,
    hint: '148 × 210 mm · Half A4',
  },
  {
    id: '4x6',
    label: '4×6 Photo',
    shortLabel: '4×6',
    widthMm: 102,
    heightMm: 152,
    hint: '102 × 152 mm · 1 ID or 6 Passports',
  },
  {
    id: '5x7',
    label: '5×7 Photo',
    shortLabel: '5×7',
    widthMm: 127,
    heightMm: 178,
    hint: '127 × 178 mm · 9 Passports',
  },
]

/** 5 strictly locked real-world Indian document & passport photo presets */
export const DOC_PRESETS: DocPresetSpec[] = [
  {
    id: 'standard-id',
    label: 'Standard ID Card',
    shortLabel: 'Standard ID',
    singleWidthMm: 85.6,
    singleHeightMm: 54,
    splitWidthMm: 85.6,
    splitHeightMm: 54,
    pouchNote: '85.6 × 54 mm',
    defaultDualSide: true,
    supportsDualSide: true,
  },
  {
    id: 'big-aadhaar',
    label: 'Big Aadhaar',
    shortLabel: 'Big Aadhaar',
    singleWidthMm: 186,
    singleHeightMm: 85,
    splitWidthMm: 92,
    splitHeightMm: 85,
    pouchNote: '186 × 85 mm',
    defaultDualSide: true,
    supportsDualSide: true,
  },
  {
    id: 'admit-half-a4',
    label: 'Admit / Half-A4',
    shortLabel: 'Admit Card',
    singleWidthMm: 195,
    singleHeightMm: 135,
    splitWidthMm: 195,
    splitHeightMm: 135,
    pouchNote: '195 × 135 mm',
    defaultDualSide: false,
    supportsDualSide: true,
  },
  {
    id: 'full-a4',
    label: 'Full A4 Doc',
    shortLabel: 'Full A4',
    singleWidthMm: 200,
    singleHeightMm: 287,
    splitWidthMm: 200,
    splitHeightMm: 287,
    pouchNote: '200 × 287 mm',
    defaultDualSide: false,
    supportsDualSide: false,
  },
  {
    id: 'passport-photo',
    label: 'Passport Photo',
    shortLabel: 'Passport Photo',
    singleWidthMm: 35,
    singleHeightMm: 45,
    splitWidthMm: 35,
    splitHeightMm: 45,
    pouchNote: '35 × 45 mm',
    defaultDualSide: false,
    supportsDualSide: false,
  },
]

export function getPaperSpec(paperId: PrintPaperId): PaperSpec {
  return PRINT_PAPERS.find((p) => p.id === paperId) ?? PRINT_PAPERS[0]
}

export function getDocPreset(presetId: DocPresetId): DocPresetSpec {
  return DOC_PRESETS.find((p) => p.id === presetId) ?? DOC_PRESETS[0]
}

export function getPaperDimensionsMm(
  paperId: PrintPaperId,
  orientation: PaperOrientation,
): { widthMm: number; heightMm: number } {
  const spec = getPaperSpec(paperId)
  return orientation === 'portrait'
    ? { widthMm: spec.widthMm, heightMm: spec.heightMm }
    : { widthMm: spec.heightMm, heightMm: spec.widthMm }
}

/**
 * Aspect ratio (width / height) used to lock the crop rectangle in Step 1.
 * When `boxRotated` is true (90° crop box rotation), width and height are swapped.
 */
export function getCropAspectRatio(
  presetId: DocPresetId,
  dualSide: boolean,
  boxRotated = false,
): number {
  const preset = getDocPreset(presetId)
  const w = dualSide && preset.supportsDualSide ? preset.splitWidthMm : preset.singleWidthMm
  const h = dualSide && preset.supportsDualSide ? preset.splitHeightMm : preset.singleHeightMm
  return boxRotated ? h / w : w / h
}

/**
 * Exact target output pixels at 300 DPI for a cropped card/side.
 */
export function getTargetPixels300Dpi(
  presetId: DocPresetId,
  dualSide: boolean,
  dpi = 300,
): { widthPx: number; heightPx: number; widthMm: number; heightMm: number } {
  const preset = getDocPreset(presetId)
  const widthMm = dualSide && preset.supportsDualSide ? preset.splitWidthMm : preset.singleWidthMm
  const heightMm = dualSide && preset.supportsDualSide ? preset.splitHeightMm : preset.singleHeightMm
  return {
    widthPx: Math.round((widthMm / 25.4) * dpi),
    heightPx: Math.round((heightMm / 25.4) * dpi),
    widthMm,
    heightMm,
  }
}

/**
 * Compute initial centered crop rectangle in natural image pixels scaled proportionally
 * to real physical mm (relative to an A4 sheet), so switching Big Aadhaar between
 * Single Side (186×85 mm) and Front + Back (92×85 mm) visibly halves the box width
 * while preserving the exact same height.
 */
export function computeInitialCropRectPx(
  imgW: number,
  imgH: number,
  presetId: DocPresetId,
  dualSide: boolean,
  boxRotated = false,
): { x: number; y: number; width: number; height: number } {
  const preset = getDocPreset(presetId)
  const baseW = dualSide && preset.supportsDualSide ? preset.splitWidthMm : preset.singleWidthMm
  const baseH = dualSide && preset.supportsDualSide ? preset.splitHeightMm : preset.singleHeightMm
  const widthMm = boxRotated ? baseH : baseW
  const heightMm = boxRotated ? baseW : baseH
  const ratio = widthMm / heightMm

  const isPortraitImg = imgH >= imgW
  const refW = isPortraitImg ? 210 : 297
  const refH = isPortraitImg ? 297 : 210
  const pxPerMm = Math.min(imgW / refW, imgH / refH) * 0.86

  let w = widthMm * pxPerMm
  let h = heightMm * pxPerMm

  // Ensure very small presets (e.g. 35×45 mm Passport Photo) remain comfortable to grab
  const minLong = Math.min(imgW, imgH) * 0.28
  if (Math.max(w, h) < minLong) {
    const boost = minLong / Math.max(w, h, 1)
    w *= boost
    h *= boost
  }

  // Clamp cleanly inside 88% of image bounds while strictly preserving exact ratio
  const maxW = imgW * 0.88
  const maxH = imgH * 0.88
  if (w > maxW) {
    w = maxW
    h = w / ratio
  }
  if (h > maxH) {
    h = maxH
    w = h * ratio
  }

  const x = Math.max(0, (imgW - w) / 2)
  const y = Math.max(0, (imgH - h) / 2)
  return { x, y, width: w, height: h }
}

/**
 * Compute the exact unrotated bounding box & sub-card rects for a SheetItem,
 * then apply 90° clockwise rotation if `item.rotated` is true.
 */
export function getItemBoxMm(item: SheetItem): ItemBoxMm {
  const preset = getDocPreset(item.presetId)
  const hasBack = Boolean(item.backSrc)
  const cardW = hasBack ? preset.splitWidthMm : preset.singleWidthMm
  const cardH = hasBack ? preset.splitHeightMm : preset.singleHeightMm
  const gap = item.pairGapMm ?? DEFAULT_PAIR_GAP_MM

  if (!hasBack) {
    const w = item.rotated ? cardH : cardW
    const h = item.rotated ? cardW : cardH
    return {
      xMm: item.xMm,
      yMm: item.yMm,
      widthMm: w,
      heightMm: h,
      cards: [
        {
          side: 'front',
          xMm: item.xMm,
          yMm: item.yMm,
          widthMm: w,
          heightMm: h,
        },
      ],
    }
  }

  // Dual-side pair
  const rawSideBySide = item.pairArrangement === 'side-by-side'
  const effectiveSideBySide = item.rotated ? !rawSideBySide : rawSideBySide
  const subW = item.rotated ? cardH : cardW
  const subH = item.rotated ? cardW : cardH

  if (effectiveSideBySide) {
    const totalW = subW * 2 + gap
    const totalH = subH
    return {
      xMm: item.xMm,
      yMm: item.yMm,
      widthMm: totalW,
      heightMm: totalH,
      cards: [
        { side: 'front', xMm: item.xMm, yMm: item.yMm, widthMm: subW, heightMm: subH },
        { side: 'back', xMm: item.xMm + subW + gap, yMm: item.yMm, widthMm: subW, heightMm: subH },
      ],
    }
  }

  const totalW = subW
  const totalH = subH * 2 + gap
  return {
    xMm: item.xMm,
    yMm: item.yMm,
    widthMm: totalW,
    heightMm: totalH,
    cards: [
      { side: 'front', xMm: item.xMm, yMm: item.yMm, widthMm: subW, heightMm: subH },
      { side: 'back', xMm: item.xMm, yMm: item.yMm + subH + gap, widthMm: subW, heightMm: subH },
    ],
  }
}

/**
 * Determine if a SheetItem overflows the selected paper boundaries (at TRUE 1:1 mm scale).
 * Tolerance of 0.1 mm absorbs floating-point rounding.
 */
export function computeItemOverflowMm(
  item: SheetItem,
  paperWidthMm: number,
  paperHeightMm: number,
): OverflowInfo {
  const box = getItemBoxMm(item)
  const eps = 0.1
  const cutLeftMm = Math.max(0, -box.xMm)
  const cutTopMm = Math.max(0, -box.yMm)
  const cutRightMm = Math.max(0, box.xMm + box.widthMm - paperWidthMm)
  const cutBottomMm = Math.max(0, box.yMm + box.heightMm - paperHeightMm)

  const maxCutMm = Math.max(cutLeftMm, cutTopMm, cutRightMm, cutBottomMm)
  const isOverflowing = maxCutMm > eps

  let reason: OverflowInfo['reason'] = 'fits'
  if (isOverflowing) {
    const widerThanPaper = box.widthMm > paperWidthMm + eps
    const tallerThanPaper = box.heightMm > paperHeightMm + eps
    if (widerThanPaper && tallerThanPaper) reason = 'too-large'
    else if (widerThanPaper) reason = 'too-wide'
    else if (tallerThanPaper) reason = 'too-tall'
    else reason = 'out-of-bounds'
  }

  return {
    isOverflowing,
    cutRightMm: Math.round(cutRightMm * 10) / 10,
    cutBottomMm: Math.round(cutBottomMm * 10) / 10,
    cutLeftMm: Math.round(cutLeftMm * 10) / 10,
    cutTopMm: Math.round(cutTopMm * 10) / 10,
    maxCutMm: Math.round(maxCutMm * 10) / 10,
    reason,
  }
}

/**
 * Check if two axis-aligned mm boxes overlap (including required spacing gap).
 */
function boxesOverlap(
  a: { xMm: number; yMm: number; widthMm: number; heightMm: number },
  b: { xMm: number; yMm: number; widthMm: number; heightMm: number },
  gapMm: number,
): boolean {
  return !(
    a.xMm + a.widthMm + gapMm <= b.xMm + 0.05 ||
    b.xMm + b.widthMm + gapMm <= a.xMm + 0.05 ||
    a.yMm + a.heightMm + gapMm <= b.yMm + 0.05 ||
    b.yMm + b.heightMm + gapMm <= a.yMm + 0.05
  )
}

/**
 * Find the best non-overlapping top-to-bottom slot on the selected paper for a new locked-size item.
 * If the item is larger than the paper, places it at (SAFE_MARGIN_MM, SAFE_MARGIN_MM) without shrinking
 * so the overflow warning shows clearly.
 */
export function findNextSlotMm(
  existingItems: SheetItem[],
  candidateWidthMm: number,
  candidateHeightMm: number,
  paperWidthMm: number,
  paperHeightMm: number,
): { xMm: number; yMm: number; fitsInsidePaper: boolean } {
  const existingBoxes = existingItems.map(getItemBoxMm)

  // If item physically exceeds paper dimensions, place near top-left so overflow is visible.
  if (candidateWidthMm > paperWidthMm || candidateHeightMm > paperHeightMm) {
    const startX = Math.max(0, Math.min(SAFE_MARGIN_MM, (paperWidthMm - candidateWidthMm) / 2))
    const startY = existingBoxes.length === 0
      ? Math.max(0, SAFE_MARGIN_MM)
      : Math.max(SAFE_MARGIN_MM, Math.max(...existingBoxes.map((b) => b.yMm + b.heightMm)) + ITEM_GAP_MM)
    return {
      xMm: Math.round(Math.max(0, startX) * 10) / 10,
      yMm: Math.round(Math.max(0, startY) * 10) / 10,
      fitsInsidePaper: false,
    }
  }

  // Center single wide item horizontally when starting a clean row; try candidate Y rows first.
  const centeredX = Math.max(
    SAFE_MARGIN_MM,
    Math.round(((paperWidthMm - candidateWidthMm) / 2) * 10) / 10,
  )

  const candidateYs = Array.from(
    new Set([
      SAFE_MARGIN_MM,
      ...existingBoxes.map((b) => b.yMm),
      ...existingBoxes.map((b) => Math.round((b.yMm + b.heightMm + ITEM_GAP_MM) * 10) / 10),
    ]),
  ).sort((a, b) => a - b)

  const candidateXs = Array.from(
    new Set([
      SAFE_MARGIN_MM,
      centeredX,
      ...existingBoxes.map((b) => Math.round((b.xMm + b.widthMm + ITEM_GAP_MM) * 10) / 10),
    ]),
  ).sort((a, b) => a - b)

  const usableW = paperWidthMm - SAFE_MARGIN_MM * 2
  const canShareRow = candidateWidthMm * 2 + ITEM_GAP_MM <= usableW + 0.1

  for (const y of candidateYs) {
    if (y + candidateHeightMm > paperHeightMm - SAFE_MARGIN_MM + 0.1) continue
    // Prefer left-to-right grid packing when multiple items fit side-by-side (e.g. Passport Photos),
    // otherwise center full-width cards (ID pairs, Big Aadhaar, Admit Card) on unoccupied rows.
    const rowOccupied = existingBoxes.some(
      (b) => !(y + candidateHeightMm + ITEM_GAP_MM <= b.yMm || b.yMm + b.heightMm + ITEM_GAP_MM <= y),
    )
    const orderedXs =
      rowOccupied || canShareRow
        ? candidateXs
        : [centeredX, ...candidateXs.filter((x) => x !== centeredX)]

    for (const x of orderedXs) {
      if (x + candidateWidthMm > paperWidthMm - SAFE_MARGIN_MM + 0.1) continue
      const probe = { xMm: x, yMm: y, widthMm: candidateWidthMm, heightMm: candidateHeightMm }
      if (!existingBoxes.some((b) => boxesOverlap(probe, b, ITEM_GAP_MM))) {
        return {
          xMm: Math.round(x * 10) / 10,
          yMm: Math.round(y * 10) / 10,
          fitsInsidePaper: true,
        }
      }
    }
  }

  // Paper has no remaining free slot — place below lowest item so overflow warning appears clearly.
  const lowestBottom =
    existingBoxes.length > 0
      ? Math.max(...existingBoxes.map((b) => b.yMm + b.heightMm)) + ITEM_GAP_MM
      : SAFE_MARGIN_MM
  return {
    xMm: canShareRow ? SAFE_MARGIN_MM : centeredX,
    yMm: Math.round(lowestBottom * 10) / 10,
    fitsInsidePaper: false,
  }
}

/**
 * Auto-repack all existing items neatly onto a newly selected paper/orientation
 * while NEVER shrinking any item's locked mm dimensions.
 */
export function repackItemsOnPaper(
  items: SheetItem[],
  paperWidthMm: number,
  paperHeightMm: number,
): SheetItem[] {
  const placed: SheetItem[] = []
  for (const item of items) {
    const box = getItemBoxMm(item)
    const slot = findNextSlotMm(placed, box.widthMm, box.heightMm, paperWidthMm, paperHeightMm)
    placed.push({
      ...item,
      xMm: slot.xMm,
      yMm: slot.yMm,
    })
  }
  return placed
}

/**
 * Compute the largest clean remaining empty region below placed items on the paper,
 * plus human-readable suggestions of what locked presets (including 35×45 mm Passport Photos) fit there.
 */
export function computeFreeSpaceMm(
  items: SheetItem[],
  paperWidthMm: number,
  paperHeightMm: number,
): FreeSpaceInfo | null {
  const usableW = Math.max(0, paperWidthMm - SAFE_MARGIN_MM * 2)
  const boxes = items.map(getItemBoxMm)
  const usedBottom =
    boxes.length > 0 ? Math.max(...boxes.map((b) => b.yMm + b.heightMm)) + ITEM_GAP_MM : SAFE_MARGIN_MM
  const freeH = Math.round((paperHeightMm - SAFE_MARGIN_MM - usedBottom) * 10) / 10
  const freeW = Math.round(usableW * 10) / 10

  if (freeH < 24 || freeW < 35) return null

  const idPairW = 85.6 * 2 + DEFAULT_PAIR_GAP_MM // 174.2 mm
  const idPairH = 54
  const fitsStandardIdPair =
    (freeW >= idPairW && freeH >= idPairH) || (freeW >= 85.6 && freeH >= idPairH * 2 + DEFAULT_PAIR_GAP_MM)
  const fitsStandardIdSingle =
    (freeW >= 85.6 && freeH >= 54) || (freeW >= 54 && freeH >= 85.6)
  const fitsBigAadhaar = freeW >= 186 && freeH >= 85
  const fitsAdmitCard = freeW >= 195 && freeH >= 135

  const idRowsFit =
    freeW >= idPairW ? Math.floor((freeH + ITEM_GAP_MM) / (idPairH + ITEM_GAP_MM)) : 0

  const passportCols = Math.floor((freeW + ITEM_GAP_MM) / (35 + ITEM_GAP_MM))
  const passportRows = Math.floor((freeH + ITEM_GAP_MM) / (45 + ITEM_GAP_MM))
  const passportPhotosFit = Math.max(0, passportCols * passportRows)

  const passportTail =
    passportPhotosFit > 0
      ? ` or ${passportPhotosFit} Passport ${passportPhotosFit === 1 ? 'Photo' : 'Photos'}`
      : ''

  let summary = `${Math.round(freeW)} × ${Math.round(freeH)} mm free`
  if (fitsAdmitCard) {
    summary = `Fits 1 Admit Card, ${Math.max(1, idRowsFit)} ${idRowsFit === 1 ? 'ID' : 'IDs'}${passportTail}`
  } else if (fitsBigAadhaar) {
    summary = `Fits 1 Big Aadhaar, ${Math.max(1, idRowsFit)} ${idRowsFit === 1 ? 'ID' : 'IDs'}${passportTail}`
  } else if (idRowsFit >= 1) {
    summary = `Fits ${idRowsFit} more ${idRowsFit === 1 ? 'ID' : 'IDs'}${passportTail}`
  } else if (fitsStandardIdPair) {
    summary = `Fits 1 ID (Top-Bottom)${passportTail}`
  } else if (passportPhotosFit >= 1) {
    summary = `Fits ${passportPhotosFit} Passport ${passportPhotosFit === 1 ? 'Photo' : 'Photos'} (35×45 mm)`
  } else if (fitsStandardIdSingle) {
    summary = 'Fits 1 single-side ID Card'
  }

  return {
    xMm: SAFE_MARGIN_MM,
    yMm: Math.round(usedBottom * 10) / 10,
    widthMm: freeW,
    heightMm: freeH,
    fitsStandardIdPair,
    fitsStandardIdSingle,
    fitsBigAadhaar,
    fitsAdmitCard,
    passportPhotosFit,
    summary,
  }
}

/**
 * Recommend the smallest paper + orientation that fits the overflowing item (or all items).
 */
export function getRecommendedPaper(
  items: SheetItem[],
  currentPaperId: PrintPaperId,
  currentOrientation: PaperOrientation,
): PaperRecommendation | null {
  if (items.length === 0) return null
  const candidates: Array<{ paperId: PrintPaperId; orientation: PaperOrientation; area: number }> = []
  for (const paper of PRINT_PAPERS) {
    for (const orientation of ['portrait', 'landscape'] as const) {
      if (paper.id === currentPaperId && orientation === currentOrientation) continue
      const dims = getPaperDimensionsMm(paper.id, orientation)
      const repacked = repackItemsOnPaper(items, dims.widthMm, dims.heightMm)
      const allFit = repacked.every(
        (it) => !computeItemOverflowMm(it, dims.widthMm, dims.heightMm).isOverflowing,
      )
      if (allFit) {
        candidates.push({
          paperId: paper.id,
          orientation,
          area: dims.widthMm * dims.heightMm,
        })
      }
    }
  }
  if (candidates.length === 0) return null
  // Prefer same paper rotated first, otherwise smallest paper that fits (with A4 Portrait preferred when tied)
  candidates.sort((a, b) => {
    const aSamePaper = a.paperId === currentPaperId ? 0 : 1
    const bSamePaper = b.paperId === currentPaperId ? 0 : 1
    if (aSamePaper !== bSamePaper) return aSamePaper - bSamePaper
    if (a.area !== b.area) return a.area - b.area
    return a.orientation === 'portrait' ? -1 : 1
  })
  const best = candidates[0]
  const spec = getPaperSpec(best.paperId)
  const label =
    best.paperId === currentPaperId
      ? `Rotate to ${best.orientation === 'landscape' ? 'Landscape' : 'Portrait'}`
      : `Switch to ${spec.shortLabel}${best.orientation === 'landscape' ? ' Landscape' : ''}`
  return {
    paperId: best.paperId,
    orientation: best.orientation,
    label,
  }
}
