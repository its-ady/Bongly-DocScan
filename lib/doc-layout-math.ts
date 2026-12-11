import type { DocId } from './types'

export interface LayoutImageDims {
  w: number
  h: number
}

export interface BoxMM {
  x: number
  y: number
  w: number
  h: number
}

export const A4_W_MM = 210
export const A4_H_MM = 297

// Layout constants (mm)
export const TOP_MARGIN_MM = 35
export const SIDE_MARGIN_MM = 12
export const CARD_GAP_MM = 10

// Real-world card sizes (mm).
// Digital ID Ration cards match standard PVC/ISO CR80 (85.6 × 54 mm), while
// older/larger RKSY-1 & RKSY-2 Ration cards (ratio < 1.46) print at 105 mm
// on the long edge so small family/dealer text remains crisp without filling the A4 sheet.
export const STD_LONG_MM = 85.6 // Aadhaar / PAN / new Voter / digital ID Ration
export const OLD_LONG_MM = 90 // Old squarer Voter cards (90 × 70 mm)
export const RATION_OLD_LONG_MM = 105 // Older/larger RKSY-1 & RKSY-2 Ration cards
export const RATIO_THRESHOLD = 1.43
export const RATION_RATIO_THRESHOLD = 1.46

export function isPortraitDims(img: LayoutImageDims): boolean {
  return img.h >= img.w
}

export function realSizeMM(img: LayoutImageDims, docId: DocId): { w: number; h: number } {
  const longPx = Math.max(img.w, img.h)
  const shortPx = Math.max(1, Math.min(img.w, img.h))
  const ratio = longPx / shortPx
  const longMM =
    docId === 'ration'
      ? ratio >= RATION_RATIO_THRESHOLD
        ? STD_LONG_MM
        : RATION_OLD_LONG_MM
      : ratio >= RATIO_THRESHOLD
        ? STD_LONG_MM
        : OLD_LONG_MM
  const shortMM = longMM / ratio
  return isPortraitDims(img)
    ? { w: shortMM, h: longMM }
    : { w: longMM, h: shortMM }
}

export function computeDocLayoutMM(images: LayoutImageDims[], docId: DocId): BoxMM[] {
  if (images.length === 0) return []

  if (images.length === 1) {
    const s = realSizeMM(images[0], docId)
    return [{ x: (A4_W_MM - s.w) / 2, y: TOP_MARGIN_MM, w: s.w, h: s.h }]
  }

  const [a, b] = images
  const sA = realSizeMM(a, docId)
  const sB = realSizeMM(b, docId)
  const maxContentW = A4_W_MM - SIDE_MARGIN_MM * 2
  const maxContentH = A4_H_MM - TOP_MARGIN_MM - 20

  // Place side-by-side only when BOTH sides are portrait and fit cleanly within margins.
  const canPlaceSideBySide =
    isPortraitDims(a) && isPortraitDims(b) && sA.w + CARD_GAP_MM + sB.w <= maxContentW

  if (canPlaceSideBySide) {
    const totalW = sA.w + CARD_GAP_MM + sB.w
    const startX = (A4_W_MM - totalW) / 2
    return [
      { x: startX, y: TOP_MARGIN_MM, w: sA.w, h: sA.h },
      { x: startX + sA.w + CARD_GAP_MM, y: TOP_MARGIN_MM, w: sB.w, h: sB.h },
    ]
  }

  // Otherwise stack top-to-bottom (handles landscape, mixed orientation, and larger cards).
  const totalH = sA.h + CARD_GAP_MM + sB.h
  const scale = totalH > maxContentH ? maxContentH / totalH : 1
  const wA = sA.w * scale
  const hA = sA.h * scale
  const wB = sB.w * scale
  const hB = sB.h * scale
  const yA = TOP_MARGIN_MM
  const yB = yA + hA + CARD_GAP_MM * scale

  return [
    { x: (A4_W_MM - wA) / 2, y: yA, w: wA, h: hA },
    { x: (A4_W_MM - wB) / 2, y: yB, w: wB, h: hB },
  ]
}
