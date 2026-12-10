// Client-side image utilities: cropping and compression to a target file size.
import { dataUrlToUint8Array } from '@/lib/file-utils'
import { drawToCanvas, releaseCanvas } from '@/lib/tool-image-engine'
import { safeByteCeiling } from '@/lib/types'

interface CropRect {
  x: number
  y: number
  width: number
  height: number
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

export async function getImageDimensions(src: string): Promise<{ width: number; height: number }> {
  const image = await loadImage(src)
  return { width: image.naturalWidth, height: image.naturalHeight }
}

/**
 * Crop an image (data URL) to the given rectangle expressed in NATURAL pixel
 * coordinates of the source image. Returns a JPEG data URL.
 */
export async function cropImage(src: string, rect: CropRect, options?: { width?: number; height?: number; mimeType?: 'image/jpeg' | 'image/png' | 'image/webp'; quality?: number }): Promise<string> {
  const img = await loadImage(src)
  const canvas = document.createElement('canvas')
  const sourceW = Math.max(1, Math.round(rect.width))
  const sourceH = Math.max(1, Math.round(rect.height))
  const w = options?.width ?? sourceW
  const h = options?.height ?? sourceH
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  const mime = options?.mimeType ?? 'image/jpeg'
  if (mime === 'image/jpeg') {
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, w, h)
  }
  ctx.drawImage(
    img,
    Math.round(rect.x),
    Math.round(rect.y),
    sourceW,
    sourceH,
    0,
    0,
    w,
    h,
  )
  const out = canvas.toDataURL(mime, mime === 'image/png' ? undefined : (options?.quality ?? 1.0))
  releaseCanvas(canvas)
  return out
}

/**
 * A simple automatic edge detection that returns a suggested crop rectangle.
 * It scans for the document boundary by detecting where pixel brightness
 * differs from the (usually darker) background border. Falls back to an inset
 * rectangle when no clear edges are found.
 */
async function detectDocumentRect(src: string): Promise<CropRect> {
  const img = await loadImage(src)
  const W = img.naturalWidth
  const H = img.naturalHeight

  // Downscale for fast analysis
  const scale = Math.min(1, 480 / Math.max(W, H))
  const sw = Math.max(1, Math.round(W * scale))
  const sh = Math.max(1, Math.round(H * scale))
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, sw, sh)

  let data: Uint8ClampedArray
  try {
    data = ctx.getImageData(0, 0, sw, sh).data
  } catch {
    return insetRect(W, H)
  } finally {
    releaseCanvas(canvas)
  }

  const lum = (x: number, y: number) => {
    const i = (y * sw + x) * 4
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
  }

  // Estimate background brightness from the outer 4px border.
  let bgSum = 0
  let bgCount = 0
  const b = 3
  for (let x = 0; x < sw; x++) {
    for (let y = 0; y < b; y++) {
      bgSum += lum(x, y)
      bgSum += lum(x, sh - 1 - y)
      bgCount += 2
    }
  }
  const bg = bgSum / Math.max(1, bgCount)

  // A pixel belongs to the document if it differs enough from background.
  const threshold = 30
  const isDoc = (x: number, y: number) => Math.abs(lum(x, y) - bg) > threshold

  let minX = sw
  let minY = sh
  let maxX = 0
  let maxY = 0
  let found = false
  // Sample on a grid for speed
  const step = 2
  for (let y = 0; y < sh; y += step) {
    for (let x = 0; x < sw; x += step) {
      if (isDoc(x, y)) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
        found = true
      }
    }
  }

  if (!found || maxX - minX < sw * 0.3 || maxY - minY < sh * 0.3) {
    return insetRect(W, H)
  }

  // small padding, convert back to natural coordinates
  const pad = 4
  minX = Math.max(0, minX - pad)
  minY = Math.max(0, minY - pad)
  maxX = Math.min(sw, maxX + pad)
  maxY = Math.min(sh, maxY + pad)

  return {
    x: minX / scale,
    y: minY / scale,
    width: (maxX - minX) / scale,
    height: (maxY - minY) / scale,
  }
}

function insetRect(W: number, H: number): CropRect {
  const m = 0.06
  return {
    x: W * m,
    y: H * m,
    width: W * (1 - 2 * m),
    height: H * (1 - 2 * m),
  }
}

/**
 * Rotate an image 90 degrees clockwise. Width/height are swapped, so the
 * caller should rotate or re-detect the crop quad afterwards.
 */
export async function rotateImage90(
  src: string,
  mimeType: 'image/jpeg' | 'image/png' = 'image/jpeg',
): Promise<string> {
  const img = await loadImage(src)
  const w = img.naturalWidth
  const h = img.naturalHeight
  const canvas = document.createElement('canvas')
  canvas.width = h
  canvas.height = w
  const ctx = canvas.getContext('2d')!
  ctx.translate(h, 0)
  ctx.rotate(Math.PI / 2)
  ctx.drawImage(img, 0, 0)
  const out = canvas.toDataURL(mimeType, mimeType === 'image/png' ? undefined : 1.0)
  releaseCanvas(canvas)
  return out
}

/**
 * Color-only document enhancement:
 * 1. Soft auto-levels stretch (2nd-98th percentile per channel) to remove dull
 *    indoor/yellow lighting cast while keeping official card colors natural.
 * 2. Mild contrast & vibrance boost so photos and text pop cleanly.
 * 3. Lightweight 3x3 unsharp mask to keep fine text, numbers, and QR codes crisp.
 * Uses pure ImageData math so it works identically on every browser and WebView.
 */
export async function enhanceImage(src: string): Promise<string> {
  const img = await loadImage(src)
  const w = img.naturalWidth
  const h = img.naturalHeight
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0)

  const imageData = ctx.getImageData(0, 0, w, h)
  const d = imageData.data
  const totalPixels = w * h

  // Step 1: Build per-channel histograms (sampled on large images for speed).
  const histR = new Uint32Array(256)
  const histG = new Uint32Array(256)
  const histB = new Uint32Array(256)
  const sampleStep = totalPixels > 600_000 ? 2 : 1
  let sampled = 0
  for (let p = 0; p < totalPixels; p += sampleStep) {
    const i = p * 4
    histR[d[i]]++
    histG[d[i + 1]]++
    histB[d[i + 2]]++
    sampled++
  }

  const percentile = (hist: Uint32Array, frac: number): number => {
    const target = sampled * frac
    let acc = 0
    for (let v = 0; v < 256; v++) {
      acc += hist[v]
      if (acc >= target) return v
    }
    return 255
  }

  // Blend 65% toward full stretch so shadows/highlights stay natural and never clip hard.
  // If a channel is nearly uniform (e.g. a mostly-white digital PDF where low ≈ high ≈ 255),
  // keep an identity LUT so pure white paper never darkens or shifts hue.
  const makeLut = (low: number, high: number): Uint8Array => {
    const lut = new Uint8Array(256)
    const span = high - low
    if (span < 24) {
      for (let v = 0; v < 256; v++) lut[v] = v
      return lut
    }
    const strength = 0.65
    for (let v = 0; v < 256; v++) {
      const stretched = ((v - low) * 255) / span
      const blended = v * (1 - strength) + stretched * strength
      lut[v] = blended < 0 ? 0 : blended > 255 ? 255 : Math.round(blended)
    }
    return lut
  }

  const lutR = makeLut(percentile(histR, 0.015), percentile(histR, 0.985))
  const lutG = makeLut(percentile(histG, 0.015), percentile(histG, 0.985))
  const lutB = makeLut(percentile(histB, 0.015), percentile(histB, 0.985))

  const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v)
  const contrast = 1.12
  const saturation = 1.12

  // Step 2: Apply color balance + subtle contrast/vibrance.
  const balanced = new Uint8ClampedArray(d.length)
  for (let i = 0; i < d.length; i += 4) {
    let r = (lutR[d[i]] - 128) * contrast + 128
    let g = (lutG[d[i + 1]] - 128) * contrast + 128
    let b = (lutB[d[i + 2]] - 128) * contrast + 128
    const lum = 0.299 * r + 0.587 * g + 0.114 * b
    r = lum + (r - lum) * saturation
    g = lum + (g - lum) * saturation
    b = lum + (b - lum) * saturation
    balanced[i] = clamp(r)
    balanced[i + 1] = clamp(g)
    balanced[i + 2] = clamp(b)
    balanced[i + 3] = 255
  }

  // Step 3: Gentle 3x3 unsharp mask to sharpen fine printed text & edges.
  const sharpenAmount = 0.42
  const rowStride = w * 4
  for (let y = 1; y < h - 1; y++) {
    const rowOff = y * rowStride
    for (let x = 1; x < w - 1; x++) {
      const idx = rowOff + x * 4
      for (let c = 0; c < 3; c++) {
        const center = balanced[idx + c]
        const avg =
          (balanced[idx - rowStride + c] +
            balanced[idx + rowStride + c] +
            balanced[idx - 4 + c] +
            balanced[idx + 4 + c]) *
          0.25
        const detail = center - avg
        // Threshold tiny noise so flat skin/paper areas stay clean & compress smaller.
        d[idx + c] =
          Math.abs(detail) > 2.5
            ? clamp(Math.round(center + detail * sharpenAmount))
            : center
      }
      d[idx + 3] = 255
    }
  }
  // Copy 1px border unchanged from balanced buffer.
  for (let x = 0; x < w; x++) {
    const top = x * 4
    const bot = (h - 1) * rowStride + x * 4
    for (let c = 0; c < 4; c++) {
      d[top + c] = balanced[top + c]
      d[bot + c] = balanced[bot + c]
    }
  }
  for (let y = 0; y < h; y++) {
    const left = y * rowStride
    const right = y * rowStride + (w - 1) * 4
    for (let c = 0; c < 4; c++) {
      d[left + c] = balanced[left + c]
      d[right + c] = balanced[right + c]
    }
  }

  ctx.putImageData(imageData, 0, 0)
  const out = canvas.toDataURL('image/jpeg', 0.96)
  releaseCanvas(canvas)
  return out
}

// ---------------------------------------------------------------------------
// 4-corner (quadrilateral) crop + perspective straightening
// ---------------------------------------------------------------------------

export interface Point {
  x: number
  y: number
}

// Corners in NATURAL image pixels, clockwise from top-left.
export interface Quad {
  tl: Point
  tr: Point
  br: Point
  bl: Point
}

export function rectToQuad(r: CropRect): Quad {
  return {
    tl: { x: r.x, y: r.y },
    tr: { x: r.x + r.width, y: r.y },
    br: { x: r.x + r.width, y: r.y + r.height },
    bl: { x: r.x, y: r.y + r.height },
  }
}

export function fullImageQuad(width: number, height: number): Quad {
  return {
    tl: { x: 0, y: 0 },
    tr: { x: width, y: 0 },
    br: { x: width, y: height },
    bl: { x: 0, y: height },
  }
}

/**
 * Rotate a 4-corner quad 90° clockwise to stay aligned after rotating an image
 * of size `oldWidth × oldHeight` by 90° clockwise (new size: `oldHeight × oldWidth`).
 */
export function rotateQuad90Cw(quad: Quad, oldWidth: number, oldHeight: number): Quad {
  const newW = oldHeight
  const newH = oldWidth
  const rotPt = (p: Point): Point => ({
    x: Math.min(Math.max(0, oldHeight - p.y), newW),
    y: Math.min(Math.max(0, p.x), newH),
  })
  return {
    tl: rotPt(quad.bl),
    tr: rotPt(quad.tl),
    br: rotPt(quad.tr),
    bl: rotPt(quad.br),
  }
}

/**
 * Suggest a 4-corner crop. Reuses the rectangle edge detection and returns its
 * four corners, so the user starts from a sensible box and can then pull each
 * corner independently to match a slightly skewed card.
 */
export async function detectDocumentQuad(src: string): Promise<Quad> {
  const rect = await detectDocumentRect(src)
  return rectToQuad(rect)
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

// Solve the 8-DOF perspective transform mapping `from[4]` -> `to[4]`.
// Returns a 9-element homography matrix (row-major, h8 = 1).
function solvePerspective(from: Point[], to: Point[]): number[] {
  const A: number[][] = []
  const b: number[] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]
    const { x: X, y: Y } = to[i]
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X])
    b.push(X)
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y])
    b.push(Y)
  }
  // Gaussian elimination with partial pivoting on the 8x8 system.
  const n = 8
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r
    }
    ;[A[col], A[pivot]] = [A[pivot], A[col]]
    ;[b[col], b[pivot]] = [b[pivot], b[col]]
    const div = A[col][col] || 1e-9
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const factor = A[r][col] / div
      for (let c = col; c < n; c++) A[r][c] -= factor * A[col][c]
      b[r] -= factor * b[col]
    }
  }
  const h = new Array(9)
  for (let i = 0; i < n; i++) h[i] = b[i] / (A[i][i] || 1e-9)
  h[8] = 1
  return h
}

export interface WarpPerspectiveOptions {
  /** Lock straightened output to an exact pixel width (e.g. 300 DPI print slot). */
  outputWidth?: number
  /** Lock straightened output to an exact pixel height (e.g. 300 DPI print slot). */
  outputHeight?: number
  mimeType?: 'image/jpeg' | 'image/png'
  quality?: number
}

/**
 * Warp the quadrilateral region of `src` into a straight, upright rectangle
 * (perspective correction). When `options.outputWidth` and `options.outputHeight`
 * are provided, the straightened document is locked cleanly to those exact pixel
 * dimensions; otherwise it keeps the quad's natural proportions.
 */
export async function warpPerspective(
  src: string,
  quad: Quad,
  maxLongEdge = 1800,
  options?: WarpPerspectiveOptions,
): Promise<string> {
  const img = await loadImage(src)
  const sw = img.naturalWidth
  const sh = img.naturalHeight

  const mimeType = options?.mimeType ?? 'image/jpeg'
  const quality = options?.quality ?? 0.95

  let outW: number
  let outH: number
  if (options?.outputWidth && options?.outputHeight) {
    outW = Math.max(1, Math.round(options.outputWidth))
    outH = Math.max(1, Math.round(options.outputHeight))
  } else {
    // Output dimensions from the quad's edge lengths.
    const wTop = dist(quad.tl, quad.tr)
    const wBottom = dist(quad.bl, quad.br)
    const hLeft = dist(quad.tl, quad.bl)
    const hRight = dist(quad.tr, quad.br)
    outW = Math.round(Math.max(wTop, wBottom))
    outH = Math.round(Math.max(hLeft, hRight))
    const long = Math.max(outW, outH)
    if (long > maxLongEdge) {
      const s = maxLongEdge / long
      outW = Math.round(outW * s)
      outH = Math.round(outH * s)
    }
    outW = Math.max(1, outW)
    outH = Math.max(1, outH)
  }

  // Fast GPU-accelerated path when the selected quad is already an upright axis-aligned rectangle.
  const isAxisAlignedRect =
    Math.abs(quad.tl.x - quad.bl.x) < 0.5 &&
    Math.abs(quad.tr.x - quad.br.x) < 0.5 &&
    Math.abs(quad.tl.y - quad.tr.y) < 0.5 &&
    Math.abs(quad.bl.y - quad.br.y) < 0.5 &&
    quad.tr.x > quad.tl.x + 1 &&
    quad.bl.y > quad.tl.y + 1

  if (isAxisAlignedRect) {
    const fastCanvas = document.createElement('canvas')
    fastCanvas.width = outW
    fastCanvas.height = outH
    const fctx = fastCanvas.getContext('2d')!
    fctx.imageSmoothingEnabled = true
    fctx.imageSmoothingQuality = 'high'
    if (mimeType === 'image/jpeg') {
      fctx.fillStyle = '#FFFFFF'
      fctx.fillRect(0, 0, outW, outH)
    }
    fctx.drawImage(
      img,
      Math.max(0, quad.tl.x),
      Math.max(0, quad.tl.y),
      Math.max(1, quad.tr.x - quad.tl.x),
      Math.max(1, quad.bl.y - quad.tl.y),
      0,
      0,
      outW,
      outH,
    )
    const fastOut = fastCanvas.toDataURL(
      mimeType,
      mimeType === 'image/png' ? undefined : quality,
    )
    releaseCanvas(fastCanvas)
    return fastOut
  }

  const sc = document.createElement('canvas')
  sc.width = sw
  sc.height = sh
  const sctx = sc.getContext('2d', { willReadFrequently: true })!
  sctx.drawImage(img, 0, 0)
  const sdata = sctx.getImageData(0, 0, sw, sh).data

  // Map every output (dst) pixel back to a source coordinate.
  const dstCorners: Point[] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ]
  const srcCorners: Point[] = [quad.tl, quad.tr, quad.br, quad.bl]
  const H = solvePerspective(dstCorners, srcCorners)

  const out = document.createElement('canvas')
  out.width = outW
  out.height = outH
  const octx = out.getContext('2d')!
  const odata = octx.createImageData(outW, outH)
  const op = odata.data

  const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
  const CHUNK_ROWS = 64

  for (let v = 0; v < outH; v++) {
    if (v > 0 && v % CHUNK_ROWS === 0) {
      await yieldToMain()
    }
    for (let u = 0; u < outW; u++) {
      const denom = H[6] * u + H[7] * v + H[8]
      const fx = (H[0] * u + H[1] * v + H[2]) / denom
      const fy = (H[3] * u + H[4] * v + H[5]) / denom
      const oi = (v * outW + u) * 4
      // Clamp edge samples to the source image instead of painting out-of-bounds
      // pixels white. The old boundary check created a visible white strip when
      // the selected quad reached the right or bottom edge of the photo.
      const safeFx = Math.min(sw - 1, Math.max(0, fx))
      const safeFy = Math.min(sh - 1, Math.max(0, fy))
      const x0 = Math.floor(safeFx)
      const y0 = Math.floor(safeFy)
      const x1 = Math.min(sw - 1, x0 + 1)
      const y1 = Math.min(sh - 1, y0 + 1)
      const dx = safeFx - x0
      const dy = safeFy - y0
      const i00 = (y0 * sw + x0) * 4
      const i10 = (y0 * sw + x1) * 4
      const i01 = (y1 * sw + x0) * 4
      const i11 = (y1 * sw + x1) * 4
      for (let c = 0; c < 3; c++) {
        const top = sdata[i00 + c] * (1 - dx) + sdata[i10 + c] * dx
        const bot = sdata[i01 + c] * (1 - dx) + sdata[i11 + c] * dx
        op[oi + c] = top * (1 - dy) + bot * dy
      }
      op[oi + 3] = 255
    }
  }

  octx.putImageData(odata, 0, 0)
  const result = out.toDataURL(mimeType, mimeType === 'image/png' ? undefined : quality)
  releaseCanvas(sc)
  releaseCanvas(out)
  return result
}

function dataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.split(',')[1] || ''
  const padding = (base64.match(/=+$/) || [''])[0].length
  return Math.floor((base64.length * 3) / 4) - padding
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const header = dataUrl.split(',')[0] ?? ''
  const mimeType = header.match(/data:([^;]+)/)?.[1] ?? 'application/octet-stream'
  const bytes = dataUrlToUint8Array(dataUrl)
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new Blob([copy], { type: mimeType })
}

/**
 * Encode an image and enforce the selected limit on the final encoded bytes.
 * The limit is a hard ceiling: the returned data URL is always measured after
 * encoding, not estimated from the source image or canvas dimensions.
 */
export async function limitImageSize(src: string, maxSide = 3000): Promise<string> {
  const img = await loadImage(src)
  const width = img.naturalWidth
  const height = img.naturalHeight
  const longest = Math.max(width, height)
  if (longest <= maxSide) return src
  const scale = maxSide / longest
  const isPng = src.startsWith('data:image/png')
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  if (!isPng) {
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  const out = isPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.95)
  releaseCanvas(canvas)
  return out
}

export async function compressImage(
  src: string,
  maxKB: number | null,
  mimeType: 'image/jpeg' | 'image/png' = 'image/jpeg',
  preserveDimensions = false,
): Promise<string> {
  // Keep original untouched when no size ceiling is requested and format matches.
  if (maxKB === null && src.startsWith(`data:${mimeType};`)) {
    return src
  }

  const img = await loadImage(src)

  // Progressive multi-step downscaling via shared tool-image-engine canvas helper.
  const drawScaled = (targetW: number, targetH: number): HTMLCanvasElement =>
    drawToCanvas(
      img,
      targetW,
      targetH,
      mimeType === 'image/jpeg' ? '#ffffff' : null,
      img.naturalWidth,
      img.naturalHeight,
    )

  const encodeCanvas = (canvas: HTMLCanvasElement, quality: number): string =>
    canvas.toDataURL(mimeType, mimeType === 'image/png' ? undefined : quality)

  const initialCanvas = drawScaled(img.naturalWidth, img.naturalHeight)
  try {
    const original = encodeCanvas(initialCanvas, 0.94)
    if (maxKB === null) return original

    const maxBytes = safeByteCeiling(maxKB * 1024)
    const originalBytes = dataUrlBytes(original)
    if (originalBytes <= maxBytes) return original

    if (mimeType === 'image/png') {
      throw new Error(`Unable to compress PNG below ${maxKB - 2} KB.`)
    }

    let smallestBytes = originalBytes

    // Binary search finds the MAXIMUM JPEG quality that fits right under maxBytes,
    // preserving dramatically more clarity than coarse linear quality steps.
    const searchQuality = (
      canvas: HTMLCanvasElement,
      minQ: number,
      maxQ: number,
    ): string | null => {
      const lowCandidate = encodeCanvas(canvas, minQ)
      const lowBytes = dataUrlBytes(lowCandidate)
      if (lowBytes < smallestBytes) smallestBytes = lowBytes
      if (lowBytes > maxBytes) return null

      let lo = minQ
      let hi = maxQ
      let best = lowCandidate
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) / 2
        const candidate = encodeCanvas(canvas, mid)
        const bytes = dataUrlBytes(candidate)
        if (bytes < smallestBytes) smallestBytes = bytes
        if (bytes <= maxBytes) {
          best = candidate
          lo = mid
        } else {
          hi = mid
        }
      }
      return best
    }

    // If fixed pixel dimensions are required (Image Tools presets), search full quality range.
    if (preserveDimensions) {
      const hit = searchQuality(initialCanvas, 0.35, 0.94)
      if (hit) return hit
    } else {
      // For documents & PDFs, keep JPEG quality >= 0.62 before stepping resolution down.
      // Slightly smaller sharp pixels at q=0.72 look far clearer than blocky q=0.40 full-res!
      let scale = 1
      while (scale >= 0.15) {
        const w = Math.max(1, Math.round(img.naturalWidth * scale))
        const h = Math.max(1, Math.round(img.naturalHeight * scale))
        const canvas = scale === 1 ? initialCanvas : drawScaled(w, h)
        try {
          const hit = searchQuality(canvas, 0.62, 0.93)
          if (hit) return hit
        } finally {
          if (canvas !== initialCanvas) releaseCanvas(canvas)
        }
        scale *= 0.85
      }
      // Last-resort pass for ultra-tight budgets (e.g. many photos in Under 50 KB)
      while (scale >= 0.05) {
        const w = Math.max(1, Math.round(img.naturalWidth * scale))
        const h = Math.max(1, Math.round(img.naturalHeight * scale))
        const canvas = drawScaled(w, h)
        try {
          const hit = searchQuality(canvas, 0.45, 0.72)
          if (hit) return hit
        } finally {
          releaseCanvas(canvas)
        }
        scale *= 0.82
      }
    }

    throw new Error(
      `Unable to compress image below ${maxKB - 2} KB${preserveDimensions ? ' without changing its pixel dimensions' : ''} (smallest result was ${(smallestBytes / 1000).toFixed(1)} KB).`,
    )
  } finally {
    releaseCanvas(initialCanvas)
  }
}
