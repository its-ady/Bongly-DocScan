// Memory-safe client-side image loading, progressive scaling & exact KB/MB + pixel compression engine.
import { safeByteCeiling } from '@/lib/types'

export interface LoadedImage {
  source: CanvasImageSource
  width: number
  height: number
  release: () => void
}

const IMAGE_FILE_EXTENSIONS = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_FILE_EXTENSIONS.test(file.name)
}

export function baseName(filename: string, fallback = 'document'): string {
  const cleaned = filename.replace(/\.[^/.]+$/, '').trim()
  return cleaned || fallback
}

export function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Prevents mobile browsers / Android WebViews from crashing on giant 50MP camera photos.
 */
export function maxSafeScale(width: number, height: number): number {
  const MAX_EDGE = 4096
  const MAX_PIXELS = 12_000_000 // 12MP safe limit for low-RAM phones
  const edgeScale = MAX_EDGE / Math.max(1, width, height)
  const areaScale = Math.sqrt(MAX_PIXELS / Math.max(1, width * height))
  return Math.min(1, edgeScale, areaScale)
}

export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return
  canvas.width = 0
  canvas.height = 0
}

/**
 * Loads a File into a CanvasImageSource, honoring EXIF orientation via createImageBitmap when available.
 */
export async function loadImageFile(file: File): Promise<LoadedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return {
        source: bitmap,
        width: Math.max(1, bitmap.width),
        height: Math.max(1, bitmap.height),
        release: () => {
          try {
            bitmap.close()
          } catch {
            // Ignore double close
          }
        },
      }
    } catch {
      // Fall through to HTMLImageElement fallback
    }
  }

  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Could not decode this image file.'))
      el.src = url
    })
    return {
      source: img,
      width: Math.max(1, img.naturalWidth),
      height: Math.max(1, img.naturalHeight),
      release: () => URL.revokeObjectURL(url),
    }
  } catch (err) {
    URL.revokeObjectURL(url)
    throw err
  }
}

/**
 * Draws an image onto a canvas with progressive multi-step downscaling for sharper text & portraits.
 */
export function drawToCanvas(
  source: CanvasImageSource,
  targetW: number,
  targetH: number,
  background: string | null = '#ffffff',
  sourceW?: number,
  sourceH?: number,
): HTMLCanvasElement {
  const safeW = Math.max(1, Math.round(targetW))
  const safeH = Math.max(1, Math.round(targetH))

  let curr: CanvasImageSource = source
  let currW = sourceW ?? safeW
  let currH = sourceH ?? safeH
  const tempCanvases: HTMLCanvasElement[] = []

  // Step down progressively by ~55% per pass when shrinking dramatically.
  while (currW * 0.55 > safeW && currH * 0.55 > safeH) {
    const nextW = Math.max(safeW, Math.round(currW * 0.55))
    const nextH = Math.max(safeH, Math.round(currH * 0.55))
    const step = document.createElement('canvas')
    step.width = nextW
    step.height = nextH
    const sctx = step.getContext('2d')!
    sctx.imageSmoothingEnabled = true
    sctx.imageSmoothingQuality = 'high'
    sctx.drawImage(curr, 0, 0, nextW, nextH)
    tempCanvases.push(step)
    curr = step
    currW = nextW
    currH = nextH
  }

  const out = document.createElement('canvas')
  out.width = safeW
  out.height = safeH
  const ctx = out.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  if (background) {
    ctx.fillStyle = background
    ctx.fillRect(0, 0, safeW, safeH)
  }
  ctx.drawImage(curr, 0, 0, safeW, safeH)

  for (const tmp of tempCanvases) releaseCanvas(tmp)
  return out
}

/**
 * Draws an image to exact pixel dimensions using either center-cover (for portraits)
 * or white-padded contain (for signatures so no edge strokes are ever clipped).
 */
function drawExactDimensions(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  fitMode: 'cover' | 'contain' = 'cover',
): HTMLCanvasElement {
  const outW = Math.max(16, Math.round(targetW))
  const outH = Math.max(16, Math.round(targetH))
  const srcRatio = Math.max(1, srcW) / Math.max(1, srcH)
  const dstRatio = outW / outH

  if (fitMode === 'contain') {
    let fitW = outW
    let fitH = Math.round(outW / srcRatio)
    if (fitH > outH) {
      fitH = outH
      fitW = Math.round(outH * srcRatio)
    }
    const scaled = drawToCanvas(source, Math.max(1, fitW), Math.max(1, fitH), '#ffffff', srcW, srcH)
    const out = document.createElement('canvas')
    out.width = outW
    out.height = outH
    const ctx = out.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, outW, outH)
    ctx.drawImage(scaled, Math.round((outW - fitW) / 2), Math.round((outH - fitH) / 2))
    releaseCanvas(scaled)
    return out
  }

  // Center-cover crop before progressive resize so exact pixel ratio never stretches faces.
  let cropW = srcW
  let cropH = srcH
  let cropX = 0
  let cropY = 0
  if (srcRatio > dstRatio) {
    cropW = srcH * dstRatio
    cropX = (srcW - cropW) / 2
  } else if (srcRatio < dstRatio) {
    cropH = srcW / dstRatio
    cropY = (srcH - cropH) / 2
  }

  const cropped = document.createElement('canvas')
  cropped.width = Math.max(1, Math.round(cropW))
  cropped.height = Math.max(1, Math.round(cropH))
  const cctx = cropped.getContext('2d')!
  cctx.fillStyle = '#ffffff'
  cctx.fillRect(0, 0, cropped.width, cropped.height)
  cctx.drawImage(source, cropX, cropY, cropW, cropH, 0, 0, cropped.width, cropped.height)

  const out = drawToCanvas(cropped, outW, outH, '#ffffff', cropped.width, cropped.height)
  releaseCanvas(cropped)
  return out
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: 'image/jpeg' | 'image/webp' | 'image/png' = 'image/jpeg',
  quality = 0.88,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob)
        else reject(new Error('Failed to encode image.'))
      },
      mimeType,
      mimeType === 'image/png' ? undefined : quality,
    )
  })
}

export interface ImageCompressOutput {
  blob: Blob
  width: number
  height: number
  reachedTarget: boolean
  mimeType: 'image/jpeg' | 'image/webp'
}

/**
 * Compresses a loaded image cleanly under `targetBytes`.
 * When `exactWidth` / `exactHeight` are provided, strictly preserves those exact pixel
 * dimensions (essential for Indian Govt portals like PAN, Passport & Exam forms).
 */
export async function compressImageToTarget(
  loaded: LoadedImage,
  targetBytes: number,
  options?: {
    mimeType?: 'image/jpeg' | 'image/webp'
    exactWidth?: number
    exactHeight?: number
    fitMode?: 'cover' | 'contain'
    onProgress?: (pct: number) => void
    signal?: AbortSignal
  },
): Promise<ImageCompressOutput> {
  const mimeType = options?.mimeType ?? 'image/jpeg'
  const onProgress = options?.onProgress
  const signal = options?.signal

  const checkAbort = () => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  }

  // Always guarantee at least 2 KB below target in both decimal KB & binary KiB.
  const budget = safeByteCeiling(targetBytes)
  const safeInitScale = maxSafeScale(loaded.width, loaded.height)

  let smallest: ImageCompressOutput | null = null

  const updateSmallest = (blob: Blob, width: number, height: number) => {
    if (!smallest || blob.size < smallest.blob.size) {
      smallest = {
        blob,
        width,
        height,
        reachedTarget: blob.size <= budget,
        mimeType,
      }
    }
  }

  const binarySearchQuality = async (
    canvas: HTMLCanvasElement,
    minQ: number,
    maxQ: number,
  ): Promise<Blob | null> => {
    checkAbort()
    const lowBlob = await canvasToBlob(canvas, mimeType, minQ)
    updateSmallest(lowBlob, canvas.width, canvas.height)
    if (lowBlob.size > budget) return null

    let lo = minQ
    let hi = maxQ
    let best = lowBlob

    for (let i = 0; i < 6; i++) {
      checkAbort()
      const mid = (lo + hi) / 2
      const candidate = await canvasToBlob(canvas, mimeType, mid)
      updateSmallest(candidate, canvas.width, canvas.height)
      if (candidate.size <= budget) {
        best = candidate
        lo = mid
      } else {
        hi = mid
      }
    }
    return best
  }

  // Exact pixel dimensions mode (e.g. PAN 213×213, Signature 400×200, or custom W×H)
  const reqW = options?.exactWidth && options.exactWidth > 0 ? Math.min(4096, Math.round(options.exactWidth)) : null
  const reqH = options?.exactHeight && options.exactHeight > 0 ? Math.min(4096, Math.round(options.exactHeight)) : null

  if (reqW || reqH) {
    checkAbort()
    const aspect = loaded.width / Math.max(1, loaded.height)
    const finalW = reqW ?? Math.max(16, Math.round((reqH as number) * aspect))
    const finalH = reqH ?? Math.max(16, Math.round((reqW as number) / aspect))
    const canvas = drawExactDimensions(
      loaded.source,
      loaded.width,
      loaded.height,
      finalW,
      finalH,
      options?.fitMode ?? 'cover',
    )
    try {
      onProgress?.(45)
      const hit = await binarySearchQuality(canvas, 0.12, 0.95)
      onProgress?.(100)
      if (hit) {
        return { blob: hit, width: finalW, height: finalH, reachedTarget: true, mimeType }
      }
      if (smallest) return smallest
      throw new Error('Could not encode image at the requested pixel dimensions.')
    } finally {
      releaseCanvas(canvas)
    }
  }

  // Pass 1: Keep JPEG/WebP quality crisp (>= 0.60) before gently stepping down resolution.
  const scales = [1, 0.88, 0.76, 0.64, 0.54, 0.44, 0.35, 0.27, 0.2, 0.14]
  for (let i = 0; i < scales.length; i++) {
    checkAbort()
    const s = scales[i] * safeInitScale
    const w = Math.max(48, Math.round(loaded.width * s))
    const h = Math.max(48, Math.round(loaded.height * s))
    const canvas = drawToCanvas(loaded.source, w, h, '#ffffff', loaded.width, loaded.height)
    try {
      const hit = await binarySearchQuality(canvas, 0.6, 0.94)
      onProgress?.(Math.min(78, 12 + Math.round(((i + 1) / scales.length) * 66)))
      if (hit) {
        onProgress?.(100)
        return { blob: hit, width: w, height: h, reachedTarget: true, mimeType }
      }
    } finally {
      releaseCanvas(canvas)
    }
    await nextTick()
  }

  // Pass 2: Ultra-tight portal budgets (e.g. 20 KB–30 KB on large photos).
  const tightScales = [0.35, 0.24, 0.16, 0.1, 0.06]
  for (let i = 0; i < tightScales.length; i++) {
    checkAbort()
    const s = tightScales[i] * safeInitScale
    const w = Math.max(32, Math.round(loaded.width * s))
    const h = Math.max(32, Math.round(loaded.height * s))
    const canvas = drawToCanvas(loaded.source, w, h, '#ffffff', loaded.width, loaded.height)
    try {
      const hit = await binarySearchQuality(canvas, 0.32, 0.65)
      onProgress?.(Math.min(96, 78 + Math.round(((i + 1) / tightScales.length) * 18)))
      if (hit) {
        onProgress?.(100)
        return { blob: hit, width: w, height: h, reachedTarget: true, mimeType }
      }
    } finally {
      releaseCanvas(canvas)
    }
    await nextTick()
  }

  onProgress?.(100)
  if (smallest) return smallest
  throw new Error('Compression failed.')
}
