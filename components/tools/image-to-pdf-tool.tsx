'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crop,
  Download,
  FilePlus2,
  FileSignature,
  Grid3X3,
  Layers,
  Loader2,
  Maximize2,
  Move,
  Plus,
  Printer,
  RotateCcw,
  RotateCw,
  Share2,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ToolErrorBanner, prefixedToolFilename } from '@/components/tools/tool-shared'
import { ToolCropModal } from '@/components/tools/tool-crop-modal'
import { formatBytes } from '@/lib/i18n'
import { compressPdf } from '@/lib/pdf-compress'
import { printPdfBlob, safeFileName, shareFileBlob, triggerDownload } from '@/lib/pdf-utils'
import { useSession } from '@/lib/session-store'
import { maxKBForExportSize, safeByteCeiling } from '@/lib/types'
import { clampNumber as clamp } from '@/lib/file-utils'
import {
  canvasToBlob,
  drawToCanvas,
  isImageFile,
  loadImageFile,
  maxSafeScale,
  nextTick,
  releaseCanvas,
} from '@/lib/tool-image-engine'
import { cn, createSafeId } from '@/lib/utils'

const A4_W = 595 // PDF points
const A4_H = 842
const MARGIN = 20
const MAX_CANVAS_W = 540
const MIN_SIZE = 36

type QualityKey = 'high' | 'medium' | 'small'

const QUALITY_PRESETS: Record<
  QualityKey,
  { label: string; hint: string; dpi: number; quality: number }
> = {
  high: {
    label: 'High',
    hint: 'Best print',
    dpi: 220,
    quality: 0.9,
  },
  medium: {
    label: 'Medium',
    hint: 'Balanced',
    dpi: 150,
    quality: 0.8,
  },
  small: {
    label: 'Small',
    hint: 'Fast upload',
    dpi: 105,
    quality: 0.66,
  },
}

const MAX_KB_OPTIONS: { label: string; bytes: number | null }[] = [
  { label: 'Auto', bytes: null },
  { label: '50 KB', bytes: 50 * 1024 },
  { label: '100 KB', bytes: 100 * 1024 },
  { label: '200 KB', bytes: 200 * 1024 },
  { label: '300 KB', bytes: 300 * 1024 },
  { label: '500 KB', bytes: 500 * 1024 },
  { label: '1 MB', bytes: 1024 * 1024 },
]

interface PlacedImage {
  id: string
  file: File
  url: string
  naturalW: number
  naturalH: number
  rotation: 0 | 90 | 180 | 270
  page: number
  x: number
  y: number
  w: number
  h: number
}

function fitInside(wIn: number, hIn: number, boxW: number, boxH: number) {
  const safeW = Math.max(1, wIn)
  const safeH = Math.max(1, hIn)
  const ratio = safeW / safeH
  let w = boxW
  let h = w / ratio
  if (h > boxH) {
    h = boxH
    w = h * ratio
  }
  return { w: Math.max(MIN_SIZE, w), h: Math.max(MIN_SIZE, h) }
}

/** Draws a loaded image rotated by 0/90/180/270 deg onto a fresh canvas. */
function drawRotatedCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  rotation: 0 | 90 | 180 | 270,
): HTMLCanvasElement {
  if (rotation === 0) {
    return drawToCanvas(source, targetW, targetH, '#ffffff', srcW, srcH)
  }
  const uprightW = rotation === 90 || rotation === 270 ? targetH : targetW
  const uprightH = rotation === 90 || rotation === 270 ? targetW : targetH
  const pre = drawToCanvas(source, uprightW, uprightH, '#ffffff', srcW, srcH)
  const out = document.createElement('canvas')
  out.width = Math.max(1, Math.round(targetW))
  out.height = Math.max(1, Math.round(targetH))
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.translate(out.width / 2, out.height / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.drawImage(pre, -pre.width / 2, -pre.height / 2)
  releaseCanvas(pre)
  return out
}

export function ImageToPdfTool({
  customerName,
  onSignPdf,
}: {
  customerName?: string
  onSignPdf?: (file: File) => void
}) {
  const { exportSize } = useSession()
  const [images, setImages] = useState<PlacedImage[]>([])
  const [pageCount, setPageCount] = useState(1)
  const [currentPage, setCurrentPage] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [quality, setQuality] = useState<QualityKey>('medium')
  const [maxBytes, setMaxBytes] = useState<number | null>(() => {
    const kb = maxKBForExportSize(exportSize)
    return kb ? kb * 1024 : null
  })
  const [customFilename, setCustomFilename] = useState('')
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [busyAction, setBusyAction] = useState<'download' | 'print' | 'share' | 'sign' | null>(null)
  const [statusText, setStatusText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [displayScale, setDisplayScale] = useState(0.58)
  const [cropTarget, setCropTarget] = useState<{
    id: string
    src: string
    filename: string
    tempUrl: boolean
  } | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const imagesRef = useRef<PlacedImage[]>([])
  const cropTargetRef = useRef<typeof cropTarget>(null)
  const displayScaleRef = useRef(displayScale)

  useEffect(() => {
    imagesRef.current = images
  }, [images])
  useEffect(() => {
    cropTargetRef.current = cropTarget
  }, [cropTarget])
  useEffect(() => {
    displayScaleRef.current = displayScale
  }, [displayScale])

  useEffect(() => {
    return () => {
      imagesRef.current.forEach((img) => URL.revokeObjectURL(img.url))
      if (cropTargetRef.current?.tempUrl) {
        URL.revokeObjectURL(cropTargetRef.current.src)
      }
    }
  }, [])

  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      const width = Math.min(el.clientWidth - 8, MAX_CANVAS_W)
      if (width > 80) setDisplayScale(width / A4_W)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const displayW = A4_W * displayScale
  const displayH = A4_H * displayScale
  const pageImages = images.filter((img) => img.page === currentPage)
  const usedPages = new Set(images.map((img) => img.page)).size
  const defaultFilename = prefixedToolFilename(customerName, 'Image', 'Doc', 'pdf').replace(
    /\.pdf$/i,
    '',
  )

  /* ------------------------------------------------------------------ add photos */

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return
      setError(null)
      const failed: string[] = []
      const added: PlacedImage[] = []
      let onThisPage = imagesRef.current.filter((img) => img.page === currentPage).length

      for (const file of Array.from(files)) {
        if (!isImageFile(file)) {
          failed.push(file.name)
          continue
        }
        try {
          const loaded = await loadImageFile(file)
          const naturalW = Math.max(1, loaded.width)
          const naturalH = Math.max(1, loaded.height)
          loaded.release()

          const { w: fitW, h: fitH } = fitInside(
            naturalW,
            naturalH,
            A4_W * 0.8,
            A4_H * 0.42,
          )
          const offset = (onThisPage % 6) * 26
          onThisPage++
          added.push({
            id: createSafeId('pimg'),
            file,
            url: URL.createObjectURL(file),
            naturalW,
            naturalH,
            rotation: 0,
            page: currentPage,
            x: clamp((A4_W - fitW) / 2, 0, A4_W - fitW),
            y: clamp(36 + offset, 0, A4_H - fitH),
            w: fitW,
            h: fitH,
          })
        } catch {
          failed.push(file.name)
        }
      }

      if (added.length > 0) {
        setImages((prev) => [...prev, ...added])
        setSelectedId(added[added.length - 1].id)
      }
      if (failed.length > 0) {
        setError(`Could not add: ${failed.join(', ')}. Use JPG, PNG or WebP.`)
      }
    },
    [currentPage],
  )

  /* ------------------------------------------------------------------ layout actions */

  const autoGrid = useCallback(() => {
    setImages((prev) => {
      const onPage = prev.filter((img) => img.page === currentPage)
      if (onPage.length === 0) return prev
      const gap = 12
      const usableW = A4_W - MARGIN * 2
      const usableH = A4_H - MARGIN * 2
      const cols = onPage.length === 1 ? 1 : onPage.length <= 4 ? 2 : 3
      const rows = Math.ceil(onPage.length / cols)
      const cellW = (usableW - gap * (cols - 1)) / cols
      const cellH = (usableH - gap * (rows - 1)) / rows

      let idx = 0
      return prev.map((img) => {
        if (img.page !== currentPage) return img
        const col = idx % cols
        const row = Math.floor(idx / cols)
        idx++
        const effW = img.rotation === 90 || img.rotation === 270 ? img.naturalH : img.naturalW
        const effH = img.rotation === 90 || img.rotation === 270 ? img.naturalW : img.naturalH
        const { w, h } = fitInside(effW, effH, cellW, cellH)
        const x = MARGIN + col * (cellW + gap) + (cellW - w) / 2
        const y = MARGIN + row * (cellH + gap) + (cellH - h) / 2
        return { ...img, x: clamp(x, 0, A4_W - w), y: clamp(y, 0, A4_H - h), w, h }
      })
    })
  }, [currentPage])

  const onePerPage = useCallback(() => {
    setImages((prev) => {
      const next = prev.map((img, idx) => {
        const effW = img.rotation === 90 || img.rotation === 270 ? img.naturalH : img.naturalW
        const effH = img.rotation === 90 || img.rotation === 270 ? img.naturalW : img.naturalH
        const { w, h } = fitInside(effW, effH, A4_W - MARGIN * 2, A4_H - MARGIN * 2)
        return { ...img, page: idx, x: (A4_W - w) / 2, y: (A4_H - h) / 2, w, h }
      })
      setPageCount(Math.max(1, next.length))
      return next
    })
    setCurrentPage(0)
  }, [])

  const moveCurrentPage = useCallback(
    (delta: -1 | 1) => {
      const target = currentPage + delta
      if (target < 0 || target >= pageCount) return
      setImages((prev) =>
        prev.map((img) => {
          if (img.page === currentPage) return { ...img, page: target }
          if (img.page === target) return { ...img, page: currentPage }
          return img
        }),
      )
      setCurrentPage(target)
      setSelectedId(null)
      toast.message(`Moved to Page ${target + 1}`)
    },
    [currentPage, pageCount],
  )

  const rotateSelected = useCallback(() => {
    if (!selectedId) return
    setImages((prev) =>
      prev.map((img) => {
        if (img.id !== selectedId) return img
        const nextRot = ((img.rotation + 90) % 360) as 0 | 90 | 180 | 270
        const cx = img.x + img.w / 2
        const cy = img.y + img.h / 2
        const maxW = A4_W - MARGIN
        const maxH = A4_H - MARGIN
        const { w, h } = fitInside(img.h, img.w, Math.min(img.h, maxW), Math.min(img.w, maxH))
        return {
          ...img,
          rotation: nextRot,
          w,
          h,
          x: clamp(cx - w / 2, 0, A4_W - w),
          y: clamp(cy - h / 2, 0, A4_H - h),
        }
      }),
    )
  }, [selectedId])

  const deleteSelected = useCallback(() => {
    if (!selectedId) return
    const removed = imagesRef.current.find((img) => img.id === selectedId)
    if (removed) URL.revokeObjectURL(removed.url)
    setImages((prev) => prev.filter((img) => img.id !== selectedId))
    setSelectedId(null)
  }, [selectedId])

  const openCropForSelected = useCallback(async () => {
    if (!selectedId) return
    const target = imagesRef.current.find((img) => img.id === selectedId)
    if (!target) return

    if (target.rotation !== 0) {
      const loaded = await loadImageFile(target.file)
      let canvas: HTMLCanvasElement | null = null
      try {
        const effW = target.rotation === 90 || target.rotation === 270 ? loaded.height : loaded.width
        const effH = target.rotation === 90 || target.rotation === 270 ? loaded.width : loaded.height
        const scale = maxSafeScale(effW, effH)
        canvas = drawRotatedCanvas(
          loaded.source,
          loaded.width,
          loaded.height,
          Math.max(32, Math.round(effW * scale)),
          Math.max(32, Math.round(effH * scale)),
          target.rotation,
        )
        const blob = await canvasToBlob(canvas, 'image/jpeg', 0.95)
        setCropTarget({
          id: target.id,
          src: URL.createObjectURL(blob),
          filename: target.file.name,
          tempUrl: true,
        })
      } finally {
        releaseCanvas(canvas)
        loaded.release()
      }
      return
    }

    setCropTarget({
      id: target.id,
      src: target.url,
      filename: target.file.name,
      tempUrl: false,
    })
  }, [selectedId])

  const closeCropModal = useCallback(() => {
    setCropTarget((curr) => {
      if (curr?.tempUrl) URL.revokeObjectURL(curr.src)
      return null
    })
  }, [])

  const addPage = () => {
    setPageCount((n) => {
      setCurrentPage(n)
      return n + 1
    })
    setSelectedId(null)
  }

  const deletePage = () => {
    if (pageCount <= 1) {
      clearAll()
      return
    }
    imagesRef.current
      .filter((img) => img.page === currentPage)
      .forEach((img) => URL.revokeObjectURL(img.url))
    setImages((prev) =>
      prev
        .filter((img) => img.page !== currentPage)
        .map((img) => (img.page > currentPage ? { ...img, page: img.page - 1 } : img)),
    )
    setPageCount((n) => {
      const nextTotal = Math.max(1, n - 1)
      setCurrentPage((p) => Math.max(0, Math.min(p, nextTotal - 1)))
      return nextTotal
    })
    setSelectedId(null)
  }

  const clearAll = () => {
    imagesRef.current.forEach((img) => URL.revokeObjectURL(img.url))
    setImages([])
    setPageCount(1)
    setCurrentPage(0)
    setSelectedId(null)
    setError(null)
  }

  /* ------------------------------------------------------------------ pointer drag / resize */

  const dragRef = useRef<{
    mode: 'move' | 'resize'
    imgId: string
    pointerId: number
    startX: number
    startY: number
    origX: number
    origY: number
    origW: number
    origH: number
    ratio: number
  } | null>(null)

  const onPointerDownImage = useCallback(
    (e: React.PointerEvent<HTMLElement>, imgId: string, mode: 'move' | 'resize') => {
      e.preventDefault()
      e.stopPropagation()
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Ignore
      }
      setSelectedId(imgId)
      const img = imagesRef.current.find((i) => i.id === imgId)
      if (!img) return
      const ratio = img.h > 0 ? img.w / img.h : 1
      dragRef.current = {
        mode,
        imgId,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origX: img.x,
        origY: img.y,
        origW: img.w,
        origH: img.h,
        ratio: Number.isFinite(ratio) && ratio > 0 ? ratio : 1,
      }
    },
    [],
  )

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d || e.pointerId !== d.pointerId) return
    e.preventDefault()
    const scale = displayScaleRef.current || 1
    const dx = (e.clientX - d.startX) / scale
    const dy = (e.clientY - d.startY) / scale

    setImages((prev) =>
      prev.map((img) => {
        if (img.id !== d.imgId) return img
        if (d.mode === 'move') {
          return {
            ...img,
            x: clamp(d.origX + dx, 0, A4_W - img.w),
            y: clamp(d.origY + dy, 0, A4_H - img.h),
          }
        }
        const maxW = Math.min(A4_W - img.x, (A4_H - img.y) * d.ratio)
        const deltaFromY = dy * d.ratio
        const delta = Math.abs(dx) >= Math.abs(deltaFromY) ? dx : deltaFromY
        const newW = clamp(d.origW + delta, Math.min(MIN_SIZE, maxW), maxW)
        return { ...img, w: newW, h: newW / d.ratio }
      }),
    )
  }, [])

  const handlePointerUp = useCallback(() => {
    dragRef.current = null
  }, [])

  /* ------------------------------------------------------------------ build & export */

  const buildPdf = async (): Promise<{ blob: Blob; filename: string }> => {
    const { PDFDocument } = await import('pdf-lib')
    const doc = await PDFDocument.create()
    const preset = QUALITY_PRESETS[quality]
    const pageIndexes = [...new Set(images.map((img) => img.page))].sort((a, b) => a - b)
    let done = 0

    for (const pageIndex of pageIndexes) {
      const page = doc.addPage([A4_W, A4_H])
      for (const img of images.filter((i) => i.page === pageIndex)) {
        setStatusText(`Image ${++done} of ${images.length}...`)
        await nextTick()

        const loaded = await loadImageFile(img.file)
        let canvas: HTMLCanvasElement | null = null
        try {
          const effNatW =
            img.rotation === 90 || img.rotation === 270 ? loaded.height : loaded.width
          const effNatH =
            img.rotation === 90 || img.rotation === 270 ? loaded.width : loaded.height
          const wantedW = Math.ceil((img.w / 72) * preset.dpi)
          const scale = Math.min(1, wantedW / Math.max(1, effNatW), maxSafeScale(effNatW, effNatH))
          const outW = Math.max(32, Math.round(effNatW * scale))
          const outH = Math.max(32, Math.round(effNatH * scale))
          canvas = drawRotatedCanvas(
            loaded.source,
            loaded.width,
            loaded.height,
            outW,
            outH,
            img.rotation,
          )
          const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', preset.quality)
          const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer())
          const embedded = await doc.embedJpg(jpegBytes)
          page.drawImage(embedded, {
            x: img.x,
            y: A4_H - img.y - img.h,
            width: img.w,
            height: img.h,
          })
        } finally {
          releaseCanvas(canvas)
          loaded.release()
        }
      }
    }

    const rawBytes = await doc.save({ useObjectStreams: true })
    const copy = new Uint8Array(rawBytes.byteLength)
    copy.set(rawBytes)
    let finalBlob = new Blob([copy], { type: 'application/pdf' })

    if (maxBytes && finalBlob.size > safeByteCeiling(maxBytes)) {
      setStatusText('Optimizing size...')
      const compressed = await compressPdf(await finalBlob.arrayBuffer(), {
        targetBytes: maxBytes,
        keepText: false,
      })
      finalBlob = compressed.blob
    }

    const sanitizedCustom = safeFileName(customFilename.replace(/\.pdf$/i, ''), '', 28)
    const filename = sanitizedCustom
      ? `${sanitizedCustom}.pdf`
      : prefixedToolFilename(customerName, 'Image', 'Doc', 'pdf')
    return { blob: finalBlob, filename }
  }

  const runExport = async (action: 'download' | 'print' | 'share' | 'sign') => {
    if (images.length === 0) return
    setBusyAction(action)
    setError(null)
    try {
      const { blob, filename } = await buildPdf()
      if (action === 'sign' && onSignPdf) {
        const pdfFile = new File([blob], filename, { type: 'application/pdf' })
        onSignPdf(pdfFile)
        return
      }
      if (action === 'download') {
        triggerDownload(blob, filename)
        toast.success(`PDF saved (${formatBytes(blob.size)})`)
      } else if (action === 'print') {
        const res = await printPdfBlob(blob, filename)
        if (res === 'downloaded') {
          toast.message('Saved PDF for printing')
        }
      } else {
        const res = await shareFileBlob(blob, filename, filename)
        if (res === 'downloaded') {
          toast.success('Saved to device')
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create PDF.')
    } finally {
      setBusyAction(null)
      setStatusText('')
    }
  }

  const busy = busyAction !== null

  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-start gap-5 lg:grid-cols-12">
      {/* Left/Main: A4 Multi-Page Composer */}
      <div className="flex flex-col gap-3.5 lg:col-span-8">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            void handleFiles(e.target.files)
            e.target.value = ''
          }}
        />

        {/* Compact Action Toolbar */}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#e0e4f8] bg-white p-2.5 shadow-[0_4px_20px_rgba(9,29,189,0.05)]">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            className="border-[#091DBD]/35 text-[#091DBD]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Images
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={autoGrid}
            disabled={pageImages.length === 0}
          >
            <Grid3X3 className="h-3.5 w-3.5" />
            Auto Grid
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onePerPage}
            disabled={images.length < 2}
          >
            <Layers className="h-3.5 w-3.5" />
            1 / Page
          </Button>
          {selectedId && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void openCropForSelected()}
                className="border-[#029E76]/45 text-[#016b50] hover:bg-[#029E76] hover:text-white"
              >
                <Crop className="h-3.5 w-3.5" />
                Crop
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={rotateSelected}>
                <RotateCw className="h-3.5 w-3.5" />
                Rotate
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={deleteSelected}
                className="border-red-600/40 text-red-600 hover:bg-red-600 hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </Button>
            </>
          )}
          {images.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={clearAll}
              className="ml-auto text-[#5a5a6a]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear
            </Button>
          )}
        </div>

        {/* Page Bar with Page Reorder */}
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#e0e4f8] bg-white px-3 py-2">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={currentPage === 0}
            onClick={() => {
              setCurrentPage((p) => Math.max(0, p - 1))
              setSelectedId(null)
            }}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>

          <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            <span className="text-xs font-bold tabular-nums text-[#141413] sm:text-sm">
              Page {currentPage + 1} of {pageCount}
            </span>
            {pageCount > 1 && (
              <div className="flex items-center gap-1 rounded-full bg-[#f4f5fb] px-1 py-0.5">
                <button
                  type="button"
                  disabled={currentPage === 0}
                  onClick={() => moveCurrentPage(-1)}
                  title="Move page left"
                  aria-label="Move page left"
                  className="flex h-6 w-6 items-center justify-center rounded-full text-[#141413] transition-colors hover:bg-white hover:text-[#091DBD] disabled:opacity-35"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={currentPage >= pageCount - 1}
                  onClick={() => moveCurrentPage(1)}
                  title="Move page right"
                  aria-label="Move page right"
                  className="flex h-6 w-6 items-center justify-center rounded-full text-[#141413] transition-colors hover:bg-white hover:text-[#091DBD] disabled:opacity-35"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <Button type="button" size="xs" variant="outline" onClick={addPage}>
              <FilePlus2 className="h-3 w-3" />
              Add Page
            </Button>
            {pageCount > 1 && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={deletePage}
                className="text-red-600 hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 className="h-3 w-3" />
                Del Page
              </Button>
            )}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={currentPage >= pageCount - 1}
            onClick={() => {
              setCurrentPage((p) => Math.min(pageCount - 1, p + 1))
              setSelectedId(null)
            }}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        {/* A4 Live Canvas */}
        <div
          ref={wrapperRef}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="flex justify-center rounded-2xl border border-[#e0e4f8] bg-[#eef0fb]/70 p-3 sm:p-5"
        >
          <div
            className="relative shrink-0 overflow-visible rounded-sm border border-[#d4daf5] bg-white shadow-[0_8px_28px_rgba(9,29,189,0.12)]"
            style={{
              width: displayW,
              height: displayH,
              touchAction: 'none',
              userSelect: 'none',
              WebkitUserSelect: 'none',
            }}
            onPointerDown={() => setSelectedId(null)}
          >
            <svg
              className="pointer-events-none absolute inset-0"
              width={displayW}
              height={displayH}
            >
              <rect
                x={MARGIN * displayScale}
                y={MARGIN * displayScale}
                width={(A4_W - MARGIN * 2) * displayScale}
                height={(A4_H - MARGIN * 2) * displayScale}
                fill="none"
                stroke="#d4daf5"
                strokeWidth="0.75"
                strokeDasharray="4 4"
              />
            </svg>

            {pageImages.length === 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  fileInputRef.current?.click()
                }}
                className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 p-4 text-center"
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#091DBD]/10 text-[#091DBD]">
                  <Plus className="h-7 w-7" />
                </div>
                <p className="text-sm font-bold text-[#141413]">Tap to add images</p>
                <p className="text-xs text-[#5a5a6a]">Select one or multiple images</p>
              </button>
            )}

            {pageImages.map((img) => {
              const isSelected = selectedId === img.id
              const rotatedQuarter = img.rotation === 90 || img.rotation === 270
              return (
                <div
                  key={img.id}
                  onPointerDown={(e) => onPointerDownImage(e, img.id, 'move')}
                  style={{
                    left: img.x * displayScale,
                    top: img.y * displayScale,
                    width: img.w * displayScale,
                    height: img.h * displayScale,
                    touchAction: 'none',
                    zIndex: isSelected ? 40 : 1,
                  }}
                  className={cn(
                    'absolute flex items-center justify-center overflow-visible',
                    isSelected
                      ? 'cursor-grab ring-2 ring-[#091DBD] ring-offset-1 active:cursor-grabbing'
                      : 'cursor-pointer hover:ring-1 hover:ring-[#091DBD]/40',
                  )}
                >
                  <div className="relative h-full w-full overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={img.url}
                      alt={img.file.name}
                      draggable={false}
                      style={
                        rotatedQuarter
                          ? {
                              width: `${img.h * displayScale}px`,
                              height: `${img.w * displayScale}px`,
                              transform: `translate(-50%, -50%) rotate(${img.rotation}deg)`,
                              position: 'absolute',
                              left: '50%',
                              top: '50%',
                              maxWidth: 'none',
                            }
                          : {
                              transform:
                                img.rotation === 180 ? 'rotate(180deg)' : undefined,
                            }
                      }
                      className="pointer-events-none h-full w-full object-fill"
                    />
                  </div>

                  {isSelected && (
                    <span className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-full bg-[#091DBD] px-2 py-0.5 text-[10px] font-semibold text-white shadow-xs">
                      <Move className="mr-0.5 inline h-2.5 w-2.5" />
                      Drag
                    </span>
                  )}

                  {isSelected && (
                    <button
                      type="button"
                      aria-label="Resize image"
                      onPointerDown={(e) => onPointerDownImage(e, img.id, 'resize')}
                      className="absolute -bottom-4 -right-4 z-10 flex h-9 w-9 cursor-se-resize touch-none items-center justify-center rounded-full border-2 border-white bg-[#091DBD] text-white shadow-md active:scale-110"
                    >
                      <Maximize2 className="h-4 w-4 rotate-90" />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        <p className="text-center text-xs text-[#5a5a6a]">
          {images.length === 0
            ? 'Add images to arrange on A4 pages.'
            : `${images.length} image${images.length > 1 ? 's' : ''} · ${usedPages} page${usedPages > 1 ? 's' : ''}. Drag to move, corner to resize.`}
        </p>
      </div>

      {/* Right Sidebar: Quality, Collapsible Export Options & Export */}
      <div className="flex flex-col gap-4 lg:sticky lg:top-20 lg:col-span-4">
        <div className="flex flex-col gap-4 rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_4px_24px_rgba(9,29,189,0.08)]">
          {/* Quality Selector */}
          <div>
            <p className="mb-2 text-xs font-bold text-[#141413]">PDF Quality</p>
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(QUALITY_PRESETS) as QualityKey[]).map((key) => {
                const p = QUALITY_PRESETS[key]
                const active = quality === key
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={busy}
                    onClick={() => setQuality(key)}
                    className={cn(
                      'rounded-2xl px-2 py-2.5 text-center transition-all',
                      active
                        ? 'bg-[#091DBD] text-white shadow-xs'
                        : 'bg-[#f4f5fb] text-[#141413] hover:bg-[#e8ecfb]',
                    )}
                  >
                    <span className="block text-xs font-bold">{p.label}</span>
                    <span className="block text-[10px] opacity-80">{p.hint}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Collapsible Export Options Dropdown (File Name + Max PDF Size) */}
          <div className="overflow-hidden rounded-2xl border border-[#e0e4f8] bg-[#f4f5fb]/45">
            <button
              type="button"
              onClick={() => setOptionsOpen((v) => !v)}
              aria-expanded={optionsOpen}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[#f4f5fb]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[#091DBD]" />
                <span className="text-xs font-bold text-[#141413]">Export Options</span>
                <span className="truncate rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-[#5a5a6a]">
                  {maxBytes
                    ? MAX_KB_OPTIONS.find((o) => o.bytes === maxBytes)?.label
                    : 'Auto size'}
                  {customFilename.trim() ? ' · Custom name' : ''}
                </span>
              </div>
              <ChevronDown
                className={cn(
                  'h-4 w-4 shrink-0 text-[#5a5a6a] transition-transform',
                  optionsOpen && 'rotate-180',
                )}
              />
            </button>

            {optionsOpen && (
              <div className="space-y-3.5 border-t border-[#e8eaf6] bg-white px-3.5 py-3.5">
                {/* Custom Filename Input */}
                <div>
                  <p className="mb-1.5 text-xs font-bold text-[#141413]">PDF File Name</p>
                  <div className="flex items-center rounded-full border border-[#e0e4f8] bg-[#f4f5fb]/70 pr-3 focus-within:border-[#091DBD] focus-within:bg-white">
                    <input
                      type="text"
                      disabled={busy}
                      value={customFilename}
                      onChange={(e) => setCustomFilename(e.target.value)}
                      placeholder={defaultFilename}
                      aria-label="PDF file name"
                      className="h-9 min-w-0 flex-1 bg-transparent px-3.5 text-xs font-semibold text-[#141413] outline-none placeholder:text-[#5a5a6a]/70"
                    />
                    <span className="shrink-0 text-[11px] font-bold text-[#5a5a6a]">.pdf</span>
                  </div>
                </div>

                {/* Optional Max Size Limit */}
                <div>
                  <p className="mb-2 text-xs font-bold text-[#141413]">Max PDF size (optional)</p>
                  <div className="flex flex-wrap gap-1.5">
                    {MAX_KB_OPTIONS.map((opt) => {
                      const active = maxBytes === opt.bytes
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          disabled={busy}
                          onClick={() => setMaxBytes(opt.bytes)}
                          className={cn(
                            'rounded-full px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors',
                            active
                              ? 'bg-[#091DBD] text-white'
                              : 'bg-[#f4f5fb] text-[#5a5a6a] hover:text-[#141413]',
                          )}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {error && <ToolErrorBanner message={error} />}

          {/* Primary Download CTA */}
          <Button
            type="button"
            size="lg"
            disabled={images.length === 0 || busy}
            onClick={() => runExport('download')}
            className="h-12 w-full rounded-full text-sm font-bold shadow-[0_6px_20px_rgba(9,29,189,0.22)]"
          >
            {busyAction === 'download' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {statusText || 'Building...'}
              </>
            ) : (
              <>
                <Download className="h-4 w-4" />
                {`Download PDF${usedPages > 1 ? ` (${usedPages}p)` : ''}`}
              </>
            )}
          </Button>

          {/* Direct Sign PDF Bridge */}
          {onSignPdf && (
            <Button
              type="button"
              variant="outline"
              disabled={images.length === 0 || busy}
              onClick={() => runExport('sign')}
              className="h-11 w-full rounded-full border-[#091DBD]/45 text-xs font-bold text-[#091DBD] hover:bg-[#091DBD] hover:text-white"
            >
              {busyAction === 'sign' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {statusText || 'Opening Signer...'}
                </>
              ) : (
                <>
                  <FileSignature className="h-4 w-4" />
                  Add Signature &amp; Self Attested
                </>
              )}
            </Button>
          )}

          {/* Secondary Print + Share */}
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={images.length === 0 || busy}
              onClick={() => runExport('print')}
              className="h-10 rounded-full text-xs font-semibold"
            >
              {busyAction === 'print' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Printer className="h-4 w-4" />
              )}
              Print
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={images.length === 0 || busy}
              onClick={() => runExport('share')}
              className="h-10 rounded-full text-xs font-semibold"
            >
              {busyAction === 'share' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Share2 className="h-4 w-4" />
              )}
              Share
            </Button>
          </div>
        </div>
      </div>

      {/* Pro Crop Modal for selected A4 photo */}
      {cropTarget && (
        <ToolCropModal
          src={cropTarget.src}
          filename={cropTarget.filename}
          defaultMode="perspective"
          onCancel={closeCropModal}
          onConfirm={({ file: croppedFile, width, height }) => {
            const targetId = cropTarget.id
            const nextUrl = URL.createObjectURL(croppedFile)
            setImages((prev) =>
              prev.map((img) => {
                if (img.id !== targetId) return img
                URL.revokeObjectURL(img.url)
                const cx = img.x + img.w / 2
                const cy = img.y + img.h / 2
                const maxBoxW = Math.min(A4_W - MARGIN * 2, Math.max(img.w, A4_W * 0.65))
                const maxBoxH = Math.min(A4_H - MARGIN * 2, Math.max(img.h, A4_H * 0.55))
                const { w, h } = fitInside(width, height, maxBoxW, maxBoxH)
                return {
                  ...img,
                  file: croppedFile,
                  url: nextUrl,
                  naturalW: width,
                  naturalH: height,
                  rotation: 0,
                  w,
                  h,
                  x: clamp(cx - w / 2, 0, A4_W - w),
                  y: clamp(cy - h / 2, 0, A4_H - h),
                }
              }),
            )
            closeCropModal()
            toast.success('Image cropped!')
          }}
        />
      )}
    </div>
  )
}
