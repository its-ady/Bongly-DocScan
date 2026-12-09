import { PDFDocument, rgb } from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { cropImage, type Quad } from '@/lib/image-utils'
import {
  getItemBoxMm,
  getPaperDimensionsMm,
  getTargetPixels300Dpi,
  type DocPresetId,
  type PaperOrientation,
  type PrintPaperId,
  type SheetItem,
} from '@/lib/id-print-layout'

const MM_TO_PT = 72 / 25.4

/**
 * Render a single page of an already-unlocked pdf.js PDFDocumentProxy at high
 * 300–400 DPI equivalent resolution (clamped safely for mobile WebView memory).
 */
export async function renderPdfPageUltraSharp(
  doc: PDFDocumentProxy,
  pageNumber: number,
  maxLongSidePx = 2800,
): Promise<{ src: string; width: number; height: number }> {
  const page = await doc.getPage(pageNumber)
  const baseViewport = page.getViewport({ scale: 1 })
  const maxDim = Math.max(baseViewport.width, baseViewport.height, 1)
  // Scale to ~350 DPI (scale 4.86x for 72pt PDF) while keeping memory safe on Android
  const idealScale = Math.min(4.5, maxLongSidePx / maxDim)
  const scale = Math.max(2.0, idealScale)
  const viewport = page.getViewport({ scale })

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('Could not initialize canvas context.')

  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  await page.render({
    canvasContext: ctx,
    viewport,
    canvas,
  }).promise

  // Use lossless PNG for razor-sharp PDF text & QR codes
  const src = canvas.toDataURL('image/png')
  const width = canvas.width
  const height = canvas.height
  canvas.width = 0
  canvas.height = 0
  return { src, width, height }
}

/**
 * Print-ready subtle unsharp + micro-contrast clarity boost (preserves true colors & QR readability).
 */
export async function applySharpPrintBoost(dataUrl: string): Promise<string> {
  const img = await loadHtmlImage(dataUrl)
  const w = img.naturalWidth
  const h = img.naturalHeight
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return dataUrl

  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, w, h)
  // Gentle print contrast & clarity boost without blowing out skin tones or QR pixels
  ctx.filter = 'contrast(1.09) saturate(1.06) brightness(1.01)'
  ctx.drawImage(img, 0, 0, w, h)
  ctx.filter = 'none'

  // Fast 3x3 gentle unsharp mask on pixel luminance for ultra-crisp small Aadhaar/PAN fonts
  try {
    const imgData = ctx.getImageData(0, 0, w, h)
    const src = imgData.data
    const out = new Uint8ClampedArray(src.length)
    const amount = 0.32

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
          out[idx] = src[idx]
          out[idx + 1] = src[idx + 1]
          out[idx + 2] = src[idx + 2]
          out[idx + 3] = 255
          continue
        }
        const up = idx - w * 4
        const dn = idx + w * 4
        const lt = idx - 4
        const rt = idx + 4
        for (let c = 0; c < 3; c++) {
          const blur = (src[up + c] + src[dn + c] + src[lt + c] + src[rt + c]) * 0.25
          const val = src[idx + c] + (src[idx + c] - blur) * amount
          out[idx + c] = val < 0 ? 0 : val > 255 ? 255 : val
        }
        out[idx + 3] = 255
      }
    }
    ctx.putImageData(new ImageData(out, w, h), 0, 0)
  } catch {
    // Fallback cleanly to filter-enhanced image
  }

  const result = canvas.toDataURL('image/png')
  canvas.width = 0
  canvas.height = 0
  return result
}

/**
 * Extract the selected crop rectangle from the rendered PDF/image at true 300 DPI
 * target resolution for the chosen locked document preset.
 * When `boxRotated` is true (crop box was rotated 90°), crops at swapped dimensions
 * and rotates the extracted card 90° clockwise back upright for its locked print slot.
 */
export async function cropLockedCard300Dpi(
  sourceDataUrl: string,
  quad: Quad,
  presetId: DocPresetId,
  dualSide: boolean,
  sharpBoost: boolean,
  boxRotated = false,
): Promise<string> {
  const minX = Math.max(0, Math.min(quad.tl.x, quad.tr.x, quad.br.x, quad.bl.x))
  const maxX = Math.max(quad.tl.x, quad.tr.x, quad.br.x, quad.bl.x)
  const minY = Math.max(0, Math.min(quad.tl.y, quad.tr.y, quad.br.y, quad.bl.y))
  const maxY = Math.max(quad.tl.y, quad.tr.y, quad.br.y, quad.bl.y)
  const rectW = Math.max(4, maxX - minX)
  const rectH = Math.max(4, maxY - minY)

  const target = getTargetPixels300Dpi(presetId, dualSide, 300)
  const cropW = boxRotated ? target.heightPx : target.widthPx
  const cropH = boxRotated ? target.widthPx : target.heightPx

  // Keep lossless PNG so zero JPEG artifacting degrades tiny ID text or QR codes
  let cropped = await cropImage(
    sourceDataUrl,
    { x: minX, y: minY, width: rectW, height: rectH },
    {
      width: cropW,
      height: cropH,
      mimeType: 'image/png',
    },
  )

  if (boxRotated) {
    cropped = await rotateDataUrl90Cw(cropped)
  }

  return sharpBoost ? applySharpPrintBoost(cropped) : cropped
}

export async function rotateDataUrl90Cw(dataUrl: string): Promise<string> {
  const img = await loadHtmlImage(dataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalHeight
  canvas.height = img.naturalWidth
  const ctx = canvas.getContext('2d')
  if (!ctx) return dataUrl
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate(Math.PI / 2)
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2)
  const out = canvas.toDataURL('image/png')
  canvas.width = 0
  canvas.height = 0
  return out
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not decode image.'))
    img.src = src
  })
}

function dataUrlToUint8Array(dataUrl: string): { bytes: Uint8Array; isPng: boolean } {
  const isPng = dataUrl.startsWith('data:image/png')
  const base64 = dataUrl.split(',')[1] ?? ''
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return { bytes, isPng }
}

export interface BuildSheetPdfOptions {
  paperId: PrintPaperId
  orientation: PaperOrientation
  items: SheetItem[]
  /** Solid crisp black border around every cropped card/document */
  blackBorder: boolean
  /** Print-shop corner cutting tick marks outside every card */
  cutMarks: boolean
}

/**
 * Build an exact 1:1 millimeter print-ready PDF at 300 DPI.
 * Items are NEVER scaled down — they are placed at their exact physical mm coordinates
 * so printing at 100% / Actual Size fits lamination pouches perfectly.
 */
export async function buildIdPrintSheetPdf({
  paperId,
  orientation,
  items,
  blackBorder,
  cutMarks,
}: BuildSheetPdfOptions): Promise<Blob> {
  if (items.length === 0) {
    throw new Error('Add at least one cropped card or document to the sheet first.')
  }

  const { widthMm, heightMm } = getPaperDimensionsMm(paperId, orientation)
  const pageWidthPt = widthMm * MM_TO_PT
  const pageHeightPt = heightMm * MM_TO_PT

  const pdfDoc = await PDFDocument.create()
  const page = pdfDoc.addPage([pageWidthPt, pageHeightPt])

  // Pure white sheet background
  page.drawRectangle({
    x: 0,
    y: 0,
    width: pageWidthPt,
    height: pageHeightPt,
    color: rgb(1, 1, 1),
  })

  const embedCache = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>()

  const getEmbeddedImage = async (src: string, rotated: boolean) => {
    const key = `${rotated ? 'R:' : ''}${src.slice(0, 64)}:${src.length}`
    const cached = embedCache.get(key)
    if (cached) return cached
    const finalSrc = rotated ? await rotateDataUrl90Cw(src) : src
    const { bytes, isPng } = dataUrlToUint8Array(finalSrc)
    const embedded = isPng ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes)
    embedCache.set(key, embedded)
    return embedded
  }

  const markColor = rgb(0.12, 0.12, 0.14)
  const borderColor = rgb(0, 0, 0)
  const markLenPt = 3.6 * MM_TO_PT
  const markOffsetPt = 1.2 * MM_TO_PT

  for (const item of items) {
    const box = getItemBoxMm(item)

    for (const card of box.cards) {
      const src = card.side === 'back' ? item.backSrc : item.frontSrc
      if (!src) continue

      const embedded = await getEmbeddedImage(src, item.rotated)
      const xPt = card.xMm * MM_TO_PT
      const wPt = card.widthMm * MM_TO_PT
      const hPt = card.heightMm * MM_TO_PT
      // Convert top-down mm Y to PDF bottom-up Y
      const yPt = pageHeightPt - (card.yMm + card.heightMm) * MM_TO_PT

      page.drawImage(embedded, {
        x: xPt,
        y: yPt,
        width: wPt,
        height: hPt,
      })

      // Optional crisp Black Border around the card
      if (blackBorder) {
        page.drawRectangle({
          x: xPt,
          y: yPt,
          width: wPt,
          height: hPt,
          borderColor,
          borderWidth: 0.75,
        })
      }

      // Optional professional corner Cut Marks outside each card corner
      if (cutMarks) {
        const stroke = { thickness: 0.5, color: markColor }
        // Bottom-left corner
        page.drawLine({
          start: { x: xPt - markOffsetPt - markLenPt, y: yPt },
          end: { x: xPt - markOffsetPt, y: yPt },
          ...stroke,
        })
        page.drawLine({
          start: { x: xPt, y: yPt - markOffsetPt - markLenPt },
          end: { x: xPt, y: yPt - markOffsetPt },
          ...stroke,
        })

        // Bottom-right corner
        page.drawLine({
          start: { x: xPt + wPt + markOffsetPt, y: yPt },
          end: { x: xPt + wPt + markOffsetPt + markLenPt, y: yPt },
          ...stroke,
        })
        page.drawLine({
          start: { x: xPt + wPt, y: yPt - markOffsetPt - markLenPt },
          end: { x: xPt + wPt, y: yPt - markOffsetPt },
          ...stroke,
        })

        // Top-left corner
        page.drawLine({
          start: { x: xPt - markOffsetPt - markLenPt, y: yPt + hPt },
          end: { x: xPt - markOffsetPt, y: yPt + hPt },
          ...stroke,
        })
        page.drawLine({
          start: { x: xPt, y: yPt + hPt + markOffsetPt },
          end: { x: xPt, y: yPt + hPt + markOffsetPt + markLenPt },
          ...stroke,
        })

        // Top-right corner
        page.drawLine({
          start: { x: xPt + wPt + markOffsetPt, y: yPt + hPt },
          end: { x: xPt + wPt + markOffsetPt + markLenPt, y: yPt + hPt },
          ...stroke,
        })
        page.drawLine({
          start: { x: xPt + wPt, y: yPt + hPt + markOffsetPt },
          end: { x: xPt + wPt, y: yPt + hPt + markOffsetPt + markLenPt },
          ...stroke,
        })
      }
    }
  }

  const pdfBytes = await pdfDoc.save()
  return new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' })
}
