import { clampNumber as clamp } from './file-utils'
import type { Point, Quad } from './image-utils'
import { computeInitialCropRectPx } from './id-print-layout'
import type { DocId } from './types'

export type CropCorner = 'tl' | 'tr' | 'br' | 'bl'
export type CropEdge = 'top' | 'right' | 'bottom' | 'left'
export type CropHandle = CropCorner | CropEdge | 'move'

export const EDGE_CORNERS: Record<CropEdge, [CropCorner, CropCorner]> = {
  top: ['tl', 'tr'],
  right: ['tr', 'br'],
  bottom: ['br', 'bl'],
  left: ['bl', 'tl'],
}

const MIN_BOX_SIZE = 32

export function isConvexQuad(q: Quad): boolean {
  const pts = [q.tl, q.tr, q.br, q.bl]
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % 4]
    const c = pts[(i + 2) % 4]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) < 1e-3) return false
    const s = cross > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (sign !== s) return false
  }
  return true
}


function rectQuad(left: number, top: number, width: number, height: number): Quad {
  return {
    tl: { x: left, y: top },
    tr: { x: left + width, y: top },
    br: { x: left + width, y: top + height },
    bl: { x: left, y: top + height },
  }
}

function lerpQuad(a: Quad, b: Quad, t: number): Quad {
  const lerp = (p1: Point, p2: Point): Point => ({
    x: p1.x + (p2.x - p1.x) * t,
    y: p1.y + (p2.y - p1.y) * t,
  })
  return {
    tl: lerp(a.tl, b.tl),
    tr: lerp(a.tr, b.tr),
    br: lerp(a.br, b.br),
    bl: lerp(a.bl, b.bl),
  }
}

/**
 * If `candidate` is convex, return it directly; otherwise binary-search along
 * the segment from `start` to `candidate` to return the furthest valid convex
 * quad so fast drags or skewed quads never abruptly freeze mid-drag.
 */
function resolveConvexDrag(start: Quad, candidate: Quad, fallback: Quad): Quad {
  if (isConvexQuad(candidate)) return candidate
  if (!isConvexQuad(start)) return fallback
  let lo = 0
  let hi = 1
  let best = start
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2
    const probe = lerpQuad(start, candidate, mid)
    if (isConvexQuad(probe)) {
      best = probe
      lo = mid
    } else {
      hi = mid
    }
  }
  return best
}

export interface DragQuadParams {
  handle: CropHandle
  startQuad: Quad
  currentQuad: Quad
  dxNat: number
  dyNat: number
  natW: number
  natH: number
  lockedAspectRatio?: number
  rectangular?: boolean
}

export function computeDraggedQuad({
  handle,
  startQuad: s,
  currentQuad: current,
  dxNat,
  dyNat,
  natW,
  natH,
  lockedAspectRatio,
  rectangular = false,
}: DragQuadParams): Quad {
  const minSpan = Math.max(8, Math.min(MIN_BOX_SIZE, natW * 0.25, natH * 0.25))

  if (handle === 'move') {
    const minX = Math.min(s.tl.x, s.tr.x, s.br.x, s.bl.x)
    const maxX = Math.max(s.tl.x, s.tr.x, s.br.x, s.bl.x)
    const minY = Math.min(s.tl.y, s.tr.y, s.br.y, s.bl.y)
    const maxY = Math.max(s.tl.y, s.tr.y, s.br.y, s.bl.y)
    const clampedDx = clamp(dxNat, -minX, natW - maxX)
    const clampedDy = clamp(dyNat, -minY, natH - maxY)
    return {
      tl: { x: s.tl.x + clampedDx, y: s.tl.y + clampedDy },
      tr: { x: s.tr.x + clampedDx, y: s.tr.y + clampedDy },
      br: { x: s.br.x + clampedDx, y: s.br.y + clampedDy },
      bl: { x: s.bl.x + clampedDx, y: s.bl.y + clampedDy },
    }
  }

  if (handle in EDGE_CORNERS) {
    const edge = handle as CropEdge

    if (lockedAspectRatio) {
      const left = Math.min(s.tl.x, s.bl.x)
      const right = Math.max(s.tr.x, s.br.x)
      const top = Math.min(s.tl.y, s.tr.y)
      const bottom = Math.max(s.bl.y, s.br.y)
      const cx = (left + right) / 2
      const cy = (top + bottom) / 2
      const minW = Math.min(natW, Math.max(minSpan, minSpan * lockedAspectRatio))
      const minH = minW / lockedAspectRatio

      if (edge === 'left' || edge === 'right') {
        const anchorX = edge === 'left' ? right : left
        const maxW = Math.min(
          edge === 'left' ? anchorX : natW - anchorX,
          natH * lockedAspectRatio,
        )
        const rawW = edge === 'left' ? right - (left + dxNat) : right + dxNat - left
        const w = clamp(rawW, Math.min(minW, maxW), maxW)
        const h = w / lockedAspectRatio
        const newLeft = edge === 'left' ? anchorX - w : anchorX
        const newTop = clamp(cy - h / 2, 0, natH - h)
        return rectQuad(newLeft, newTop, w, h)
      }

      const anchorY = edge === 'top' ? bottom : top
      const maxH = Math.min(
        edge === 'top' ? anchorY : natH - anchorY,
        natW / lockedAspectRatio,
      )
      const rawH = edge === 'top' ? bottom - (top + dyNat) : bottom + dyNat - top
      const h = clamp(rawH, Math.min(minH, maxH), maxH)
      const w = h * lockedAspectRatio
      const newTop = edge === 'top' ? anchorY - h : anchorY
      const newLeft = clamp(cx - w / 2, 0, natW - w)
      return rectQuad(newLeft, newTop, w, h)
    }

    // Free & rectangular single-axis edge drag:
    // Clamp each endpoint individually to [0..natW/natH] and minSpan from its
    // opposite corner. Whenever both endpoints are inside bounds, both shift by
    // the exact same delta (preserving edge tilt); if one endpoint hits an image
    // border on a skewed quad, the other endpoint keeps sliding smoothly instead
    // of freezing the whole edge.
    if (edge === 'left') {
      const maxLeftTl = Math.max(0, s.tr.x - minSpan)
      const maxLeftBl = Math.max(0, s.br.x - minSpan)
      const candidate: Quad = {
        ...s,
        tl: { x: clamp(s.tl.x + dxNat, 0, maxLeftTl), y: s.tl.y },
        bl: { x: clamp(s.bl.x + dxNat, 0, maxLeftBl), y: s.bl.y },
      }
      return resolveConvexDrag(s, candidate, current)
    }

    if (edge === 'right') {
      const minRightTr = Math.min(natW, s.tl.x + minSpan)
      const minRightBr = Math.min(natW, s.bl.x + minSpan)
      const candidate: Quad = {
        ...s,
        tr: { x: clamp(s.tr.x + dxNat, minRightTr, natW), y: s.tr.y },
        br: { x: clamp(s.br.x + dxNat, minRightBr, natW), y: s.br.y },
      }
      return resolveConvexDrag(s, candidate, current)
    }

    if (edge === 'top') {
      const maxTopTl = Math.max(0, s.bl.y - minSpan)
      const maxTopTr = Math.max(0, s.br.y - minSpan)
      const candidate: Quad = {
        ...s,
        tl: { x: s.tl.x, y: clamp(s.tl.y + dyNat, 0, maxTopTl) },
        tr: { x: s.tr.x, y: clamp(s.tr.y + dyNat, 0, maxTopTr) },
      }
      return resolveConvexDrag(s, candidate, current)
    }

    const minBotBl = Math.min(natH, s.tl.y + minSpan)
    const minBotBr = Math.min(natH, s.tr.y + minSpan)
    const candidate: Quad = {
      ...s,
      bl: { x: s.bl.x, y: clamp(s.bl.y + dyNat, minBotBl, natH) },
      br: { x: s.br.x, y: clamp(s.br.y + dyNat, minBotBr, natH) },
    }
    return resolveConvexDrag(s, candidate, current)
  }

  const corner = handle as CropCorner

  if (lockedAspectRatio) {
    const opposite: Record<CropCorner, CropCorner> = {
      tl: 'br',
      tr: 'bl',
      br: 'tl',
      bl: 'tr',
    }
    const anchor = s[opposite[corner]]
    const dirX = corner === 'tr' || corner === 'br' ? 1 : -1
    const dirY = corner === 'bl' || corner === 'br' ? 1 : -1

    const maxW = dirX > 0 ? natW - anchor.x : anchor.x
    const maxH = dirY > 0 ? natH - anchor.y : anchor.y
    const maxBoxW = Math.min(maxW, maxH * lockedAspectRatio)
    const minBoxW = Math.min(maxBoxW, Math.max(minSpan, minSpan * lockedAspectRatio))

    const pointerX = s[corner].x + dxNat
    const pointerY = s[corner].y + dyNat
    const rawW = (pointerX - anchor.x) * dirX
    const rawH = (pointerY - anchor.y) * dirY
    const desiredW = Math.max(rawW, rawH * lockedAspectRatio)
    const w = clamp(desiredW, minBoxW, maxBoxW)
    const h = w / lockedAspectRatio

    const newLeft = dirX > 0 ? anchor.x : anchor.x - w
    const newTop = dirY > 0 ? anchor.y : anchor.y - h
    return rectQuad(newLeft, newTop, w, h)
  }

  if (rectangular) {
    const left = Math.min(s.tl.x, s.bl.x)
    const right = Math.max(s.tr.x, s.br.x)
    const top = Math.min(s.tl.y, s.tr.y)
    const bottom = Math.max(s.bl.y, s.br.y)

    let nextLeft = left
    let nextRight = right
    let nextTop = top
    let nextBottom = bottom

    if (corner === 'tl' || corner === 'bl') {
      nextLeft = clamp(left + dxNat, 0, Math.max(0, right - minSpan))
    } else {
      nextRight = clamp(right + dxNat, Math.min(natW, left + minSpan), natW)
    }
    if (corner === 'tl' || corner === 'tr') {
      nextTop = clamp(top + dyNat, 0, Math.max(0, bottom - minSpan))
    } else {
      nextBottom = clamp(bottom + dyNat, Math.min(natH, top + minSpan), natH)
    }
    return rectQuad(nextLeft, nextTop, nextRight - nextLeft, nextBottom - nextTop)
  }

  const moved: Point = {
    x: clamp(s[corner].x + dxNat, 0, natW),
    y: clamp(s[corner].y + dyNat, 0, natH),
  }
  const candidate: Quad = { ...s, [corner]: moved }
  return resolveConvexDrag(s, candidate, current)
}

export interface HandleHitSizing {
  /** Hitbox diameter for each corner in display pixels. */
  cornerHit: number
  /** Perpendicular touch thickness of each full-length edge strip in display pixels. */
  edgeThickness: number
}

/**
 * Compute corner and edge hit dimensions from the quad's current display size
 * so corners never swallow adjacent edges on small mobile crop boxes (e.g.
 * Standard ID or Passport Photo on an A4 PDF) while keeping generous touch
 * targets on larger boxes.
 */
export function computeHandleHitSizing(dPts: Quad): HandleHitSizing {
  const topLen = Math.hypot(dPts.tr.x - dPts.tl.x, dPts.tr.y - dPts.tl.y)
  const rightLen = Math.hypot(dPts.br.x - dPts.tr.x, dPts.br.y - dPts.tr.y)
  const bottomLen = Math.hypot(dPts.bl.x - dPts.br.x, dPts.bl.y - dPts.br.y)
  const leftLen = Math.hypot(dPts.tl.x - dPts.bl.x, dPts.tl.y - dPts.bl.y)
  const minSide = Math.min(topLen, rightLen, bottomLen, leftLen)

  const cornerHit = Math.round(clamp(minSide * 0.34, 22, 36))
  const edgeThickness = Math.round(clamp(minSide * 0.42, 22, 36))
  return { cornerHit, edgeThickness }
}

/**
 * Default centered crop box for the Dashboard Document Scanner (`aadhaar`,
 * `voter`, `pan`, `ration`, `others`, `image-tools`). Opens comfortably inset
 * with clear margins (~70–82% span) just like Print Studio so corners and edge
 * lines are immediately easy to grab instead of starting pinned to the image
 * borders; users can still tap `Auto` or `Full` in the toolbar anytime.
 */
export function computeDefaultScannerQuad(
  docId: DocId,
  imgW: number,
  imgH: number,
  lockedRatio?: number,
): Quad {
  if (docId === 'aadhaar' || docId === 'voter' || docId === 'pan' || docId === 'ration') {
    const r = computeInitialCropRectPx(imgW, imgH, 'standard-id', true, false)
    return rectQuad(r.x, r.y, r.width, r.height)
  }

  if (docId === 'image-tools') {
    if (lockedRatio && lockedRatio > 0) {
      const maxW = imgW * 0.72
      const maxH = imgH * 0.76
      let w = maxW
      let h = w / lockedRatio
      if (h > maxH) {
        h = maxH
        w = h * lockedRatio
      }
      return rectQuad(Math.max(0, (imgW - w) / 2), Math.max(0, (imgH - h) / 2), w, h)
    }
    const w = imgW * 0.8
    const h = imgH * 0.78
    return rectQuad((imgW - w) / 2, (imgH - h) / 2, w, h)
  }

  // Others Docs / Quick Doc Scan: comfortable 82% centered inset
  const w = imgW * 0.82
  const h = imgH * 0.82
  return rectQuad((imgW - w) / 2, (imgH - h) / 2, w, h)
}

/**
 * Rotate a crop box 90° in place around its current center (swapping width and
 * height) while clamping cleanly inside the image bounds.
 */
export function rotateQuadBox90InPlace(quad: Quad, imgW: number, imgH: number): Quad {
  const minX = Math.min(quad.tl.x, quad.tr.x, quad.br.x, quad.bl.x)
  const maxX = Math.max(quad.tl.x, quad.tr.x, quad.br.x, quad.bl.x)
  const minY = Math.min(quad.tl.y, quad.tr.y, quad.br.y, quad.bl.y)
  const maxY = Math.max(quad.tl.y, quad.tr.y, quad.br.y, quad.bl.y)

  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const currW = Math.max(MIN_BOX_SIZE, maxX - minX)
  const currH = Math.max(MIN_BOX_SIZE, maxY - minY)

  let nextW = currH
  let nextH = currW
  const ratio = nextW / nextH
  if (nextW > imgW) {
    nextW = imgW
    nextH = nextW / ratio
  }
  if (nextH > imgH) {
    nextH = imgH
    nextW = nextH * ratio
  }

  const left = clamp(cx - nextW / 2, 0, Math.max(0, imgW - nextW))
  const top = clamp(cy - nextH / 2, 0, Math.max(0, imgH - nextH))
  return rectQuad(left, top, nextW, nextH)
}
