import { PDFDocument, rgb } from 'pdf-lib'
import { compressImage, cropImage, dataUrlToBlob, getImageDimensions } from '@/lib/image-utils'
import { compressPdf } from '@/lib/pdf-compress'
import {
  DOC_CONFIGS,
  getDocConfig,
  isDocComplete,
  maxKBForExportSize,
  exportByteLimit,
  type DocData,
  type DocId,
  type DocStore,
  type ExportSize,
  type OtherImage,
} from '@/lib/types'

type PdfImage = { src: string; w: number; h: number }

const MM_TO_PT = 72 / 25.4
const A4_W_MM = 210
const A4_H_MM = 297
const A4_W_PT = 595.28
const A4_H_PT = 841.89

// Layout constants (mm)
const TOP_MARGIN_MM = 35
const SIDE_MARGIN_MM = 12
const CARD_GAP_MM = 10

// Real-world card sizes (mm). Ration cards are sized larger for readability.
const STD_LONG = 85.6 // Aadhaar / PAN / new voter: 85.6 x 54 (ratio ~1.585)
const OLD_LONG = 90 // old voter: 90 x 70 (ratio ~1.286)
const RATION_LONG = 128 // digital / paper ration cards
const RATIO_THRESHOLD = 1.43

function maxKBFor(size: ExportSize): number | null {
  return maxKBForExportSize(size)
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return buffer
}

function isPortrait(img: PdfImage): boolean {
  return img.h >= img.w
}

function realSizeMM(img: PdfImage, docId: DocId): { w: number; h: number } {
  const longPx = Math.max(img.w, img.h)
  const shortPx = Math.max(1, Math.min(img.w, img.h))
  const ratio = longPx / shortPx
  const longMM =
    docId === 'ration'
      ? RATION_LONG
      : ratio >= RATIO_THRESHOLD
        ? STD_LONG
        : OLD_LONG
  const shortMM = longMM / ratio
  return isPortrait(img)
    ? { w: shortMM, h: longMM }
    : { w: longMM, h: shortMM }
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] ?? ''
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}

function toPdfBlob(bytes: Uint8Array): Blob {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return new Blob([buffer], { type: 'application/pdf' })
}

interface BoxMM {
  x: number
  y: number
  w: number
  h: number
}

function computeDocLayoutMM(images: PdfImage[], docId: DocId): BoxMM[] {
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
    isPortrait(a) && isPortrait(b) && sA.w + CARD_GAP_MM + sB.w <= maxContentW

  if (canPlaceSideBySide) {
    const totalW = sA.w + CARD_GAP_MM + sB.w
    const startX = (A4_W_MM - totalW) / 2
    return [
      { x: startX, y: TOP_MARGIN_MM, w: sA.w, h: sA.h },
      { x: startX + sA.w + CARD_GAP_MM, y: TOP_MARGIN_MM, w: sB.w, h: sB.h },
    ]
  }

  // Otherwise stack top-to-bottom (handles landscape, mixed orientation, and larger ration cards).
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

/**
 * Build a single document's PDF using pdf-lib (unified PDF engine).
 * Front and Back are placed together cleanly on ONE A4 page.
 */
export async function buildDocPdf(
  id: DocId,
  data: DocData,
  exportSize: ExportSize,
): Promise<Blob> {
  const config = getDocConfig(id)
  const maxKB = maxKBFor(exportSize)
  const numSides = config.sides.filter((side) => data[side]).length

  const build = async (perImageKB: number | null): Promise<Uint8Array> => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([A4_W_PT, A4_H_PT])
    const images: PdfImage[] = []

    for (const side of config.sides) {
      const raw = data[side]
      if (!raw) continue
      const processed = await compressImage(raw, perImageKB, 'image/jpeg')
      const { width: w, height: h } = await getImageDimensions(processed)
      images.push({ src: processed, w, h })
    }

    if (images.length > 0) {
      const boxes = computeDocLayoutMM(images, id)
      for (let i = 0; i < images.length; i++) {
        const embedded = await pdf.embedJpg(dataUrlToUint8Array(images[i].src))
        const box = boxes[i]
        page.drawImage(embedded, {
          x: box.x * MM_TO_PT,
          y: A4_H_PT - (box.y + box.h) * MM_TO_PT,
          width: box.w * MM_TO_PT,
          height: box.h * MM_TO_PT,
        })
      }
    }

    return pdf.save({ useObjectStreams: true })
  }

  if (maxKB === null || numSides === 0) {
    return toPdfBlob(await build(null))
  }

  const maxBytes = exportByteLimit(exportSize)!
  let perImageKB = Math.max(2, Math.floor(Math.max(2, maxKB - 14) / numSides))
  let bytes = await build(perImageKB)

  for (let attempt = 0; attempt < 8 && bytes.byteLength > maxBytes; attempt++) {
    const ratio = Math.sqrt(maxBytes / bytes.byteLength) * 0.96
    const nextBudget = Math.max(2, Math.floor(perImageKB * ratio))
    if (nextBudget >= perImageKB) break
    perImageKB = nextBudget
    bytes = await build(perImageKB)
  }

  if (bytes.byteLength > maxBytes) {
    const fallback = await compressPdf(toArrayBuffer(bytes), {
      targetBytes: maxKB * 1024,
      keepText: false,
    })
    if (fallback.blob.size <= maxBytes) return fallback.blob
    throw new Error(
      `Unable to create ${getDocConfig(id).name} PDF below ${Math.max(1, maxKB - 2)} KB.`,
    )
  }
  return toPdfBlob(bytes)
}

export async function buildOthersPdf(
  images: OtherImage[],
  exportSize: ExportSize,
): Promise<Blob> {
  const maxKB = maxKBFor(exportSize)

  const build = async (perImageKB: number | null): Promise<Uint8Array> => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([595, 842])

    for (const image of images) {
      const compressed = await compressImage(image.src, perImageKB, 'image/jpeg')
      const embedded = await pdf.embedJpg(dataUrlToUint8Array(compressed))
      page.drawImage(embedded, {
        x: image.x,
        y: 842 - image.y - image.h,
        width: image.w,
        height: image.h,
      })
    }

    return pdf.save({ useObjectStreams: true })
  }

  if (maxKB === null || images.length === 0) {
    return toPdfBlob(await build(null))
  }

  const maxBytes = exportByteLimit(exportSize)!
  let perImageKB = Math.max(5, Math.floor((maxKB - 12) / images.length))
  let bytes = await build(perImageKB)

  for (let attempt = 0; attempt < 6 && bytes.byteLength > maxBytes; attempt++) {
    const ratio = Math.sqrt(maxBytes / bytes.byteLength) * 0.96
    const nextBudget = Math.max(2, Math.floor(perImageKB * ratio))
    if (nextBudget >= perImageKB) break
    perImageKB = nextBudget
    bytes = await build(perImageKB)
  }

  if (bytes.byteLength > maxBytes) {
    const fallback = await compressPdf(toArrayBuffer(bytes), {
      targetBytes: maxKB * 1024,
      keepText: false,
    })
    if (fallback.blob.size <= maxBytes) return fallback.blob
    throw new Error(
      `Unable to create Others Docs PDF below ${Math.max(1, maxKB - 2)} KB.`,
    )
  }
  return toPdfBlob(bytes)
}

/**
 * Produces a short, portal-safe ASCII filename segment (A-Z, a-z, 0-9, _, -),
 * converting spaces to underscores and capping length so strict government
 * portals never reject uploads for spaces, special characters, or long names.
 */
export function safeFileName(name: string, fallback = 'Customer', maxLen = 20): string {
  const cleaned = (name || '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, maxLen)
    .replace(/[_-]+$/g, '')
  return cleaned || fallback
}

export function pdfFileName(customerName: string, id: DocId): string {
  const safeName = safeFileName(customerName)
  if (id === 'others') return `${safeName}_Others.pdf`
  const label = getDocConfig(id).name.split(' ')[0]
  return `${safeName}_${label}.pdf`
}

export function imageFileName(customerName: string, src: string): string {
  const safeName = safeFileName(customerName)
  const extension = src.startsWith('data:image/png') ? 'png' : 'jpg'
  return `${safeName}_PassportPhoto.${extension}`
}

export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  // Keep object URL alive for 5s so slower mobile browsers/WebViews complete the download.
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/**
 * Print a PDF Blob directly using a hidden same-origin iframe, falling back
 * to downloading the file if the browser/WebView blocks iframe printing.
 */
export function printPdfBlob(blob: Blob, fallbackFilename: string): Promise<'printed' | 'downloaded'> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const iframe = document.createElement('iframe')
    iframe.style.position = 'fixed'
    iframe.style.width = '0'
    iframe.style.height = '0'
    iframe.style.border = '0'
    iframe.style.opacity = '0'
    iframe.src = url

    let finished = false
    const cleanup = (delayMs: number) => {
      setTimeout(() => {
        iframe.remove()
        URL.revokeObjectURL(url)
      }, delayMs)
    }

    iframe.onload = () => {
      if (finished) return
      finished = true
      try {
        iframe.contentWindow?.focus()
        iframe.contentWindow?.print()
        cleanup(60_000)
        resolve('printed')
      } catch {
        triggerDownload(blob, fallbackFilename)
        cleanup(2_000)
        resolve('downloaded')
      }
    }

    iframe.onerror = () => {
      if (finished) return
      finished = true
      triggerDownload(blob, fallbackFilename)
      cleanup(1_000)
      resolve('downloaded')
    }

    document.body.appendChild(iframe)
  })
}

/**
 * Share a generated PDF or image file via the OS native share sheet
 * (WhatsApp, Bluetooth, Gmail, etc.). Falls back to direct download on
 * browsers that do not support file sharing.
 */
export async function shareFileBlob(
  blob: Blob,
  filename: string,
  title?: string,
): Promise<'shared' | 'cancelled' | 'downloaded'> {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' })
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean
    share?: (data: ShareData) => Promise<void>
  }

  if (typeof nav.share === 'function') {
    const shareData: ShareData = {
      files: [file],
      title: title ?? filename,
    }
    const canShareFiles =
      typeof nav.canShare === 'function' ? nav.canShare(shareData) : true
    if (canShareFiles) {
      try {
        await nav.share(shareData)
        return 'shared'
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') {
          return 'cancelled'
        }
      }
    }
  }

  triggerDownload(blob, filename)
  return 'downloaded'
}

export async function prepareImageToolExport(
  src: string,
  exportSize: ExportSize,
  preferredMime?: 'image/jpeg' | 'image/png',
): Promise<{ blob: Blob; outputSrc: string; usedJpegFallback: boolean }> {
  const maxKB = maxKBFor(exportSize)
  const mimeType =
    preferredMime ?? (src.startsWith('data:image/png') ? 'image/png' : 'image/jpeg')
  let usedJpegFallback = false
  let outputSrc: string

  try {
    outputSrc = await compressImage(src, maxKB, mimeType, true)
  } catch (error) {
    if (mimeType !== 'image/png') throw error
    outputSrc = await compressImage(src, maxKB, 'image/jpeg', true)
    usedJpegFallback = true
  }

  const blob = dataUrlToBlob(outputSrc)
  const limit = exportByteLimit(exportSize)
  if (limit !== null && blob.size > limit) {
    throw new Error(`Image export must be below ${Math.max(1, maxKB! - 2)} KB.`)
  }

  return { blob, outputSrc, usedJpegFallback }
}

export async function buildSingleDocFile(
  customerName: string,
  id: DocId,
  data: DocData,
  exportSize: ExportSize,
): Promise<{ blob: Blob; filename: string; notice?: string }> {
  if (id === 'image-tools') {
    const src = data.front ?? data.back
    if (!src) throw new Error('No image found to export.')
    const { blob, outputSrc, usedJpegFallback } = await prepareImageToolExport(
      src,
      exportSize,
    )
    return {
      blob,
      filename: imageFileName(customerName, outputSrc),
      notice: usedJpegFallback
        ? 'PNG exceeds the target size limit — saved as JPG instead.'
        : undefined,
    }
  }

  if (id === 'others') {
    const blob = await buildOthersPdf(data.images ?? [], exportSize)
    return { blob, filename: pdfFileName(customerName, 'others') }
  }

  const blob = await buildDocPdf(id, data, exportSize)
  return { blob, filename: pdfFileName(customerName, id) }
}

export async function downloadSingleDoc(
  customerName: string,
  id: DocId,
  data: DocData,
  exportSize: ExportSize,
): Promise<{ notice?: string; bytes: number; filename: string }> {
  const { blob, filename, notice } = await buildSingleDocFile(
    customerName,
    id,
    data,
    exportSize,
  )
  triggerDownload(blob, filename)
  return { notice, bytes: blob.size, filename }
}

interface ExportResult {
  count: number
  method: 'folder' | 'downloads'
  failures: string[]
  notices: string[]
}

/**
 * Export all completed documents. Tries the File System Access API to write
 * the files into a folder named after the customer; falls back to sequential
 * downloads when not supported.
 */
export async function exportAllDocs(
  customerName: string,
  docs: DocStore,
  exportSize: ExportSize,
): Promise<ExportResult> {
  const completed = DOC_CONFIGS.filter((c) => isDocComplete(c, docs[c.id]))

  const built: { name: string; blob: Blob }[] = []
  const failures: string[] = []
  const notices: string[] = []

  for (const config of completed) {
    try {
      if (config.id === 'image-tools') {
        const src = docs['image-tools'].front ?? docs['image-tools'].back
        if (!src) continue
        const { blob, outputSrc, usedJpegFallback } = await prepareImageToolExport(
          src,
          exportSize,
        )
        if (usedJpegFallback) {
          notices.push('PNG exceeds the target size limit — saved as JPG instead.')
        }
        built.push({ name: imageFileName(customerName, outputSrc), blob })
        continue
      }

      const blob =
        config.id === 'others'
          ? await buildOthersPdf(docs.others.images ?? [], exportSize)
          : await buildDocPdf(config.id, docs[config.id], exportSize)
      built.push({
        name: pdfFileName(customerName, config.id),
        blob,
      })
    } catch (error) {
      const name = config.name
      const message = error instanceof Error ? error.message : 'Unknown export error.'
      failures.push(`${name}: ${message}`)
    }
  }

  if (built.length === 0) {
    return { count: 0, method: 'downloads', failures, notices }
  }

  // Attempt folder export via File System Access API (desktop Chrome/Edge).
  const picker = (
    window as unknown as {
      showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>
    }
  ).showDirectoryPicker

  if (typeof picker === 'function') {
    try {
      const dirHandle = await picker.call(window)
      const safeFolder = safeFileName(customerName)
      let target: FileSystemDirectoryHandle = dirHandle
      try {
        target = await dirHandle.getDirectoryHandle(safeFolder, { create: true })
      } catch {
        target = dirHandle
      }
      for (const item of built) {
        const fileHandle = await target.getFileHandle(item.name, { create: true })
        const writable = await fileHandle.createWritable()
        await writable.write(item.blob)
        await writable.close()
      }
      return { count: built.length, method: 'folder', failures, notices }
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') {
        throw err
      }
    }
  }

  // Fallback: trigger sequential downloads.
  for (let i = 0; i < built.length; i++) {
    const item = built[i]
    await new Promise((r) => setTimeout(r, i === 0 ? 0 : 450))
    triggerDownload(item.blob, item.name)
  }
  return { count: built.length, method: 'downloads', failures, notices }
}

// ---------------------------------------------------------------------------
// Passport Photo Sheet (A4 & 4×6 inch) layout engine + print-ready PDF builder
// ---------------------------------------------------------------------------

export type PassportPaperSize = 'a4' | 'a5' | '4x6'

export interface PassportPhotoSpec {
  id: string
  label: string
  widthMM: number
  heightMM: number
  gapMM?: number
}

export const PASSPORT_PHOTO_SPECS: PassportPhotoSpec[] = [
  { id: '35x45', label: 'Indian Passport (35 × 45 mm · 8/4×6 · 30/A4)', widthMM: 35, heightMM: 45 },
  { id: '31x39', label: 'Compact Passport (31 × 39 mm · 20/A5 · 42/A4)', widthMM: 31, heightMM: 39, gapMM: 1.5 },
  { id: '25x35', label: 'Stamp Size (25 × 35 mm)', widthMM: 25, heightMM: 35 },
  { id: '35x35', label: 'Square (35 × 35 mm)', widthMM: 35, heightMM: 35 },
  { id: '20x25', label: 'Mini Stamp (20 × 25 mm)', widthMM: 20, heightMM: 25 },
  { id: '50x50', label: 'US / Visa (2 × 2 in)', widthMM: 50.8, heightMM: 50.8 },
  { id: '50x70', label: 'Large (50 × 70 mm)', widthMM: 50, heightMM: 70 },
]

export interface PassportSheetBox {
  xMM: number
  yMM: number
  wMM: number
  hMM: number
}

export interface PassportCutLine {
  x1MM: number
  y1MM: number
  x2MM: number
  y2MM: number
}

export interface PassportSheetLayout {
  paperWidthMM: number
  paperHeightMM: number
  orientation: 'portrait' | 'landscape'
  cols: number
  rows: number
  maxCopies: number
  activeCopies: number
  usedRows: number
  gapMM: number
  boxes: PassportSheetBox[]
  cutLines: PassportCutLine[]
}

/**
 * Computes exact physical mm coordinates for passport photos on either A4
 * (210 × 297 mm) or 4×6 photo paper (101.6 × 152.4 mm).
 * Automatically chooses the paper orientation (e.g. 4×6 Landscape = 4×2 = 8
 * Indian passport photos, A4 Portrait = 5×6 = 30 photos) that maximizes fit
 * with safe printer margins and clean scissor cutting gaps.
 */
export function computePassportSheetLayout(
  paper: PassportPaperSize,
  photoWidthMM: number,
  photoHeightMM: number,
  requestedCopies: number,
  customGapMM?: number,
): PassportSheetLayout {
  const gapMM = customGapMM ?? (paper === '4x6' ? 2.2 : paper === 'a5' ? 2.5 : 3.0)
  const baseMarginX =
    customGapMM !== undefined
      ? paper === '4x6'
        ? 2.5
        : 4.5
      : paper === '4x6'
        ? 2.5
        : paper === 'a5'
          ? 4.5
          : 7.0
  const baseMarginY =
    customGapMM !== undefined
      ? paper === '4x6'
        ? 3.2
        : 4.5
      : paper === '4x6'
        ? 3.2
        : paper === 'a5'
          ? 4.5
          : 6.0

  const candidates =
    paper === 'a4'
      ? [
          { w: 210, h: 297, orientation: 'portrait' as const },
          { w: 297, h: 210, orientation: 'landscape' as const },
        ]
      : paper === 'a5'
        ? [
            // A5 (148 × 210 mm): Portrait fits 4×5 = 20 of 31×39 mm (1.5 mm gap, 9.75 mm L/R, 4.5 mm T/B).
            { w: 148, h: 210, orientation: 'portrait' as const },
            { w: 210, h: 148, orientation: 'landscape' as const },
          ]
        : [
            // Prefer landscape on 4×6 when capacity ties or exceeds portrait (fits 4×2 = 8 for 35×45 mm).
            { w: 152.4, h: 101.6, orientation: 'landscape' as const },
            { w: 101.6, h: 152.4, orientation: 'portrait' as const },
          ]

  let best = {
    w: candidates[0].w,
    h: candidates[0].h,
    orientation: candidates[0].orientation,
    cols: 1,
    rows: 1,
    maxCopies: 1,
  }

  for (const c of candidates) {
    const usableW = c.w - baseMarginX * 2
    const usableH = c.h - baseMarginY * 2
    const cols = Math.max(1, Math.floor((usableW + gapMM) / (photoWidthMM + gapMM)))
    const rows = Math.max(1, Math.floor((usableH + gapMM) / (photoHeightMM + gapMM)))
    const maxCopies = cols * rows
    if (maxCopies > best.maxCopies) {
      best = { w: c.w, h: c.h, orientation: c.orientation, cols, rows, maxCopies }
    }
  }

  const activeCopies = Math.min(Math.max(1, Math.round(requestedCopies)), best.maxCopies)
  const usedRows = Math.ceil(activeCopies / best.cols)

  // Center horizontally; center vertically when all rows are filled, or keep
  // top-aligned on partial sheets so remaining photo paper stays reusable.
  const fullGridW = best.cols * photoWidthMM + (best.cols - 1) * gapMM
  const startX = Math.max(baseMarginX, (best.w - fullGridW) / 2)
  const fullGridH = best.rows * photoHeightMM + (best.rows - 1) * gapMM
  const startY =
    usedRows >= best.rows
      ? Math.max(baseMarginY, (best.h - fullGridH) / 2)
      : baseMarginY

  const boxes: PassportSheetBox[] = []
  for (let i = 0; i < activeCopies; i++) {
    const col = i % best.cols
    const row = Math.floor(i / best.cols)
    boxes.push({
      xMM: startX + col * (photoWidthMM + gapMM),
      yMM: startY + row * (photoHeightMM + gapMM),
      wMM: photoWidthMM,
      hMM: photoHeightMM,
    })
  }

  // Build dashed scissor cut lines strictly around and between the selected
  // photos only (never extending into empty unused regions of the paper).
  const halfGap = gapMM / 2
  const clampX = (v: number) => Math.max(0.5, Math.min(best.w - 0.5, v))
  const clampY = (v: number) => Math.max(0.5, Math.min(best.h - 0.5, v))
  const cellX = (c: number) => clampX(startX + c * (photoWidthMM + gapMM) - halfGap)
  const cellY = (r: number) => clampY(startY + r * (photoHeightMM + gapMM) - halfGap)

  const hIntervals = new Map<number, Array<[number, number]>>()
  const vIntervals = new Map<number, Array<[number, number]>>()
  const addSeg = (map: Map<number, Array<[number, number]>>, key: number, a: number, b: number) => {
    const arr = map.get(key)
    if (arr) arr.push([a, b])
    else map.set(key, [[a, b]])
  }

  for (let i = 0; i < activeCopies; i++) {
    const c = i % best.cols
    const r = Math.floor(i / best.cols)
    const x1 = cellX(c)
    const x2 = cellX(c + 1)
    const y1 = cellY(r)
    const y2 = cellY(r + 1)
    addSeg(hIntervals, r, x1, x2)
    addSeg(hIntervals, r + 1, x1, x2)
    addSeg(vIntervals, c, y1, y2)
    addSeg(vIntervals, c + 1, y1, y2)
  }

  const mergeSegments = (segs: Array<[number, number]>): Array<[number, number]> => {
    const sorted = [...segs].sort((a, b) => a[0] - b[0])
    const merged: Array<[number, number]> = []
    for (const [s, e] of sorted) {
      const last = merged[merged.length - 1]
      if (last && s <= last[1] + 0.05) {
        last[1] = Math.max(last[1], e)
      } else {
        merged.push([s, e])
      }
    }
    return merged
  }

  const cutLines: PassportCutLine[] = []
  for (const [rowKey, segs] of hIntervals.entries()) {
    const yMM = cellY(rowKey)
    for (const [x1MM, x2MM] of mergeSegments(segs)) {
      cutLines.push({ x1MM, y1MM: yMM, x2MM, y2MM: yMM })
    }
  }
  for (const [colKey, segs] of vIntervals.entries()) {
    const xMM = cellX(colKey)
    for (const [y1MM, y2MM] of mergeSegments(segs)) {
      cutLines.push({ x1MM: xMM, y1MM, x2MM: xMM, y2MM })
    }
  }

  return {
    paperWidthMM: best.w,
    paperHeightMM: best.h,
    orientation: best.orientation,
    cols: best.cols,
    rows: best.rows,
    maxCopies: best.maxCopies,
    activeCopies,
    usedRows,
    gapMM,
    boxes,
    cutLines,
  }
}

export function passportSheetFileName(
  customerName: string,
  paper: PassportPaperSize,
  copies: number,
): string {
  const safeName = safeFileName(customerName)
  const paperLabel = paper === 'a4' ? 'A4' : paper === 'a5' ? 'A5' : '4x6'
  return `${safeName}_Passport_${paperLabel}_${copies}pcs.pdf`
}

/**
 * Generates a crisp, print-ready PDF containing `copies` of the photo at exact
 * physical millimeter dimensions on A4 or 4×6 paper with a solid black stroke
 * around every photo. Embeds the photo once and reuses it across all copies so
 * the PDF stays small AND print-sharp!
 */
export async function buildPassportSheetPdf(
  src: string,
  paper: PassportPaperSize,
  photoWidthMM: number,
  photoHeightMM: number,
  copies: number,
  options?: {
    blackBorder?: boolean
    cutLines?: boolean
    exportSize?: ExportSize
    gapMM?: number
  },
): Promise<Blob> {
  const blackBorder = options?.blackBorder ?? true
  const showCutLines = options?.cutLines ?? true
  const layout = computePassportSheetLayout(
    paper,
    photoWidthMM,
    photoHeightMM,
    copies,
    options?.gapMM,
  )
  const maxKB = options?.exportSize ? maxKBFor(options.exportSize) : null

  // Center-crop source photo to the target print aspect ratio (matching preview object-cover)
  // so photos never stretch when switching between 35×45, 30×45, Square, or 2×2 in.
  let fittedSrc = src
  try {
    const { width: natW, height: natH } = await getImageDimensions(src)
    const targetRatio = photoWidthMM / Math.max(1, photoHeightMM)
    const srcRatio = natW / Math.max(1, natH)
    if (Math.abs(srcRatio - targetRatio) > 0.015) {
      let cropW = natW
      let cropH = natH
      let cropX = 0
      let cropY = 0
      if (srcRatio > targetRatio) {
        cropW = natH * targetRatio
        cropX = (natW - cropW) / 2
      } else {
        cropH = natW / targetRatio
        cropY = (natH - cropH) / 2
      }
      fittedSrc = await cropImage(src, { x: cropX, y: cropY, width: cropW, height: cropH })
    }
  } catch {
    fittedSrc = src
  }

  // Because PDF reuses ONE embedded XObject for all N copies, even 36 copies
  // add virtually zero extra bytes beyond the single compressed JPEG!
  const build = async (imgKB: number | null): Promise<Uint8Array> => {
    const pdf = await PDFDocument.create()
    const pageW = layout.paperWidthMM * MM_TO_PT
    const pageH = layout.paperHeightMM * MM_TO_PT
    const page = pdf.addPage([pageW, pageH])

    const processed = await compressImage(fittedSrc, imgKB, 'image/jpeg')
    const embedded = await pdf.embedJpg(dataUrlToUint8Array(processed))

    for (const box of layout.boxes) {
      const x = box.xMM * MM_TO_PT
      const w = box.wMM * MM_TO_PT
      const h = box.hMM * MM_TO_PT
      const y = pageH - (box.yMM + box.hMM) * MM_TO_PT

      page.drawImage(embedded, { x, y, width: w, height: h })

      if (blackBorder) {
        page.drawRectangle({
          x,
          y,
          width: w,
          height: h,
          borderColor: rgb(0, 0, 0),
          borderWidth: 0.9,
        })
      }
    }

    if (showCutLines) {
      for (const line of layout.cutLines) {
        page.drawLine({
          start: { x: line.x1MM * MM_TO_PT, y: pageH - line.y1MM * MM_TO_PT },
          end: { x: line.x2MM * MM_TO_PT, y: pageH - line.y2MM * MM_TO_PT },
          thickness: 0.55,
          color: rgb(0.42, 0.42, 0.42),
          dashArray: [3.2, 2.2],
        })
      }
    }

    return pdf.save({ useObjectStreams: true })
  }

  if (maxKB === null) {
    return toPdfBlob(await build(null))
  }

  const maxBytes = exportByteLimit(options!.exportSize!)!
  let imgKB = Math.max(4, maxKB - 10)
  let bytes = await build(imgKB)

  for (let attempt = 0; attempt < 6 && bytes.byteLength > maxBytes; attempt++) {
    const ratio = Math.sqrt(maxBytes / bytes.byteLength) * 0.96
    const nextBudget = Math.max(2, Math.floor(imgKB * ratio))
    if (nextBudget >= imgKB) break
    imgKB = nextBudget
    bytes = await build(imgKB)
  }

  if (bytes.byteLength > maxBytes) {
    const fallback = await compressPdf(toArrayBuffer(bytes), {
      targetBytes: maxKB * 1024,
      keepText: false,
    })
    if (fallback.blob.size <= maxBytes) return fallback.blob
    throw new Error(
      `Unable to create Passport Sheet PDF below ${Math.max(1, maxKB - 2)} KB.`,
    )
  }
  return toPdfBlob(bytes)
}
