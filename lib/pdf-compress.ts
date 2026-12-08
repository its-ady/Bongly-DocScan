import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib'
import { closePdf, openPdf } from '@/lib/pdfjs'
import { canvasToBlob, drawToCanvas, nextTick, releaseCanvas } from '@/lib/tool-image-engine'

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
 * vector graphics, forms, and hyperlinks remain 100% intact.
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
    if (!rawBytes || rawBytes.byteLength < 6_000) continue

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
        if (reencoded.size < rawBytes.byteLength * 0.94) {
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

/**
 * Renders every PDF page via pdf.js into a crisp compressed JPEG page inside a new PDF.
 * Releases each canvas immediately to stay safe on low-memory Android devices.
 */
async function rasterizePdfPages(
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
 * 3-stage professional client-side PDF compressor:
 * 1. Lossless object-stream rewrite (zero quality loss).
 * 2. In-place embedded image re-compression (text stays 100% selectable).
 * 3. Adaptive page rasterization fallback (only when `keepText` is false).
 */
export async function compressPdf(
  sourceBuffer: ArrayBuffer,
  options: PdfCompressOptions,
): Promise<PdfCompressResult> {
  const { targetBytes, keepText, signal, onProgress } = options
  const originalSize = sourceBuffer.byteLength
  checkAbort(signal)

  onProgress?.(6, 'inspect')
  const parsed = await PDFDocument.load(sourceBuffer, { ignoreEncryption: true })
  const pageCount = parsed.getPageCount()

  // Already below target: return untouched.
  if (originalSize <= targetBytes) {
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
    if (bytes.byteLength < best.blob.size) {
      best = {
        blob: toPdfBlob(bytes),
        method,
        reachedTarget: bytes.byteLength <= targetBytes,
        textPreserved,
        pageCount,
      }
    }
  }

  // Stage 1: Lossless optimization
  onProgress?.(16, 'lossless')
  checkAbort(signal)
  const losslessBytes = await parsed.save({ useObjectStreams: true })
  consider(losslessBytes, 'optimized', true)
  if (best.reachedTarget) {
    onProgress?.(100, 'lossless')
    return best
  }

  // Stage 2: Embedded image re-compression (text & vectors preserved!)
  const imagePasses = [
    { scale: 0.9, quality: 0.78, pct: 32 },
    { scale: 0.72, quality: 0.64, pct: 46 },
    { scale: 0.54, quality: 0.48, pct: 58 },
  ]
  for (const pass of imagePasses) {
    checkAbort(signal)
    onProgress?.(pass.pct - 8, 'images')
    const res = await recompressEmbeddedImages(
      sourceBuffer,
      pass.scale,
      pass.quality,
      signal,
    )
    if (res.touchedImages === 0) break // No embedded JPEG images to shrink further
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

  // Stage 3: Adaptive page rasterization to hit strict Indian portal KB targets
  const rasterPasses = [
    { scale: 1.55, quality: 0.74, basePct: 60, span: 12 }, // ~112 DPI crisp
    { scale: 1.25, quality: 0.6, basePct: 72, span: 11 }, // ~90 DPI balanced
    { scale: 0.98, quality: 0.48, basePct: 83, span: 9 }, // ~70 DPI compact
    { scale: 0.78, quality: 0.38, basePct: 92, span: 6 }, // ~56 DPI ultra-small
  ]

  for (const pass of rasterPasses) {
    checkAbort(signal)
    const bytes = await rasterizePdfPages(
      sourceBuffer,
      pass.scale,
      pass.quality,
      signal,
      (done, total) => {
        const pct = pass.basePct + Math.round((done / Math.max(1, total)) * pass.span)
        onProgress?.(Math.min(98, pct), 'rasterize')
      },
    )
    consider(bytes, 'pages-as-images', false)
    if (best.reachedTarget) {
      onProgress?.(100, 'rasterize')
      return best
    }
  }

  onProgress?.(100, 'rasterize')
  return best
}
