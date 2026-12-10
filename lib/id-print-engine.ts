import { PDFDocument, rgb } from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { dataUrlToUint8Array, toPdfBlob } from '@/lib/file-utils'
import { rotateImage90, warpPerspective, type Quad } from '@/lib/image-utils'
import {
  getItemBoxMm,
  getPaperDimensionsMm,
  getTargetPixels300Dpi,
  type DocPresetId,
  type PaperOrientation,
  type PrintPaperId,
  type SheetItem,
} from '@/lib/id-print-layout'
import { renderPdfPageToCanvas } from '@/lib/pdfjs'
import { releaseCanvas } from '@/lib/tool-image-engine'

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
  const scale = Math.max(2.0, Math.min(4.5, maxLongSidePx / maxDim))
  const { canvas } = await renderPdfPageToCanvas(page, scale, '#FFFFFF')
  try {
    // Use lossless PNG for razor-sharp PDF text & QR codes
    const src = canvas.toDataURL('image/png')
    return { src, width: canvas.width, height: canvas.height }
  } finally {
    releaseCanvas(canvas)
  }
}

/**
 * Perspective-straighten a free 4-corner quad from the PDF/photo and lock the
 * resulting upright image to the exact 300 DPI pixel size of the selected preset.
 * Reuses the shared `warpPerspective` engine from `lib/image-utils.ts`.
 */
export async function cropLockedCard300Dpi(
  sourceDataUrl: string,
  quad: Quad,
  presetId: DocPresetId,
  dualSide: boolean,
  boxRotated = false,
): Promise<string> {
  const target = getTargetPixels300Dpi(presetId, dualSide, 300, boxRotated)
  return warpPerspective(sourceDataUrl, quad, 3600, {
    outputWidth: target.widthPx,
    outputHeight: target.heightPx,
    mimeType: 'image/png',
  })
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
    const key = rotated ? `R:${src}` : src
    const cached = embedCache.get(key)
    if (cached) return cached
    const finalSrc = rotated ? await rotateImage90(src, 'image/png') : src
    const isPng = finalSrc.startsWith('data:image/png')
    const bytes = dataUrlToUint8Array(finalSrc)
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
  return toPdfBlob(pdfBytes)
}
