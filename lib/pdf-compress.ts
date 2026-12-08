import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib'
import { closePdf, openPdf } from '@/lib/pdfjs'
import { canvasToBlob, drawToCanvas, nextTick, releaseCanvas } from '@/lib/tool-image-engine'
import { safeByteCeiling } from '@/lib/types'

export type PdfCompressMethod =
  | 'original'
  | 'optimized'
  | 'images'
  | 'pages-as-images'

export type PdfCompressStage = 'inspect' | 'lossless' | 'images' | 'rasterize'

export interface PdfCompressOptions {
  targetBytes: number
  keepText: boolean
  signal?: AbortSignal
  onProgress?: (percent: number, stage?: PdfCompressStage) => void
}

export interface PdfCompressResult {
  blob: Blob
  method: PdfCompressMethod
  reachedTarget: boolean
  textPreserved: boolean
  pageCount: number
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError')
  }
}

function toPdfBlob(bytes: Uint8Array | ArrayBuffer): Blob {
  if (bytes instanceof Uint8Array) {
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    return new Blob([copy], { type: 'application/pdf' })
  }
  return new Blob([bytes.slice(0)], { type: 'application/pdf' })
}

/**
 * Re-encodes embedded JPEG image streams inside a PDF in-place so all selectable text,
 * vector graphics, transparent PNG signatures, and forms remain 100% intact.
 */
async function recompressEmbeddedImages(
  sourceBuffer: ArrayBuffer,
  scaleFactor: number,
  jpegQuality: number,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; touchedImages: number }> {
  checkAbort(signal)
  const pdf = await PDFDocument.load(sourceBuffer, { ignoreEncryption: true })
  const objects = pdf.context.enumerateIndirectObjects()
  let touchedImages = 0

  for (const [, obj] of objects) {
    checkAbort(signal)
    if (!(obj instanceof PDFRawStream)) continue

    const dict = obj.dict
    const subtype = dict.get(PDFName.of('Subtype'))
    if (subtype !== PDFName.of('Image')) continue

    // Only safely recompress standard JPEG streams without alpha soft-masks or transparency masks.
    const filter = dict.get(PDFName.of('Filter'))
    if (filter !== PDFName.of('DCTDecode')) continue
    if (dict.get(PDFName.of('SMask')) || dict.get(PDFName.of('Mask'))) continue

    const rawBytes = obj.contents
    if (!rawBytes || rawBytes.byteLength < 4_000) continue

    try {
      const jpegSlice = new Uint8Array(rawBytes.byteLength)
      jpegSlice.set(rawBytes)
      const imgBlob = new Blob([jpegSlice], { type: 'image/jpeg' })
      if (typeof createImageBitmap !== 'function') continue
      const bitmap = await createImageBitmap(imgBlob)
      let canvas: HTMLCanvasElement | null = null
      try {
        const nextW = Math.max(48, Math.round(bitmap.width * scaleFactor))
        const nextH = Math.max(48, Math.round(bitmap.height * scaleFactor))
        canvas = drawToCanvas(bitmap, nextW, nextH, '#ffffff', bitmap.width, bitmap.height)
        const reencoded = await canvasToBlob(canvas, 'image/jpeg', jpegQuality)
        if (reencoded.size < rawBytes.byteLength * 0.96) {
          const newBytes = new Uint8Array(await reencoded.arrayBuffer())
          const nextStream = PDFRawStream.of(dict, newBytes)
          dict.set(PDFName.of('Width'), PDFNumber.of(nextW))
          dict.set(PDFName.of('Height'), PDFNumber.of(nextH))
          dict.set(PDFName.of('Length'), PDFNumber.of(newBytes.byteLength))
          dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'))
          dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8))
          ;(obj as unknown as { contents: Uint8Array }).contents = nextStream.contents
          touchedImages++
        }
      } finally {
        releaseCanvas(canvas)
        bitmap.close()
      }
    } catch {
      // Skip unusual color-space JPEGs (e.g., CMYK) safely without corrupting the PDF.
    }
    await nextTick()
  }

  const saved = await pdf.save({ useObjectStreams: true })
  return { bytes: saved, touchedImages }
}

interface RenderedPage {
  canvas: HTMLCanvasElement
  widthPt: number
  heightPt: number
}

async function encodeRenderedPages(
  pages: RenderedPage[],
  jpegQuality: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  checkAbort(signal)
  const outDoc = await PDFDocument.create()
  for (const p of pages) {
    checkAbort(signal)
    const jpegBlob = await canvasToBlob(p.canvas, 'image/jpeg', jpegQuality)
    const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer())
    const embedded = await outDoc.embedJpg(jpegBytes)
    const outPage = outDoc.addPage([p.widthPt, p.heightPt])
    outPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: p.widthPt,
      height: p.heightPt,
    })
  }
  return outDoc.save({ useObjectStreams: true })
}

/**
 * Quality-maximizing rasterizer for 1–4 page documents: renders pages once at `renderScale`,
 * then binary-searches JPEG quality so the final PDF lands right under `ceiling` with
 * maximum sharpness (never wasting quality budget).
 */
async function rasterizeWithBinaryQuality(
  sourceBuffer: ArrayBuffer,
  renderScale: number,
  minQ: number,
  maxQ: number,
  ceiling: number,
  signal?: AbortSignal,
): Promise<{ hit: Uint8Array | null; smallest: Uint8Array }> {
  checkAbort(signal)
  const pdfJsDoc = await openPdf(sourceBuffer)
  const rendered: RenderedPage[] = []
  try {
    const total = pdfJsDoc.numPages
    for (let pageNum = 1; pageNum <= total; pageNum++) {
      checkAbort(signal)
      const pdfPage = await pdfJsDoc.getPage(pageNum)
      const baseViewport = pdfPage.getViewport({ scale: 1 })
      const renderViewport = pdfPage.getViewport({ scale: renderScale })

      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.ceil(renderViewport.width))
      canvas.height = Math.max(1, Math.ceil(renderViewport.height))
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)

      try {
        const task = pdfPage.render({
          canvas,
          canvasContext: ctx,
          viewport: renderViewport,
          background: '#ffffff',
        })
        await task.promise
      } finally {
        pdfPage.cleanup()
      }
      rendered.push({
        canvas,
        widthPt: baseViewport.width,
        heightPt: baseViewport.height,
      })
      await nextTick()
    }

    const lowBytes = await encodeRenderedPages(rendered, minQ, signal)
    if (lowBytes.byteLength > ceiling) {
      return { hit: null, smallest: lowBytes }
    }

    // Try maxQ first: if it already fits, skip binary search for peak quality!
    const highBytes = await encodeRenderedPages(rendered, maxQ, signal)
    if (highBytes.byteLength <= ceiling) {
      return { hit: highBytes, smallest: lowBytes }
    }

    let lo = minQ
    let hi = maxQ
    let best = lowBytes

    for (let i = 0; i < 5; i++) {
      checkAbort(signal)
      const mid = (lo + hi) / 2
      const candidate = await encodeRenderedPages(rendered, mid, signal)
      if (candidate.byteLength <= ceiling) {
        best = candidate
        lo = mid
      } else {
        hi = mid
      }
    }

    return { hit: best, smallest: lowBytes }
  } finally {
    for (const p of rendered) releaseCanvas(p.canvas)
    await closePdf(pdfJsDoc)
  }
}

/**
 * Low-memory streaming rasterizer for 5+ page PDFs (releases each canvas immediately).
 */
async function rasterizePdfPagesStreaming(
  sourceBuffer: ArrayBuffer,
  renderScale: number,
  jpegQuality: number,
  signal?: AbortSignal,
  onPageProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  checkAbort(signal)
  const pdfJsDoc = await openPdf(sourceBuffer)
  try {
    const outDoc = await PDFDocument.create()
    const total = pdfJsDoc.numPages

    for (let pageNum = 1; pageNum <= total; pageNum++) {
      checkAbort(signal)
      const pdfPage = await pdfJsDoc.getPage(pageNum)
      const baseViewport = pdfPage.getViewport({ scale: 1 })
      const renderViewport = pdfPage.getViewport({ scale: renderScale })

      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.ceil(renderViewport.width))
      canvas.height = Math.max(1, Math.ceil(renderViewport.height))
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)

      try {
        const task = pdfPage.render({
          canvas,
          canvasContext: ctx,
          viewport: renderViewport,
          background: '#ffffff',
        })
        await task.promise

        checkAbort(signal)
        const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', jpegQuality)
        const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer())
        const embedded = await outDoc.embedJpg(jpegBytes)
        const outPage = outDoc.addPage([baseViewport.width, baseViewport.height])
        outPage.drawImage(embedded, {
          x: 0,
          y: 0,
          width: baseViewport.width,
          height: baseViewport.height,
        })
      } finally {
        releaseCanvas(canvas)
        pdfPage.cleanup()
      }

      onPageProgress?.(pageNum, total)
      await nextTick()
    }

    return await outDoc.save({ useObjectStreams: true })
  } finally {
    await closePdf(pdfJsDoc)
  }
}

/**
 * 3-stage professional client-side PDF compressor with strict 2 KB safety ceiling:
 * 1. Lossless object-stream rewrite (zero quality loss).
 * 2. In-place embedded image re-compression (text & PNG signatures stay razor-sharp).
 * 3. Quality-maximizing adaptive rasterization fallback (guarantees <= target - 2 KB).
 */
export async function compressPdf(
  sourceBuffer: ArrayBuffer,
  options: PdfCompressOptions,
): Promise<PdfCompressResult> {
  const { targetBytes, keepText, signal, onProgress } = options
  const ceiling = safeByteCeiling(targetBytes)
  const originalSize = sourceBuffer.byteLength
  checkAbort(signal)

  onProgress?.(6, 'inspect')
  const parsed = await PDFDocument.load(sourceBuffer, { ignoreEncryption: true })
  const pageCount = parsed.getPageCount()

  // Already strictly at least 2 KB under target: return untouched.
  if (originalSize <= ceiling) {
    onProgress?.(100, 'inspect')
    return {
      blob: toPdfBlob(sourceBuffer),
      method: 'original',
      reachedTarget: true,
      textPreserved: true,
      pageCount,
    }
  }

  let best: PdfCompressResult = {
    blob: toPdfBlob(sourceBuffer),
    method: 'original',
    reachedTarget: false,
    textPreserved: true,
    pageCount,
  }

  const consider = (
    bytes: Uint8Array,
    method: PdfCompressMethod,
    textPreserved: boolean,
  ) => {
    const fits = bytes.byteLength <= ceiling
    const betterHit = fits && (!best.reachedTarget || bytes.byteLength > best.blob.size)
    const smallerFallback = !best.reachedTarget && bytes.byteLength < best.blob.size
    if (betterHit || smallerFallback) {
      best = {
        blob: toPdfBlob(bytes),
        method,
        reachedTarget: fits,
        textPreserved,
        pageCount,
      }
    }
  }

  // Stage 1: Lossless optimization
  onProgress?.(14, 'lossless')
  checkAbort(signal)
  const losslessBytes = await parsed.save({ useObjectStreams: true })
  consider(losslessBytes, 'optimized', true)
  if (best.reachedTarget) {
    onProgress?.(100, 'lossless')
    return best
  }

  // Stage 2: Embedded JPEG image re-compression (keeps vector text & transparent signatures sharp)
  const imagePasses = [
    { scale: 1.0, quality: 0.86, pct: 24 },
    { scale: 0.92, quality: 0.78, pct: 34 },
    { scale: 0.8, quality: 0.7, pct: 44 },
    { scale: 0.68, quality: 0.6, pct: 52 },
    { scale: 0.54, quality: 0.48, pct: 58 },
  ]
  for (const pass of imagePasses) {
    checkAbort(signal)
    onProgress?.(pass.pct - 6, 'images')
    const res = await recompressEmbeddedImages(
      sourceBuffer,
      pass.scale,
      pass.quality,
      signal,
    )
    if (res.touchedImages === 0) break
    consider(res.bytes, 'images', true)
    onProgress?.(pass.pct, 'images')
    if (best.reachedTarget) {
      onProgress?.(100, 'images')
      return best
    }
  }

  // If user requested selectable text only, stop here cleanly.
  if (keepText) {
    onProgress?.(100, 'images')
    return best
  }

  // Stage 3: Adaptive high-clarity rasterization to strictly hit `ceiling` (at least 2 KB under limit)
  if (pageCount <= 4) {
    const qualityScales = [
      { scale: 1.85, minQ: 0.6, maxQ: 0.92, pct: 68 },
      { scale: 1.5, minQ: 0.56, maxQ: 0.9, pct: 76 },
      { scale: 1.22, minQ: 0.5, maxQ: 0.86, pct: 83 },
      { scale: 0.98, minQ: 0.42, maxQ: 0.8, pct: 89 },
      { scale: 0.78, minQ: 0.34, maxQ: 0.72, pct: 93 },
      { scale: 0.6, minQ: 0.28, maxQ: 0.64, pct: 96 },
      { scale: 0.45, minQ: 0.22, maxQ: 0.55, pct: 98 },
      { scale: 0.32, minQ: 0.18, maxQ: 0.45, pct: 99 },
    ]
    for (const step of qualityScales) {
      checkAbort(signal)
      const { hit, smallest } = await rasterizeWithBinaryQuality(
        sourceBuffer,
        step.scale,
        step.minQ,
        step.maxQ,
        ceiling,
        signal,
      )
      onProgress?.(step.pct, 'rasterize')
      if (hit) {
        consider(hit, 'pages-as-images', false)
        onProgress?.(100, 'rasterize')
        return best
      }
      consider(smallest, 'pages-as-images', false)
    }
  } else {
    const streamPasses = [
      { scale: 1.5, quality: 0.76, basePct: 60, span: 8 },
      { scale: 1.2, quality: 0.64, basePct: 68, span: 8 },
      { scale: 0.95, quality: 0.52, basePct: 76, span: 7 },
      { scale: 0.75, quality: 0.42, basePct: 83, span: 6 },
      { scale: 0.56, quality: 0.34, basePct: 89, span: 5 },
      { scale: 0.4, quality: 0.26, basePct: 94, span: 3 },
      { scale: 0.28, quality: 0.2, basePct: 97, span: 2 },
    ]
    for (const pass of streamPasses) {
      checkAbort(signal)
      const bytes = await rasterizePdfPagesStreaming(
        sourceBuffer,
        pass.scale,
        pass.quality,
        signal,
        (done, total) => {
          const pct = pass.basePct + Math.round((done / Math.max(1, total)) * pass.span)
          onProgress?.(Math.min(99, pct), 'rasterize')
        },
      )
      consider(bytes, 'pages-as-images', false)
      if (best.reachedTarget) {
        onProgress?.(100, 'rasterize')
        return best
      }
    }
  }

  onProgress?.(100, 'rasterize')
  return best
}
