'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  Download,
  Eraser,
  FileSignature,
  ImagePlus,
  Loader2,
  Lock,
  Maximize2,
  PenTool,
  Plus,
  Printer,
  Share2,
  SlidersHorizontal,
  Stamp,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  FileDropZone,
  ToolErrorBanner,
  prefixedToolFilename,
} from '@/components/tools/tool-shared'
import { formatBytes } from '@/lib/i18n'
import { compressPdf } from '@/lib/pdf-compress'
import {
  closePdf,
  friendlyPdfError,
  isPasswordPdfError,
  openPdf,
} from '@/lib/pdfjs'
import { printPdfBlob, safeFileName, shareFileBlob, triggerDownload } from '@/lib/pdf-utils'
import { useSession } from '@/lib/session-store'
import {
  EXPORT_SIZE_OPTIONS,
  exportByteLimit,
  maxKBForExportSize,
  type ExportSize,
} from '@/lib/types'
import {
  baseName,
  drawToCanvas,
  isImageFile,
  loadImageFile,
  releaseCanvas,
} from '@/lib/tool-image-engine'
import { cn } from '@/lib/utils'

const RENDER_SCALE = 1.45
const MIN_SIG_WIDTH = 44
const MAX_SIG_PIXELS = 1000
const SAVED_SIG_KEY = 'bongly_saved_signature_v1'

type InkColor = 'black' | 'blue' | 'navy'
type StrokeWidth = 'thin' | 'medium' | 'bold'
type StampStyle = 'boxed' | 'plain'

const INK_HEX: Record<InkColor, string> = {
  black: '#141413',
  blue: '#091DBD',
  navy: '#1e3a8a',
}

const STROKE_PX: Record<StrokeWidth, number> = {
  thin: 2.2,
  medium: 3.4,
  bold: 5.0,
}

interface SignatureAsset {
  dataUrl: string
  /** height / width */
  aspect: number
}

interface PlacedSignature extends SignatureAsset {
  id: number
  page: number
  x: number
  y: number
  width: number
  height: number
}

interface Point {
  x: number
  y: number
}

function formatTodayDDMMYYYY(): string {
  const now = new Date()
  const dd = String(now.getDate()).padStart(2, '0')
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const yyyy = now.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

/**
 * Generates a crisp high-DPI transparent PNG stamp ("SELF ATTESTED" or Date/Text)
 * in the active ink color so it embeds cleanly into any PDF.
 */
function createStampAsset(
  text: string,
  colorHex: string,
  bordered: boolean,
): SignatureAsset | null {
  const clean = text.trim()
  if (!clean) return null

  const scale = 3
  const fontSize = bordered ? 22 : 24
  const font = `700 ${fontSize * scale}px Sora, system-ui, -apple-system, sans-serif`

  const measure = document.createElement('canvas')
  const mctx = measure.getContext('2d')
  if (!mctx) return null
  mctx.font = font
  const metrics = mctx.measureText(clean)
  const textW = Math.ceil(metrics.width)
  const textH = Math.ceil(fontSize * scale * 1.2)
  const padX = (bordered ? 18 : 10) * scale
  const padY = (bordered ? 12 : 8) * scale
  const borderW = bordered ? 2.8 * scale : 0

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(40, textW + padX * 2 + Math.ceil(borderW * 2))
  canvas.height = Math.max(24, textH + padY * 2 + Math.ceil(borderW * 2))
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    if (bordered) {
      const inset = borderW / 2
      const w = canvas.width - borderW
      const h = canvas.height - borderW
      ctx.strokeStyle = colorHex
      ctx.lineWidth = borderW
      ctx.lineJoin = 'miter'
      ctx.strokeRect(inset, inset, w, h)
    }

    ctx.fillStyle = colorHex
    ctx.font = font
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(clean, canvas.width / 2, canvas.height / 2 + scale)

    return {
      dataUrl: canvas.toDataURL('image/png'),
      aspect: canvas.height / Math.max(1, canvas.width),
    }
  } finally {
    releaseCanvas(measure)
    releaseCanvas(canvas)
  }
}

/* ------------------------------------------------------------------ signature helpers */

function canvasToSignature(source: HTMLCanvasElement): SignatureAsset | null {
  const ctx = source.getContext('2d', { willReadFrequently: true })
  if (!ctx || source.width === 0 || source.height === 0) return null
  const { data } = ctx.getImageData(0, 0, source.width, source.height)
  let left = source.width
  let top = source.height
  let right = -1
  let bottom = -1

  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      if (data[(y * source.width + x) * 4 + 3] > 10) {
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
  }
  if (right < 0) return null

  const pad = 10
  const x = Math.max(0, left - pad)
  const y = Math.max(0, top - pad)
  const width = Math.min(source.width - x, right - left + 1 + pad * 2)
  const height = Math.min(source.height - y, bottom - top + 1 + pad * 2)

  const cropped = document.createElement('canvas')
  cropped.width = width
  cropped.height = height
  try {
    cropped.getContext('2d')?.drawImage(source, x, y, width, height, 0, 0, width, height)
    return { dataUrl: cropped.toDataURL('image/png'), aspect: height / Math.max(1, width) }
  } finally {
    releaseCanvas(cropped)
  }
}

function removeLightBackground(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const px = image.data
  const histogram = new Uint32Array(256)

  for (let i = 0; i < px.length; i += 4) {
    histogram[Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2])]++
  }

  let seen = 0
  let paper = 255
  const target = (px.length / 4) * 0.88
  for (let l = 0; l < 256; l++) {
    seen += histogram[l]
    if (seen >= target) {
      paper = l
      break
    }
  }

  const high = Math.max(85, paper - 22)
  const low = Math.max(30, paper - 105)
  for (let i = 0; i < px.length; i += 4) {
    const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]
    const alpha = l >= high ? 0 : l <= low ? 255 : (255 * (high - l)) / (high - low)
    px[i + 3] = Math.min(px[i + 3], Math.round(alpha))
  }
  ctx.putImageData(image, 0, 0)
}

function hasAlphaTransparency(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return false
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 245) return true
  }
  return false
}

async function signatureFromImageFile(file: File): Promise<SignatureAsset> {
  const loaded = await loadImageFile(file)
  let canvas: HTMLCanvasElement | null = null
  try {
    const scale = Math.min(1, MAX_SIG_PIXELS / Math.max(1, loaded.width))
    canvas = drawToCanvas(
      loaded.source,
      Math.max(1, Math.round(loaded.width * scale)),
      Math.max(1, Math.round(loaded.height * scale)),
      null,
      loaded.width,
      loaded.height,
    )
    if (!hasAlphaTransparency(canvas)) {
      removeLightBackground(canvas)
    }
    const sig = canvasToSignature(canvas)
    if (!sig) {
      throw new Error('No dark signature ink detected. Use clear ink on white paper.')
    }
    return sig
  } finally {
    releaseCanvas(canvas)
    loaded.release()
  }
}

/* ------------------------------------------------------------------ component */

export function PdfSignerTool({
  customerName,
  initialPdf,
}: {
  customerName?: string
  initialPdf?: File
}) {
  const [file, setFile] = useState<File | null>(null)
  const { exportSize, setExportSize } = useSession()
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState({ width: 0, height: 0 })
  const [signatures, setSignatures] = useState<PlacedSignature[]>([])
  const [history, setHistory] = useState<PlacedSignature[][]>([])
  const [signatureAsset, setSignatureAsset] = useState<SignatureAsset | null>(() => {
    if (typeof window === 'undefined') return null
    try {
      const raw = localStorage.getItem(SAVED_SIG_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as SignatureAsset
      return parsed?.dataUrl && parsed?.aspect ? parsed : null
    } catch {
      return null
    }
  })

  const [inkColor, setInkColor] = useState<InkColor>('blue')
  const [strokeWidth, setStrokeWidth] = useState<StrokeWidth>('medium')
  const [penStyleOpen, setPenStyleOpen] = useState(false)
  const [stampsOpen, setStampsOpen] = useState(false)
  const [stampStyle, setStampStyle] = useState<StampStyle>('boxed')
  const [dateStampText, setDateStampText] = useState<string>(() => formatTodayDDMMYYYY())
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadingPdf, setLoadingPdf] = useState(false)
  const [exportAction, setExportAction] = useState<'download' | 'print' | 'share' | null>(null)

  // Password prompt for encrypted PDFs
  const [pendingLockedFile, setPendingLockedFile] = useState<File | null>(null)
  const [pdfPassword, setPdfPassword] = useState('')
  const loadedInitialRef = useRef<File | null>(null)

  const pdfCanvasRef = useRef<HTMLCanvasElement>(null)
  const drawCanvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const drawingRef = useRef(false)
  const lastPointRef = useRef<Point | null>(null)
  const lastRenderRef = useRef<Promise<void>>(Promise.resolve())
  const nextIdRef = useRef(1)

  const gestureRef = useRef<
    | {
        mode: 'drag'
        id: number
        pointerId: number
        offsetX: number
        offsetY: number
        snapshot: PlacedSignature[]
      }
    | {
        mode: 'resize'
        id: number
        pointerId: number
        startX: number
        startY: number
        startWidth: number
        snapshot: PlacedSignature[]
      }
    | null
  >(null)

  // Persist last signature in localStorage so operator can reuse quickly across files
  const updateSignatureAsset = useCallback((asset: SignatureAsset | null) => {
    setSignatureAsset(asset)
    try {
      if (asset) localStorage.setItem(SAVED_SIG_KEY, JSON.stringify(asset))
      else localStorage.removeItem(SAVED_SIG_KEY)
    } catch {
      // Ignore storage quota issues
    }
  }, [])

  // Cleanup PDF.js worker memory when switching or unmounting
  useEffect(() => {
    return () => {
      if (pdf) void closePdf(pdf)
    }
  }, [pdf])

  // Render active PDF page onto canvas
  useEffect(() => {
    if (!pdf) return
    let cancelled = false
    let task: RenderTask | null = null
    const previous = lastRenderRef.current

    const run = (async () => {
      await previous
      if (cancelled) return
      const pdfPage = await pdf.getPage(page)
      if (cancelled) return
      const canvas = pdfCanvasRef.current
      const ctx = canvas?.getContext('2d')
      if (!canvas || !ctx) return
      const viewport = pdfPage.getViewport({ scale: RENDER_SCALE })
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      setPageSize({ width: viewport.width, height: viewport.height })
      task = pdfPage.render({ canvas, canvasContext: ctx, viewport, background: '#ffffff' })
      await task.promise
    })().catch((e: unknown) => {
      if ((e as { name?: string })?.name !== 'RenderingCancelledException') {
        setError(friendlyPdfError(e))
      }
    })

    lastRenderRef.current = run
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pdf, page])

  // Configure high-DPI drawing pad so signatures look razor-sharp on Retina phones
  useEffect(() => {
    const canvas = drawCanvasRef.current
    if (!canvas) return
    const dpr = Math.min(3, Math.max(2, window.devicePixelRatio || 2))
    const cssW = 360
    const cssH = 130
    canvas.width = Math.round(cssW * dpr)
    canvas.height = Math.round(cssH * dpr)
  }, [pdf])

  const openSelectedPdf = useCallback(async (selectedFile: File, password?: string) => {
    if (selectedFile.type !== 'application/pdf' && !/\.pdf$/i.test(selectedFile.name)) {
      setError('Please select a valid PDF file.')
      return
    }
    setLoadingPdf(true)
    setError(null)
    try {
      const buffer = await selectedFile.arrayBuffer()
      const doc = await openPdf(buffer, password)
      setFile(selectedFile)
      setPdf(doc)
      setPage(1)
      setSignatures([])
      setHistory([])
      setSelectedId(null)
      setPendingLockedFile(null)
      setPdfPassword('')
    } catch (e) {
      if (isPasswordPdfError(e)) {
        setPendingLockedFile(selectedFile)
        setError(password ? 'Incorrect password. Try again.' : null)
      } else {
        setError(friendlyPdfError(e))
      }
    } finally {
      setLoadingPdf(false)
    }
  }, [])

  // Auto-open PDF passed directly from Scanner, Dashboard Preview, or Image -> PDF
  useEffect(() => {
    if (!initialPdf || loadedInitialRef.current === initialPdf) return
    let cancelled = false
    void (async () => {
      await Promise.resolve()
      if (cancelled) return
      loadedInitialRef.current = initialPdf
      await openSelectedPdf(initialPdf)
    })()
    return () => {
      cancelled = true
    }
  }, [initialPdf, openSelectedPdf])

  /* ------------------------------------------------------------------ drawing pad */

  const getPadPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point | null => {
    const canvas = drawCanvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height),
    }
  }

  const onPadDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = drawCanvasRef.current
    const pt = getPadPoint(e)
    const ctx = canvas?.getContext('2d')
    if (!canvas || !pt || !ctx) return
    e.preventDefault()
    canvas.setPointerCapture(e.pointerId)
    drawingRef.current = true
    lastPointRef.current = pt

    const scaleFactor = canvas.width / 360
    ctx.fillStyle = INK_HEX[inkColor]
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, (STROKE_PX[strokeWidth] * scaleFactor) / 2, 0, Math.PI * 2)
    ctx.fill()
  }

  const onPadMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return
    const canvas = drawCanvasRef.current
    const from = lastPointRef.current
    const pt = getPadPoint(e)
    const ctx = canvas?.getContext('2d')
    if (!canvas || !from || !pt || !ctx) return
    e.preventDefault()

    const scaleFactor = canvas.width / 360
    ctx.strokeStyle = INK_HEX[inkColor]
    ctx.lineWidth = STROKE_PX[strokeWidth] * scaleFactor
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(pt.x, pt.y)
    ctx.stroke()
    lastPointRef.current = pt
  }

  const onPadUp = () => {
    if (!drawingRef.current) return
    drawingRef.current = false
    lastPointRef.current = null
    if (drawCanvasRef.current) {
      const asset = canvasToSignature(drawCanvasRef.current)
      if (asset) updateSignatureAsset(asset)
    }
  }

  const clearDrawPad = () => {
    const canvas = drawCanvasRef.current
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
  }

  const handleUploadSignature = async (imgFile: File) => {
    if (!isImageFile(imgFile)) {
      setError('Use a JPG, PNG, or WebP signature image.')
      return
    }
    setError(null)
    try {
      clearDrawPad()
      const asset = await signatureFromImageFile(imgFile)
      updateSignatureAsset(asset)
      toast.success('Signature ready (background removed)!')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read image.')
    }
  }

  /* ------------------------------------------------------------------ placing / editing */

  const pushHistory = (next: PlacedSignature[]) => {
    setHistory((prev) => [...prev.slice(-19), signatures])
    setSignatures(next)
  }

  const placeAssetOnPages = (
    asset: SignatureAsset,
    allPages: boolean,
    opts?: { yRatio?: number; maxW?: number; toastLabel?: string },
  ) => {
    if (!pageSize.width || !pdf) return
    let width = Math.min(opts?.maxW ?? 185, pageSize.width * 0.34)
    let height = width * asset.aspect
    const maxHeight = pageSize.height * 0.42
    if (height > maxHeight) {
      height = maxHeight
      width = height / asset.aspect
    }
    const defaultX = Math.max(24, pageSize.width * 0.58 - width / 2)
    const defaultY = Math.max(24, pageSize.height * (opts?.yRatio ?? 0.78) - height / 2)

    const targetPages = allPages
      ? Array.from({ length: pdf.numPages }, (_, i) => i + 1)
      : [page]

    const added: PlacedSignature[] = targetPages.map((pg) => ({
      ...asset,
      id: nextIdRef.current++,
      page: pg,
      x: Math.min(pageSize.width - width, defaultX),
      y: Math.min(pageSize.height - height, defaultY),
      width,
      height,
    }))

    pushHistory([...signatures, ...added])
    const onCurrent = added.find((s) => s.page === page)
    if (onCurrent) setSelectedId(onCurrent.id)
    if (allPages && pdf.numPages > 1) {
      toast.success(`${opts?.toastLabel ?? 'Placed'} on all ${pdf.numPages} pages`)
    }
  }

  const placeSignatureOnPages = (allPages: boolean) => {
    if (!signatureAsset) return
    placeAssetOnPages(signatureAsset, allPages, { yRatio: 0.78, toastLabel: 'Signature placed' })
  }

  // 1-tap combo: places "SELF ATTESTED" neatly above the signature on the page(s)
  const placeSignWithSelfAttested = (allPages: boolean) => {
    if (!signatureAsset || !pageSize.width || !pdf) return
    const stampAsset = createStampAsset('SELF ATTESTED', INK_HEX[inkColor], stampStyle === 'boxed')
    if (!stampAsset) return

    let sigW = Math.min(185, pageSize.width * 0.34)
    let sigH = sigW * signatureAsset.aspect
    const maxSigH = pageSize.height * 0.28
    if (sigH > maxSigH) {
      sigH = maxSigH
      sigW = sigH / signatureAsset.aspect
    }

    const stampW = Math.min(180, Math.max(130, sigW * 0.96))
    const stampH = stampW * stampAsset.aspect
    const gap = 8

    const centerX = Math.max(stampW / 2 + 16, pageSize.width * 0.6)
    const sigX = Math.max(12, Math.min(pageSize.width - sigW - 12, centerX - sigW / 2))
    const stampX = Math.max(12, Math.min(pageSize.width - stampW - 12, centerX - stampW / 2))
    const totalH = stampH + gap + sigH
    const topY = Math.max(16, Math.min(pageSize.height - totalH - 16, pageSize.height * 0.72))

    const targetPages = allPages
      ? Array.from({ length: pdf.numPages }, (_, i) => i + 1)
      : [page]

    const added: PlacedSignature[] = []
    for (const pg of targetPages) {
      added.push(
        {
          ...stampAsset,
          id: nextIdRef.current++,
          page: pg,
          x: stampX,
          y: topY,
          width: stampW,
          height: stampH,
        },
        {
          ...signatureAsset,
          id: nextIdRef.current++,
          page: pg,
          x: sigX,
          y: topY + stampH + gap,
          width: sigW,
          height: sigH,
        },
      )
    }

    pushHistory([...signatures, ...added])
    const currentSig = added.filter((s) => s.page === page).at(-1)
    if (currentSig) setSelectedId(currentSig.id)
    toast.success(
      allPages && pdf.numPages > 1
        ? `Self Attested + Signature placed on all ${pdf.numPages} pages`
        : 'Self Attested + Signature placed!',
    )
  }

  const placeSelfAttested = (allPages: boolean) => {
    const asset = createStampAsset('SELF ATTESTED', INK_HEX[inkColor], stampStyle === 'boxed')
    if (!asset) return
    placeAssetOnPages(asset, allPages, {
      yRatio: 0.7,
      maxW: 195,
      toastLabel: 'Self Attested stamp placed',
    })
  }

  const placeDateStamp = (allPages: boolean) => {
    const text = dateStampText.trim() || formatTodayDDMMYYYY()
    const asset = createStampAsset(text, INK_HEX[inkColor], stampStyle === 'boxed')
    if (!asset) return
    placeAssetOnPages(asset, allPages, {
      yRatio: 0.85,
      maxW: 145,
      toastLabel: 'Date stamp placed',
    })
  }

  const toStagePoint = (e: React.PointerEvent): Point | null => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || !rect.width || !rect.height || !pageSize.width) return null
    return {
      x: ((e.clientX - rect.left) * pageSize.width) / rect.width,
      y: ((e.clientY - rect.top) * pageSize.height) / rect.height,
    }
  }

  const onStageMove = (e: React.PointerEvent) => {
    const g = gestureRef.current
    if (!g || e.pointerId !== g.pointerId) return
    const pt = toStagePoint(e)
    if (!pt) return
    e.preventDefault()

    if (g.mode === 'drag') {
      setSignatures((curr) =>
        curr.map((s) =>
          s.id === g.id
            ? {
                ...s,
                x: Math.max(0, Math.min(pageSize.width - s.width, pt.x - g.offsetX)),
                y: Math.max(0, Math.min(pageSize.height - s.height, pt.y - g.offsetY)),
              }
            : s,
        ),
      )
    } else {
      setSignatures((curr) =>
        curr.map((s) => {
          if (s.id !== g.id) return s
          const maxW = Math.min(pageSize.width - s.x, (pageSize.height - s.y) / s.aspect)
          const dx = pt.x - g.startX
          const dy = (pt.y - g.startY) / Math.max(0.1, s.aspect)
          const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy
          const width = Math.max(
            Math.min(MIN_SIG_WIDTH, maxW),
            Math.min(maxW, g.startWidth + delta),
          )
          return { ...s, width, height: width * s.aspect }
        }),
      )
    }
  }

  const onStageEnd = () => {
    const g = gestureRef.current
    if (g) {
      const changed =
        signatures.length !== g.snapshot.length ||
        signatures.some((s, i) => {
          const prev = g.snapshot[i]
          return !prev || prev.x !== s.x || prev.y !== s.y || prev.width !== s.width
        })
      if (changed) setHistory((curr) => [...curr.slice(-19), g.snapshot])
    }
    gestureRef.current = null
  }

  const undo = () => {
    const prev = history.at(-1)
    if (!prev) return
    setHistory((curr) => curr.slice(0, -1))
    setSignatures(prev)
    setSelectedId(null)
  }

  const deleteSignature = (id: number) => {
    pushHistory(signatures.filter((s) => s.id !== id))
    if (selectedId === id) setSelectedId(null)
  }

  /* ------------------------------------------------------------------ export signed PDF */

  const buildSignedPdf = async (): Promise<{ blob: Blob; filename: string }> => {
    if (!file || !pdf || signatures.length === 0) {
      throw new Error('Place at least one signature or stamp first.')
    }
    const { PDFDocument, degrees } = await import('pdf-lib')
    const output = await PDFDocument.load(await file.arrayBuffer(), {
      ignoreEncryption: true,
    })

    const embeddedCache = new Map<string, Awaited<ReturnType<typeof output.embedPng>>>()
    const viewportCache = new Map<number, ReturnType<Awaited<ReturnType<typeof pdf.getPage>>['getViewport']>>()

    for (const sig of signatures) {
      const target = output.getPage(sig.page - 1)
      let viewport = viewportCache.get(sig.page)
      if (!viewport) {
        const pdfPage = await pdf.getPage(sig.page)
        viewport = pdfPage.getViewport({ scale: RENDER_SCALE })
        viewportCache.set(sig.page, viewport)
      }

      const [tlX, tlY] = viewport.convertToPdfPoint(sig.x, sig.y) as number[]
      const [trX, trY] = viewport.convertToPdfPoint(sig.x + sig.width, sig.y) as number[]
      const [blX, blY] = viewport.convertToPdfPoint(sig.x, sig.y + sig.height) as number[]

      let image = embeddedCache.get(sig.dataUrl)
      if (!image) {
        image = await output.embedPng(sig.dataUrl)
        embeddedCache.set(sig.dataUrl, image)
      }

      target.drawImage(image, {
        x: blX,
        y: blY,
        width: Math.hypot(trX - tlX, trY - tlY),
        height: Math.hypot(tlX - blX, tlY - blY),
        rotate: degrees((Math.atan2(trY - tlY, trX - tlX) * 180) / Math.PI),
      })
    }

    const saved = await output.save({ useObjectStreams: true })
    const copy = new Uint8Array(saved.byteLength)
    copy.set(saved)
    let blob: Blob = new Blob([copy], { type: 'application/pdf' })

    // Strictly enforce Settings exportSize limit (always at least 2 KB below selected limit).
    const maxKB = maxKBForExportSize(exportSize)
    const ceiling = exportByteLimit(exportSize)
    if (maxKB !== null && ceiling !== null && blob.size > ceiling) {
      const compressed = await compressPdf(await blob.arrayBuffer(), {
        targetBytes: maxKB * 1024,
        keepText: false,
      })
      blob = compressed.blob
      if (blob.size > ceiling) {
        throw new Error(
          `Unable to keep signed PDF below ${Math.max(1, maxKB - 2)} KB. Try a larger size limit.`,
        )
      }
    }

    const rawBase = safeFileName(baseName(file.name, 'Doc'), 'Doc', 24)
    const safeCust = customerName?.trim() ? safeFileName(customerName, '', 18) : ''
    const filename =
      safeCust && rawBase.toLowerCase().startsWith(`${safeCust.toLowerCase()}_`)
        ? `${rawBase}_Sign.pdf`
        : prefixedToolFilename(customerName, rawBase, 'Sign', 'pdf')
    return { blob, filename }
  }

  const runExport = async (action: 'download' | 'print' | 'share') => {
    setExportAction(action)
    setError(null)
    try {
      const { blob, filename } = await buildSignedPdf()
      if (action === 'download') {
        triggerDownload(blob, filename)
        toast.success(`Signed PDF saved (${formatBytes(blob.size)})`)
      } else if (action === 'print') {
        const res = await printPdfBlob(blob, filename)
        if (res === 'downloaded') {
          toast.message('Saved PDF for printing')
        }
      } else {
        const res = await shareFileBlob(blob, filename, filename)
        if (res === 'downloaded') toast.success('Saved')
      }
    } catch (e) {
      setError(friendlyPdfError(e))
    } finally {
      setExportAction(null)
    }
  }

  /* ------------------------------------------------------------------ initial upload / password state */

  if (!file || !pdf) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
        {pendingLockedFile ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void openSelectedPdf(pendingLockedFile, pdfPassword)
            }}
            className="flex flex-col gap-4 rounded-2xl border border-[#e0e4f8] bg-white p-6 shadow-[0_4px_24px_rgba(9,29,189,0.08)]"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#DB7532]/12 text-[#DB7532]">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-[#141413]">Password-Protected PDF</p>
                <p className="truncate text-xs text-[#5a5a6a]">{pendingLockedFile.name}</p>
              </div>
            </div>

            <input
              type="password"
              value={pdfPassword}
              onChange={(e) => setPdfPassword(e.target.value)}
              placeholder="Enter PDF password"
              autoFocus
              className="h-11 rounded-full border border-[#e0e4f8] bg-[#f4f5fb] px-4 text-sm text-[#141413] outline-none focus:border-[#091DBD] focus:bg-white"
            />

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPendingLockedFile(null)
                  setPdfPassword('')
                  setError(null)
                }}
                className="h-11 flex-1 rounded-full"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!pdfPassword || loadingPdf}
                className="h-11 flex-[1.5] rounded-full font-bold"
              >
                {loadingPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Unlock PDF
              </Button>
            </div>
          </form>
        ) : (
          <FileDropZone
            accept="application/pdf,.pdf"
            icon="pdf"
            title="Select PDF to Sign"
            hint="Draw signature, upload photo or add Self Attested & Date stamps"
            onFiles={(files) => {
              if (files[0]) void openSelectedPdf(files[0])
            }}
          />
        )}

        {loadingPdf && (
          <p className="flex items-center justify-center gap-2 text-sm font-medium text-[#5a5a6a]">
            <Loader2 className="h-4 w-4 animate-spin text-[#091DBD]" />
            Opening PDF...
          </p>
        )}

        {error && <ToolErrorBanner message={error} />}
      </div>
    )
  }

  const pageSignatures = signatures.filter((s) => s.page === page)
  const exporting = exportAction !== null

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      {/* File Info Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e0e4f8] bg-white px-4 py-3 shadow-[0_4px_20px_rgba(9,29,189,0.05)]">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#091DBD]/10 text-[#091DBD]">
            <FileSignature className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-[#141413]">{file.name}</p>
            <p className="text-xs text-[#5a5a6a]">
              {pdf.numPages} {pdf.numPages === 1 ? 'page' : 'pages'} ·{' '}
              {signatures.length} {signatures.length === 1 ? 'item' : 'items'} placed
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setFile(null)
            setPdf(null)
            setSignatures([])
            setHistory([])
            setError(null)
          }}
        >
          <X className="h-3.5 w-3.5" />
          Change PDF
        </Button>
      </div>

      {/* Main Responsive 2-Col Workspace */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* Left: Interactive PDF Page Stage */}
        <section className="flex flex-col gap-3 rounded-2xl border border-[#e0e4f8] bg-white p-3.5 shadow-[0_4px_20px_rgba(9,29,189,0.05)] lg:col-span-8">
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((n) => Math.max(1, n - 1))}
            >
              <ChevronLeft className="h-4 w-4" />
              Prev
            </Button>
            <span className="text-xs font-bold tabular-nums text-[#141413] sm:text-sm">
              Page {page} of {pdf.numPages}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page >= pdf.numPages}
              onClick={() => setPage((n) => Math.min(pdf.numPages, n + 1))}
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          <div className="overflow-auto rounded-xl bg-[#eef0fb]/80 p-2.5 sm:p-4">
            <div
              ref={stageRef}
              onPointerDown={() => setSelectedId(null)}
              onPointerMove={onStageMove}
              onPointerUp={onStageEnd}
              onPointerCancel={onStageEnd}
              style={{
                aspectRatio:
                  pageSize.width && pageSize.height
                    ? `${pageSize.width} / ${pageSize.height}`
                    : '595 / 842',
              }}
              className="relative mx-auto w-full max-w-[780px] overflow-visible bg-white shadow-[0_8px_28px_rgba(9,29,189,0.12)]"
            >
              <canvas
                ref={pdfCanvasRef}
                className="pointer-events-none absolute inset-0 block h-full w-full"
                aria-label={`PDF page ${page}`}
              />

              {pageSignatures.map((sig) => {
                const isSel = selectedId === sig.id
                return (
                  <div
                    key={sig.id}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      const pt = toStagePoint(e)
                      if (!pt) return
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId)
                      } catch {
                        // Ignore
                      }
                      setSelectedId(sig.id)
                      gestureRef.current = {
                        mode: 'drag',
                        id: sig.id,
                        pointerId: e.pointerId,
                        offsetX: pt.x - sig.x,
                        offsetY: pt.y - sig.y,
                        snapshot: signatures,
                      }
                    }}
                    style={{
                      left: `${(sig.x / Math.max(1, pageSize.width)) * 100}%`,
                      top: `${(sig.y / Math.max(1, pageSize.height)) * 100}%`,
                      width: `${(sig.width / Math.max(1, pageSize.width)) * 100}%`,
                      height: `${(sig.height / Math.max(1, pageSize.height)) * 100}%`,
                      zIndex: isSel ? 30 : 10,
                    }}
                    className={cn(
                      'absolute cursor-move touch-none select-none rounded-none transition-shadow',
                      isSel
                        ? 'bg-[#091DBD]/5 ring-2 ring-[#091DBD]'
                        : 'hover:ring-1 hover:ring-[#091DBD]/60',
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={sig.dataUrl}
                      alt="Placed signature or stamp"
                      draggable={false}
                      className="pointer-events-none h-full w-full object-fill"
                    />

                    {isSel && (
                      <button
                        type="button"
                        aria-label="Remove item"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation()
                          deleteSignature(sig.id)
                        }}
                        className="absolute -right-3 -top-3 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-red-600 text-white shadow-md hover:bg-red-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {/* Diagonal bottom-right resize handle */}
                    <button
                      type="button"
                      aria-label="Resize item"
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        const pt = toStagePoint(e)
                        if (!pt) return
                        try {
                          e.currentTarget.setPointerCapture(e.pointerId)
                        } catch {
                          // Ignore
                        }
                        setSelectedId(sig.id)
                        gestureRef.current = {
                          mode: 'resize',
                          id: sig.id,
                          pointerId: e.pointerId,
                          startX: pt.x,
                          startY: pt.y,
                          startWidth: sig.width,
                          snapshot: signatures,
                        }
                      }}
                      className="absolute -bottom-3.5 -right-3.5 flex h-8 w-8 cursor-se-resize touch-none items-center justify-center rounded-full border-2 border-white bg-[#091DBD] text-white shadow-md active:scale-110"
                    >
                      <Maximize2 className="h-3.5 w-3.5 rotate-90" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>

          <p className="text-center text-xs text-[#5a5a6a]">
            Drag to move, use the blue corner handle to resize.
          </p>
        </section>

        {/* Right: Signature Panel, Quick Stamps & Export */}
        <aside className="flex flex-col gap-4 lg:sticky lg:top-28 lg:col-span-4">
          {/* Signature Panel Card */}
          <div className="flex flex-col gap-3 rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_20px_rgba(9,29,189,0.06)]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#141413]">
                <PenTool className="h-4 w-4 text-[#091DBD]" />
                Signature Panel
              </h2>
              <button
                type="button"
                onClick={clearDrawPad}
                className="inline-flex h-7 items-center gap-1 rounded-full bg-[#f4f5fb] px-2.5 text-[11px] font-semibold text-[#5a5a6a] transition-colors hover:bg-[#e8eaf6] hover:text-[#141413]"
              >
                <Eraser className="h-3 w-3" />
                Clear Pad
              </button>
            </div>

            {/* High-DPI Drawing Pad */}
            <div className="relative rounded-xl border border-dashed border-[#c7cff2] bg-[#f4f5fb]/70 p-1.5">
              <canvas
                ref={drawCanvasRef}
                onPointerDown={onPadDown}
                onPointerMove={onPadMove}
                onPointerUp={onPadUp}
                onPointerCancel={onPadUp}
                className="aspect-[360/130] w-full cursor-crosshair touch-none rounded-lg bg-white"
                aria-label="Draw your signature"
              />
            </div>

            {/* Collapsible Pen Style Dropdown (Ink Color & Thickness) */}
            <div className="overflow-hidden rounded-xl border border-[#e0e4f8] bg-[#f4f5fb]/45">
              <button
                type="button"
                onClick={() => setPenStyleOpen((v) => !v)}
                aria-expanded={penStyleOpen}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-[#f4f5fb]"
              >
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#091DBD]" />
                  <span className="text-xs font-bold text-[#141413]">Pen Style</span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-[#5a5a6a]">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: INK_HEX[inkColor] }}
                    />
                    {strokeWidth === 'thin' ? 'Thin' : strokeWidth === 'bold' ? 'Bold' : 'Mid'}
                  </span>
                </div>
                <ChevronDown
                  className={cn(
                    'h-4 w-4 text-[#5a5a6a] transition-transform',
                    penStyleOpen && 'rotate-180',
                  )}
                />
              </button>

              {penStyleOpen && (
                <div className="flex items-center justify-between gap-2 border-t border-[#e8eaf6] bg-white px-3 py-2.5">
                  <div className="flex items-center gap-1.5">
                    {(['blue', 'black', 'navy'] as InkColor[]).map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Ink ${c}`}
                        onClick={() => setInkColor(c)}
                        style={{ backgroundColor: INK_HEX[c] }}
                        className={cn(
                          'h-6 w-6 rounded-full border-2 transition-transform',
                          inkColor === c
                            ? 'scale-110 border-[#091DBD] ring-2 ring-[#091DBD]/30'
                            : 'border-white shadow-xs',
                        )}
                      />
                    ))}
                  </div>
                  <div className="flex rounded-full bg-[#f4f5fb] p-0.5">
                    {(
                      [
                        { id: 'thin', label: 'Thin' },
                        { id: 'medium', label: 'Mid' },
                        { id: 'bold', label: 'Bold' },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setStrokeWidth(s.id)}
                        className={cn(
                          'h-7 rounded-full px-2.5 text-[11px] font-semibold transition-colors',
                          strokeWidth === s.id
                            ? 'bg-[#091DBD] text-white'
                            : 'text-[#5a5a6a] hover:text-[#141413]',
                        )}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleUploadSignature(f)
                e.target.value = ''
              }}
            />

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => imageInputRef.current?.click()}
              className="h-9 w-full rounded-full"
            >
              <ImagePlus className="h-4 w-4" />
              Upload Signature Photo
            </Button>

            {/* Active Ready Signature Preview + Place Buttons */}
            {signatureAsset && (
              <div className="space-y-2.5 rounded-xl border border-[#e0e4f8] bg-[#f4f5fb]/70 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-[#016b50]">Signature ready</span>
                  <button
                    type="button"
                    onClick={() => {
                      clearDrawPad()
                      updateSignatureAsset(null)
                    }}
                    className="text-[11px] font-semibold text-red-600 hover:text-red-700"
                  >
                    Remove
                  </button>
                </div>

                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={signatureAsset.dataUrl}
                  alt="Signature preview"
                  className="h-14 w-full rounded-lg border border-[#e0e4f8] bg-white object-contain p-1"
                />

                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!pageSize.width}
                    onClick={() => placeSignatureOnPages(false)}
                    className="h-9 flex-1 rounded-full border-[#091DBD] bg-white font-semibold text-[#091DBD] hover:bg-[#091DBD] hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Place on P{page}
                  </Button>
                  {pdf.numPages > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!pageSize.width}
                      onClick={() => placeSignatureOnPages(true)}
                      className="h-9 rounded-full px-3 text-xs font-semibold"
                      title="Place on all pages"
                    >
                      <CopyPlus className="h-3.5 w-3.5" />
                      All
                    </Button>
                  )}
                </div>

                {/* 1-tap Self Attested + Signature Combo (Vibrant Green Confirm Pill) */}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={!pageSize.width}
                    onClick={() => placeSignWithSelfAttested(false)}
                    className="h-9 flex-1 rounded-full bg-[#029E76] text-xs font-bold text-white shadow-xs hover:bg-[#029E76]/90"
                  >
                    <Stamp className="h-3.5 w-3.5" />
                    Sign + Self Attested (1-Tap)
                  </Button>
                  {pdf.numPages > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!pageSize.width}
                      onClick={() => placeSignWithSelfAttested(true)}
                      className="h-9 rounded-full border-[#029E76] bg-white px-3 text-xs font-bold text-[#016b50] hover:bg-[#029E76] hover:text-white"
                      title="Place Sign + Self Attested on all pages"
                    >
                      <CopyPlus className="h-3.5 w-3.5" />
                      All
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Collapsible Quick Stamps Dropdown: Self Attested + Date / Short Text */}
          <div className="overflow-hidden rounded-2xl border border-[#e0e4f8] bg-white shadow-[0_4px_20px_rgba(9,29,189,0.06)]">
            <button
              type="button"
              onClick={() => setStampsOpen((v) => !v)}
              aria-expanded={stampsOpen}
              className="flex w-full items-center justify-between gap-2 px-4 py-3.5 text-left transition-colors hover:bg-[#f4f5fb]/60"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Stamp className="h-4 w-4 shrink-0 text-[#091DBD]" />
                <span className="text-sm font-bold text-[#141413]">Quick Stamps</span>
                <span className="truncate rounded-full bg-[#f4f5fb] px-2 py-0.5 text-[10px] font-semibold text-[#5a5a6a]">
                  {stampStyle === 'boxed' ? 'Boxed' : 'Plain'} · Date
                </span>
              </div>
              <ChevronDown
                className={cn(
                  'h-4 w-4 shrink-0 text-[#5a5a6a] transition-transform',
                  stampsOpen && 'rotate-180',
                )}
              />
            </button>

            {stampsOpen && (
              <div className="flex flex-col gap-3 border-t border-[#e8eaf6] p-4">
                {/* Stamp Style Switcher: Boxed (sharp square corners) vs Plain (borderless) */}
                <div className="flex items-center justify-between gap-2 rounded-xl bg-[#f4f5fb]/80 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-[#5a5a6a]">Style</span>
                    <span
                      style={{
                        color: INK_HEX[inkColor],
                        borderColor: stampStyle === 'boxed' ? INK_HEX[inkColor] : 'transparent',
                      }}
                      className={cn(
                        'inline-block px-1.5 py-0.5 text-[9px] font-bold tracking-wide',
                        stampStyle === 'boxed' ? 'border-[1.5px] bg-white' : '',
                      )}
                    >
                      SELF ATTESTED
                    </span>
                  </div>
                  <div className="flex rounded-full bg-white p-0.5 shadow-2xs">
                    {(
                      [
                        { id: 'boxed', label: 'Boxed' },
                        { id: 'plain', label: 'Plain' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setStampStyle(opt.id)}
                        className={cn(
                          'h-6 rounded-full px-2.5 text-[11px] font-semibold transition-colors',
                          stampStyle === opt.id
                            ? 'bg-[#091DBD] text-white'
                            : 'text-[#5a5a6a] hover:text-[#141413]',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Self Attested 1-tap stamp */}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => placeSelfAttested(false)}
                    className="h-9 flex-1 rounded-full border-[#091DBD]/40 text-xs font-semibold text-[#091DBD] hover:bg-[#091DBD] hover:text-white"
                  >
                    <Stamp className="h-3.5 w-3.5" />
                    Self Attested
                  </Button>
                  {pdf.numPages > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => placeSelfAttested(true)}
                      className="h-9 rounded-full px-3 text-xs font-semibold"
                      title="Place Self Attested on all pages"
                    >
                      <CopyPlus className="h-3.5 w-3.5" />
                      All
                    </Button>
                  )}
                </div>

                {/* Editable Date / Short Text stamp */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={dateStampText}
                    onChange={(e) => setDateStampText(e.target.value)}
                    placeholder={formatTodayDDMMYYYY()}
                    aria-label="Date or stamp text"
                    className="h-9 min-w-0 flex-1 rounded-full border border-[#e0e4f8] bg-[#f4f5fb]/70 px-3.5 text-xs font-semibold text-[#141413] outline-none focus:border-[#091DBD] focus:bg-white"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => placeDateStamp(false)}
                    className="h-9 shrink-0 rounded-full px-3.5 text-xs font-semibold"
                  >
                    <Calendar className="h-3.5 w-3.5" />
                    Add Date
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Edit & Export Card */}
          <div className="flex flex-col gap-3 rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_20px_rgba(9,29,189,0.06)]">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={undo}
                disabled={history.length === 0}
                className="flex-1"
              >
                <Undo2 className="h-3.5 w-3.5" />
                Undo
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={signatures.length === 0}
                onClick={() => {
                  pushHistory([])
                  setSelectedId(null)
                }}
                className="flex-1 border-red-600/35 text-red-600 hover:bg-red-600 hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear All
              </Button>
            </div>

            {/* Synced Export Size Limit Selector */}
            <div className="flex items-center justify-between gap-2 rounded-xl bg-[#f4f5fb] px-3 py-2">
              <label
                htmlFor="signer-export-size"
                className="text-xs font-semibold text-[#5a5a6a]"
              >
                Max size
              </label>
              <select
                id="signer-export-size"
                value={exportSize}
                onChange={(e) => setExportSize(e.target.value as ExportSize)}
                disabled={exporting}
                className="h-8 rounded-full border border-[#e0e4f8] bg-white px-3 text-xs font-semibold text-[#141413] outline-none focus:border-[#091DBD]"
              >
                {EXPORT_SIZE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {error && <ToolErrorBanner message={error} />}

            {/* Primary Download Signed PDF Button (Single Primary Blue CTA) */}
            <Button
              type="button"
              size="lg"
              disabled={exporting || signatures.length === 0}
              onClick={() => runExport('download')}
              className="h-12 w-full rounded-full text-sm font-bold shadow-[0_6px_20px_rgba(9,29,189,0.22)]"
            >
              {exportAction === 'download' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Creating PDF...
                </>
              ) : (
                <>
                  <Download className="h-4 w-4" />
                  Download Signed PDF
                </>
              )}
            </Button>

            {/* Secondary Print & Share */}
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={exporting || signatures.length === 0}
                onClick={() => runExport('print')}
                className="h-10 rounded-full text-xs font-semibold"
              >
                {exportAction === 'print' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Printer className="h-4 w-4" />
                )}
                Print
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={exporting || signatures.length === 0}
                onClick={() => runExport('share')}
                className="h-10 rounded-full text-xs font-semibold"
              >
                {exportAction === 'share' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Share2 className="h-4 w-4" />
                )}
                Share
              </Button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
