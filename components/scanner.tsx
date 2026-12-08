'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  X,
  Camera,
  RotateCcw,
  Check,
  Loader2,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Download,
  Image as ImageIcon,
  Zap,
  RotateCw,
  Sparkles,
  Grid2x2,
  Printer,
  Share2,
  Maximize2,
  Scan,
  FileSignature,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { CropEditor } from '@/components/crop-editor'
import { ArrangeEditor, PAGE_H, PAGE_W, type PlacedImage } from '@/components/arrange-editor'
import { PassportSheetEditor } from '@/components/passport-sheet-editor'
import { useSession } from '@/lib/session-store'
import { useBackButton } from '@/lib/use-back-button'
import { formatBytes } from '@/lib/i18n'
import {
  warpPerspective,
  detectDocumentQuad,
  rotateImage90,
  enhanceImage,
  cropImage,
  getImageDimensions,
  limitImageSize,
  type Quad,
} from '@/lib/image-utils'
import {
  buildOthersPdf,
  buildSingleDocFile,
  imageFileName,
  pdfFileName,
  prepareImageToolExport,
  printPdfBlob,
  shareFileBlob,
  triggerDownload,
} from '@/lib/pdf-utils'
import { DOC_CONFIGS, getDocConfig, type DocId } from '@/lib/types'

type Phase = 'camera' | 'crop' | 'preview' | 'arrange' | 'passport-sheet' | 'done'
type CropPreset = {
  label: string
  ratio?: number
  width?: number
  height?: number
  specId?: string
}

const CROP_DPI = 300
const mmToPixels = (mm: number) => Math.round((mm / 25.4) * CROP_DPI)

const CROP_PRESETS: CropPreset[] = [
  { label: 'Free Crop' },
  { label: '35 mm × 45 mm', ratio: 35 / 45, width: mmToPixels(35), height: mmToPixels(45), specId: '35x45' },
  { label: '31 mm × 39 mm (20/A5 · 42/A4)', ratio: 31 / 39, width: mmToPixels(31), height: mmToPixels(39), specId: '31x39' },
  { label: '25 mm × 35 mm', ratio: 25 / 35, width: mmToPixels(25), height: mmToPixels(35), specId: '25x35' },
  { label: '35 mm × 35 mm', ratio: 1, width: mmToPixels(35), height: mmToPixels(35), specId: '35x35' },
  { label: '20 mm × 25 mm', ratio: 20 / 25, width: mmToPixels(20), height: mmToPixels(25), specId: '20x25' },
  { label: '50 mm × 70 mm', ratio: 50 / 70, width: mmToPixels(50), height: mmToPixels(70), specId: '50x70' },
  { label: '2 in × 2 in', ratio: 1, width: 2 * CROP_DPI, height: 2 * CROP_DPI, specId: '50x50' },
]

const OUTPUT_FORMATS = [
  { label: 'JPG', mimeType: 'image/jpeg' as const },
  { label: 'PNG', mimeType: 'image/png' as const },
]

function fitQuadToAspect(quad: Quad, ratio: number, maxW: number, maxH: number): Quad {
  const left = Math.min(quad.tl.x, quad.bl.x)
  const right = Math.max(quad.tr.x, quad.br.x)
  const top = Math.min(quad.tl.y, quad.tr.y)
  const bottom = Math.max(quad.bl.y, quad.br.y)
  const cx = (left + right) / 2
  const cy = (top + bottom) / 2

  let w = Math.min(maxW, Math.max(24, right - left))
  let h = w / ratio
  if (h > maxH) {
    h = maxH
    w = h * ratio
  }
  if (w > maxW) {
    w = maxW
    h = w / ratio
  }

  const newLeft = Math.min(Math.max(0, cx - w / 2), maxW - w)
  const newTop = Math.min(Math.max(0, cy - h / 2), maxH - h)
  return {
    tl: { x: newLeft, y: newTop },
    tr: { x: newLeft + w, y: newTop },
    br: { x: newLeft + w, y: newTop + h },
    bl: { x: newLeft, y: newTop + h },
  }
}

export interface InitialRecropConfig {
  src: string
  specId?: string
  returnToSheet?: boolean
}

interface Props {
  docId: DocId
  initialSide?: 'front' | 'back'
  initialRecrop?: InitialRecropConfig
  onExit: () => void
  onScanDoc: (docId: DocId) => void
  onSignPdf?: (file: File) => void
}

export function Scanner({ docId, initialSide, initialRecrop, onExit, onScanDoc, onSignPdf }: Props) {
  const config = getDocConfig(docId)
  const {
    customerName,
    setDocSide,
    setOtherImages,
    docs,
    exportSize,
    autoEnhanceDefault,
    t,
  } = useSession()

  const startSideIdx = initialSide ? Math.max(0, config.sides.indexOf(initialSide)) : 0
  const [sideIndex, setSideIndex] = useState(startSideIdx)
  const [phase, setPhase] = useState<Phase>(() =>
    initialRecrop
      ? 'crop'
      : docId === 'others' && (docs.others.images ?? []).length > 0
        ? 'arrange'
        : 'camera',
  )
  const [capturedSrc, setCapturedSrc] = useState<string | null>(null)
  const [enhancedSrc, setEnhancedSrc] = useState<string | null>(null)
  const [enhanced, setEnhanced] = useState(false)
  const [cropQuad, setCropQuad] = useState<Quad | null>(null)
  const [previewSrc, setPreviewSrc] = useState<string | null>(null)
  const [rawPreviewSrc, setRawPreviewSrc] = useState<string | null>(null)
  const [enhancedPreviewSrc, setEnhancedPreviewSrc] = useState<string | null>(null)
  const [processing, setProcessing] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [flashOn, setFlashOn] = useState(false)
  const [hasTorch, setHasTorch] = useState(false)
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number } | null>(null)
  const [zoomLevel, setZoomLevel] = useState(1)
  const [capturedDims, setCapturedDims] = useState<{ width: number; height: number } | null>(null)
  const [arrangedImages, setArrangedImages] = useState<PlacedImage[]>(() =>
    docId === 'others' ? (docs.others.images ?? []) : [],
  )
  // Default Passport Photo to standard 35×45 mm Indian Passport ratio (or active recrop spec).
  // Every preset locks its aspect ratio automatically; "Free Crop" unlocks free resizing.
  const [cropPreset, setCropPreset] = useState<CropPreset>(() => {
    if (initialRecrop?.specId === 'free') return CROP_PRESETS[0]
    if (initialRecrop?.specId) {
      return CROP_PRESETS.find((p) => p.specId === initialRecrop.specId) ?? CROP_PRESETS[1]
    }
    return docId === 'image-tools' ? CROP_PRESETS[1] : CROP_PRESETS[0]
  })
  const [returnToSheet, setReturnToSheet] = useState<boolean>(
    Boolean(initialRecrop?.returnToSheet),
  )
  const [outputFormat, setOutputFormat] = useState(OUTPUT_FORMATS[0])

  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const liveQuadRef = useRef<Quad | null>(null)

  const currentSide = config.sides[sideIndex]
  // Image currently shown in the crop editor (enhanced version when toggled on).
  const displaySrc = enhanced && enhancedSrc ? enhancedSrc : capturedSrc

  const handleCropPresetChange = (nextPreset: CropPreset) => {
    setCropPreset(nextPreset)
    const baseQuad = liveQuadRef.current ?? cropQuad
    if (nextPreset.ratio && baseQuad && capturedDims && docId === 'image-tools') {
      const next = fitQuadToAspect(
        baseQuad,
        nextPreset.ratio,
        capturedDims.width,
        capturedDims.height,
      )
      setCropQuad(next)
      liveQuadRef.current = next
    }
  }

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
  }, [])

  const toggleFlash = useCallback(async () => {
    const stream = streamRef.current
    if (!stream || !hasTorch) return
    try {
      const videoTrack = stream.getVideoTracks()[0]
      if (videoTrack) {
        const constraints: MediaTrackConstraints & {
          advanced?: Array<{ torch?: boolean }>
        } = { advanced: [{ torch: !flashOn }] }
        await videoTrack.applyConstraints(constraints)
        setFlashOn(!flashOn)
      }
    } catch {
      toast.error('Flash is unavailable on this camera.')
    }
  }, [flashOn, hasTorch])

  const applyZoom = useCallback(
    async (targetZoom: number) => {
      const stream = streamRef.current
      if (!stream || !zoomRange) return
      const clamped = Math.max(zoomRange.min, Math.min(zoomRange.max, targetZoom))
      try {
        const videoTrack = stream.getVideoTracks()[0]
        if (videoTrack) {
          const constraints: MediaTrackConstraints & {
            advanced?: Array<{ zoom?: number }>
          } = { advanced: [{ zoom: clamped }] }
          await videoTrack.applyConstraints(constraints)
          setZoomLevel(clamped)
        }
      } catch {
        // Ignore unsupported zoom steps
      }
    },
    [zoomRange],
  )

  const openCameraStream = useCallback(async () => {
    stopCamera()
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera API unavailable')
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 2560 },
          height: { ideal: 1440 },
        },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => {})
      }

      const videoTrack = stream.getVideoTracks()[0]
      const caps = (videoTrack?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & {
        torch?: boolean
        zoom?: { min?: number; max?: number; step?: number }
      }
      setHasTorch(Boolean(caps.torch))
      if (
        caps.zoom &&
        typeof caps.zoom.min === 'number' &&
        typeof caps.zoom.max === 'number' &&
        caps.zoom.max > caps.zoom.min + 0.15
      ) {
        const min = caps.zoom.min
        const max = caps.zoom.max
        setZoomRange({ min, max })
        setZoomLevel(Math.max(min, Math.min(max, 1)))
      } else {
        setZoomRange(null)
        setZoomLevel(1)
      }

      setCameraError(null)
      setFlashOn(false)
    } catch {
      setCameraError(t.cameraError)
      setFlashOn(false)
      setHasTorch(false)
      setZoomRange(null)
    }
  }, [stopCamera, t.cameraError])

  const startCamera = useCallback(() => {
    setCameraError(null)
    setFlashOn(false)
    void openCameraStream()
  }, [openCameraStream])

  // Manage camera lifecycle based on phase.
  useEffect(() => {
    let active = true
    if (phase === 'camera') {
      void (async () => {
        await openCameraStream()
        if (!active) stopCamera()
      })()
    } else {
      stopCamera()
    }
    return () => {
      active = false
      stopCamera()
    }
  }, [phase, openCameraStream, stopCamera])

  // Load initial image immediately into the Crop phase when opened via Recrop.
  useEffect(() => {
    if (!initialRecrop?.src) return
    let cancelled = false
    const presetRatio =
      initialRecrop.specId === 'free'
        ? undefined
        : (
            (initialRecrop.specId
              ? CROP_PRESETS.find((p) => p.specId === initialRecrop.specId)
              : CROP_PRESETS[1]) ?? CROP_PRESETS[1]
          ).ratio

    ;(async () => {
      try {
        const dims = await getImageDimensions(initialRecrop.src)
        if (cancelled) return
        const full: Quad = {
          tl: { x: 0, y: 0 },
          tr: { x: dims.width, y: 0 },
          br: { x: dims.width, y: dims.height },
          bl: { x: 0, y: dims.height },
        }
        const initial =
          docId === 'image-tools' && presetRatio
            ? fitQuadToAspect(full, presetRatio, dims.width, dims.height)
            : full
        setCapturedSrc(initialRecrop.src)
        setCapturedDims(dims)
        setCropQuad(initial)
        liveQuadRef.current = initial
      } catch {
        if (!cancelled) {
          toast.error('Could not load photo for recropping.')
          setPhase('camera')
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [initialRecrop, docId])

  const capture = async () => {
    const video = videoRef.current
    if (!video || !video.videoWidth) return
    setProcessing(true)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(video, 0, 0)
      const src = canvas.toDataURL('image/jpeg', 1.0)
      const dims = { width: canvas.width, height: canvas.height }
      setCapturedSrc(src)
      setCapturedDims(dims)
      if (autoEnhanceDefault && docId !== 'image-tools') {
        const autoEnhanced = await enhanceImage(src)
        setEnhancedSrc(autoEnhanced)
        setEnhanced(true)
      } else {
        setEnhancedSrc(null)
        setEnhanced(false)
      }
      const detected = await detectDocumentQuad(src)
      const initial =
        docId === 'image-tools' && cropPreset.ratio
          ? fitQuadToAspect(detected, cropPreset.ratio, dims.width, dims.height)
          : detected
      setCropQuad(initial)
      liveQuadRef.current = initial
      setPhase('crop')
    } catch {
      toast.error('Capture failed, please try again.')
    } finally {
      setProcessing(false)
    }
  }

  const retake = () => {
    setCapturedSrc(null)
    setCapturedDims(null)
    setEnhancedSrc(null)
    setEnhanced(false)
    setCropQuad(null)
    liveQuadRef.current = null
    setPreviewSrc(null)
    setRawPreviewSrc(null)
    setEnhancedPreviewSrc(null)
    setPhase('camera')
  }

  // Rotate the working image 90° clockwise while preserving the exact crop
  // selection (rotating all 4 quad corners by 90° CW) and active enhancement.
  const rotate = async () => {
    if (!capturedSrc) return
    setProcessing(true)
    try {
      const oldDims = capturedDims ?? (await getImageDimensions(capturedSrc))
      const oldQuad = liveQuadRef.current ?? cropQuad

      const rotated = await rotateImage90(capturedSrc)
      const rotatedEnhanced =
        enhanced && enhancedSrc ? await rotateImage90(enhancedSrc) : null
      const newDims = { width: oldDims.height, height: oldDims.width }

      setCapturedSrc(rotated)
      setCapturedDims(newDims)
      setEnhancedSrc(rotatedEnhanced)
      if (!rotatedEnhanced) setEnhanced(false)

      if (oldQuad) {
        const rotPt = (p: { x: number; y: number }) => ({
          x: Math.min(Math.max(0, oldDims.height - p.y), newDims.width),
          y: Math.min(Math.max(0, p.x), newDims.height),
        })
        const rotatedQuad: Quad = {
          tl: rotPt(oldQuad.bl),
          tr: rotPt(oldQuad.tl),
          br: rotPt(oldQuad.tr),
          bl: rotPt(oldQuad.br),
        }
        const nextQuad =
          docId === 'image-tools' && cropPreset.ratio
            ? fitQuadToAspect(rotatedQuad, cropPreset.ratio, newDims.width, newDims.height)
            : rotatedQuad
        setCropQuad(nextQuad)
        liveQuadRef.current = nextQuad
      } else {
        const detected = await detectDocumentQuad(rotated)
        const nextQuad =
          docId === 'image-tools' && cropPreset.ratio
            ? fitQuadToAspect(detected, cropPreset.ratio, newDims.width, newDims.height)
            : detected
        setCropQuad(nextQuad)
        liveQuadRef.current = nextQuad
      }
    } catch {
      toast.error('Could not rotate the image.')
    } finally {
      setProcessing(false)
    }
  }

  // Toggle auto-enhance: first tap enhances, second tap reverts to original.
  const toggleEnhance = async () => {
    if (!capturedSrc) return
    if (enhanced) {
      setEnhanced(false)
      return
    }
    setProcessing(true)
    try {
      const src = enhancedSrc ?? (await enhanceImage(capturedSrc))
      setEnhancedSrc(src)
      setEnhanced(true)
    } catch {
      toast.error('Could not enhance the image.')
    } finally {
      setProcessing(false)
    }
  }

  // Expand crop box to 100% of the full image (respecting locked aspect ratio if active).
  const expandFullCrop = () => {
    if (!capturedDims) return
    const full: Quad = {
      tl: { x: 0, y: 0 },
      tr: { x: capturedDims.width, y: 0 },
      br: { x: capturedDims.width, y: capturedDims.height },
      bl: { x: 0, y: capturedDims.height },
    }
    const next =
      docId === 'image-tools' && cropPreset.ratio
        ? fitQuadToAspect(full, cropPreset.ratio, capturedDims.width, capturedDims.height)
        : full
    setCropQuad(next)
    liveQuadRef.current = next
  }

  // Re-run automatic document edge detection on the current image.
  const autoDetectCrop = async () => {
    if (!capturedSrc || !capturedDims) return
    setProcessing(true)
    try {
      const detected = await detectDocumentQuad(capturedSrc)
      const next =
        docId === 'image-tools' && cropPreset.ratio
          ? fitQuadToAspect(detected, cropPreset.ratio, capturedDims.width, capturedDims.height)
          : detected
      setCropQuad(next)
      liveQuadRef.current = next
    } catch {
      toast.error('Auto-detect failed.')
    } finally {
      setProcessing(false)
    }
  }

  const handleGallerySelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target
    const files = Array.from(input.files ?? []).filter(
      (f) => !f.type || f.type.startsWith('image/'),
    )
    if (files.length === 0) {
      if (input.files && input.files.length > 0) {
        toast.error('Please select a valid image file.')
      }
      input.value = ''
      return
    }
    setProcessing(true)
    try {
      const readAsDataUrl = (file: File) =>
        new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result as string)
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(file)
        })

      // Multi-photo batch import directly into Others Docs A4 ArrangeEditor
      if (docId === 'others' && files.length > 1) {
        const imported: PlacedImage[] = []
        for (const file of files.slice(0, 9)) {
          const raw = await readAsDataUrl(file)
          const limited = await limitImageSize(raw, 2400)
          const processed = autoEnhanceDefault ? await enhanceImage(limited) : limited
          const { width, height } = await getImageDimensions(processed)
          imported.push({
            id: crypto.randomUUID(),
            src: processed,
            x: 28,
            y: 28,
            w: width,
            h: height,
          })
        }
        const combined = [...arrangedImages, ...imported]
        const columns = combined.length === 1 ? 1 : combined.length <= 4 ? 2 : 3
        const padding = 28
        const gap = 14
        const cellW = (PAGE_W - padding * 2 - gap * (columns - 1)) / columns
        const rows = Math.ceil(combined.length / columns)
        const cellH = (PAGE_H - padding * 2 - gap * (rows - 1)) / rows
        const gridded = combined.map((item, idx) => {
          const ratio = item.w / Math.max(1, item.h)
          let w = cellW
          let h = w / ratio
          if (h > cellH) {
            h = cellH
            w = h * ratio
          }
          return {
            ...item,
            w,
            h,
            x: padding + (idx % columns) * (cellW + gap) + (cellW - w) / 2,
            y: padding + Math.floor(idx / columns) * (cellH + gap) + (cellH - h) / 2,
          }
        })
        setArrangedImages(gridded)
        setOtherImages(gridded)
        setPhase('arrange')
        toast.success(`Added ${imported.length} photos to A4 layout.`)
        return
      }

      const raw = await readAsDataUrl(files[0])
      const src = await limitImageSize(raw, 3000)
      const dims = await getImageDimensions(src)
      setCapturedSrc(src)
      setCapturedDims(dims)
      if (autoEnhanceDefault && docId !== 'image-tools') {
        const autoEnhanced = await enhanceImage(src)
        setEnhancedSrc(autoEnhanced)
        setEnhanced(true)
      } else {
        setEnhancedSrc(null)
        setEnhanced(false)
      }
      const detected = await detectDocumentQuad(src)
      const initial =
        docId === 'image-tools' && cropPreset.ratio
          ? fitQuadToAspect(detected, cropPreset.ratio, dims.width, dims.height)
          : detected
      setCropQuad(initial)
      liveQuadRef.current = initial
      setPhase('crop')
    } catch {
      toast.error('Could not load the image.')
    } finally {
      setProcessing(false)
      input.value = ''
    }
  }

  const warpAndFormat = async (source: string, quad: Quad): Promise<string> => {
    if (docId === 'image-tools') {
      const minX = Math.max(0, Math.min(quad.tl.x, quad.tr.x, quad.br.x, quad.bl.x))
      const maxX = Math.max(quad.tl.x, quad.tr.x, quad.br.x, quad.bl.x)
      const minY = Math.max(0, Math.min(quad.tl.y, quad.tr.y, quad.br.y, quad.bl.y))
      const maxY = Math.max(quad.tl.y, quad.tr.y, quad.br.y, quad.bl.y)
      const rectW = Math.max(1, maxX - minX)
      const rectH = Math.max(1, maxY - minY)

      if (cropPreset.width && cropPreset.height) {
        return cropImage(
          source,
          { x: minX, y: minY, width: rectW, height: rectH },
          { width: cropPreset.width, height: cropPreset.height, mimeType: outputFormat.mimeType },
        )
      }
      return cropImage(
        source,
        { x: minX, y: minY, width: rectW, height: rectH },
        { mimeType: outputFormat.mimeType },
      )
    }
    return warpPerspective(source, quad)
  }

  // Straighten (perspective correct) the selected quad and show a preview.
  const processCrop = async () => {
    if (!displaySrc || !liveQuadRef.current) return
    setProcessing(true)
    try {
      const output = await warpAndFormat(displaySrc, liveQuadRef.current)
      if (enhanced) {
        setEnhancedPreviewSrc(output)
        setRawPreviewSrc(null)
      } else {
        setRawPreviewSrc(output)
        setEnhancedPreviewSrc(null)
      }
      setPreviewSrc(output)
      setPhase('preview')
    } catch {
      toast.error('Could not crop the image.')
    } finally {
      setProcessing(false)
    }
  }

  // Live Color Enhance toggle directly inside the straightened Preview screen.
  const togglePreviewEnhance = async () => {
    if (!previewSrc || processing) return
    if (enhanced) {
      if (rawPreviewSrc) {
        setEnhanced(false)
        setPreviewSrc(rawPreviewSrc)
        return
      }
      if (!capturedSrc || !liveQuadRef.current) return
      setProcessing(true)
      try {
        const raw = await warpAndFormat(capturedSrc, liveQuadRef.current)
        setRawPreviewSrc(raw)
        setEnhanced(false)
        setPreviewSrc(raw)
      } catch {
        toast.error('Could not switch preview.')
      } finally {
        setProcessing(false)
      }
      return
    }

    if (enhancedPreviewSrc) {
      setEnhanced(true)
      setPreviewSrc(enhancedPreviewSrc)
      return
    }
    setProcessing(true)
    try {
      const enh = await enhanceImage(rawPreviewSrc ?? previewSrc)
      setEnhancedPreviewSrc(enh)
      setEnhanced(true)
      setPreviewSrc(enh)
    } catch {
      toast.error('Could not enhance the image.')
    } finally {
      setProcessing(false)
    }
  }

  // Back to the crop step to re-adjust the corners without losing changes.
  const editCrop = () => {
    if (liveQuadRef.current) {
      setCropQuad(liveQuadRef.current)
    }
    setPreviewSrc(null)
    setRawPreviewSrc(null)
    setEnhancedPreviewSrc(null)
    setPhase('crop')
  }

  // Accept the straightened preview and move on.
  const acceptPreview = () => {
    if (!previewSrc) return
    if (docId === 'others') {
      getImageDimensions(previewSrc)
        .then(({ width: naturalWidth, height: naturalHeight }) => {
          const ratio = naturalWidth / Math.max(1, naturalHeight)
          let w = 260
          let h = w / ratio
          const maxH = PAGE_H - 96
          if (h > maxH) {
            h = maxH
            w = h * ratio
          }
          const maxW = PAGE_W - 64
          if (w > maxW) {
            w = maxW
            h = w / ratio
          }
          const step = (arrangedImages.length % 5) * 24
          const x = Math.min(32 + step, Math.max(0, PAGE_W - w))
          const y = Math.min(32 + step, Math.max(0, PAGE_H - h))
          const next = [
            ...arrangedImages,
            { id: crypto.randomUUID(), src: previewSrc, x, y, w, h },
          ]
          setArrangedImages(next)
          setOtherImages(next)
          setPhase('arrange')
        })
        .catch(() => toast.error('Could not prepare the image.'))
      return
    }
    setDocSide(
      docId,
      currentSide,
      previewSrc,
      docId === 'image-tools'
        ? {
            passportSpecId: cropPreset.specId ?? 'free',
            passportOriginalSrc: capturedSrc ?? undefined,
          }
        : undefined,
    )
    const allOtherSidesPresent = config.sides.every(
      (side) => side === currentSide || Boolean(docs[docId]?.[side]),
    )
    const isLastSide = sideIndex >= config.sides.length - 1
    if (docId === 'image-tools' && returnToSheet) {
      setReturnToSheet(false)
      setPhase('passport-sheet')
    } else if (isLastSide || (initialSide && allOtherSidesPresent)) {
      setPhase('done')
    } else {
      setSideIndex((i) => i + 1)
      setCapturedSrc(null)
      setCapturedDims(null)
      setEnhancedSrc(null)
      setEnhanced(false)
      setCropQuad(null)
      liveQuadRef.current = null
      setPreviewSrc(null)
      setRawPreviewSrc(null)
      setEnhancedPreviewSrc(null)
      setPhase('camera')
    }
  }

  const buildCurrentOutput = async (): Promise<{
    blob: Blob
    filename: string
    notice?: string
  }> => {
    if (docId === 'image-tools') {
      const src = previewSrc ?? docs['image-tools'].front ?? docs['image-tools'].back
      if (!src) throw new Error('No photo found to export.')
      const { blob, outputSrc, usedJpegFallback } = await prepareImageToolExport(
        src,
        exportSize,
        outputFormat.mimeType,
      )
      return {
        blob,
        filename: imageFileName(customerName, outputSrc),
        notice: usedJpegFallback
          ? 'PNG exceeds the target size limit — saved as JPG instead.'
          : undefined,
      }
    }
    if (docId === 'others') {
      const blob = await buildOthersPdf(arrangedImages, exportSize)
      return { blob, filename: pdfFileName(customerName, 'others') }
    }
    return buildSingleDocFile(customerName, docId, docs[docId], exportSize)
  }

  const handleSavePdf = async () => {
    setProcessing(true)
    try {
      const { blob, filename, notice } = await buildCurrentOutput()
      triggerDownload(blob, filename)
      if (notice) toast.message(notice)
      toast.success(
        `${t.docNames[docId]} saved (${formatBytes(blob.size)})`,
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not generate the export.'
      toast.error(message)
    } finally {
      setProcessing(false)
    }
  }

  const handleShareOutput = async () => {
    setProcessing(true)
    try {
      const { blob, filename, notice } = await buildCurrentOutput()
      if (notice) toast.message(notice)
      const outcome = await shareFileBlob(blob, filename, `${customerName} - ${t.docNames[docId]}`)
      if (outcome === 'downloaded') {
        toast.success(`Saved ${filename} (${formatBytes(blob.size)})`)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not share the file.'
      toast.error(message)
    } finally {
      setProcessing(false)
    }
  }

  const handlePrintOutput = async () => {
    setProcessing(true)
    try {
      const { blob, filename } = await buildCurrentOutput()
      const outcome = await printPdfBlob(blob, filename)
      if (outcome === 'downloaded') {
        toast.message('Opened download — print the saved PDF directly.')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not print the PDF.'
      toast.error(message)
    } finally {
      setProcessing(false)
    }
  }

  const handleSignOutput = async () => {
    if (!onSignPdf) return
    setProcessing(true)
    try {
      const { blob, filename, notice } = await buildCurrentOutput()
      if (notice) toast.message(notice)
      const pdfFile = new File([blob], filename, { type: 'application/pdf' })
      stopCamera()
      onSignPdf(pdfFile)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not open PDF for signing.'
      toast.error(message)
    } finally {
      setProcessing(false)
    }
  }

  // Determine the next document for "Scan Next Document".
  const currentDocOrder = DOC_CONFIGS.findIndex((d) => d.id === docId)
  const nextDoc = DOC_CONFIGS[currentDocOrder + 1]

  const sideLabel = currentSide === 'front' ? 'Front' : 'Back'
  const stepText =
    config.sides.length > 1
      ? `${sideLabel} side (${sideIndex + 1}/${config.sides.length})`
      : 'Single side'

  const passportSrc =
    previewSrc ?? docs['image-tools']?.front ?? docs['image-tools']?.back ?? null

  // Hardware/browser Back button steps backward cleanly through Scanner phases
  useBackButton(phase === 'crop', retake)
  useBackButton(phase === 'preview', editCrop)
  useBackButton(phase === 'passport-sheet', () => setPhase('done'))

  const zoomStops = zoomRange
    ? [1, 1.5, 2]
        .filter((z) => z >= zoomRange.min - 0.01 && z <= zoomRange.max + 0.01)
        .map((z) => Math.max(zoomRange.min, Math.min(zoomRange.max, z)))
    : []

  const handleRecropFromSheet = async () => {
    setReturnToSheet(true)
    if (capturedSrc) {
      editCrop()
      return
    }
    const fallbackSrc = docs['image-tools']?.passportOriginalSrc ?? passportSrc
    if (!fallbackSrc) {
      setPhase('camera')
      return
    }
    setProcessing(true)
    try {
      const dims = await getImageDimensions(fallbackSrc)
      const full: Quad = {
        tl: { x: 0, y: 0 },
        tr: { x: dims.width, y: 0 },
        br: { x: dims.width, y: dims.height },
        bl: { x: 0, y: dims.height },
      }
      const next = cropPreset.ratio
        ? fitQuadToAspect(full, cropPreset.ratio, dims.width, dims.height)
        : full
      setCapturedSrc(fallbackSrc)
      setCapturedDims(dims)
      setCropQuad(next)
      liveQuadRef.current = next
      setPreviewSrc(null)
      setRawPreviewSrc(null)
      setEnhancedPreviewSrc(null)
      setPhase('crop')
    } catch {
      toast.error('Could not reopen crop editor.')
    } finally {
      setProcessing(false)
    }
  }

  if (phase === 'passport-sheet' && passportSrc) {
    const lockedSpecId = cropPreset.specId ?? 'free'
    return (
      <main className="fixed inset-0 z-50 flex flex-col bg-[#f4f5fb]">
        <PassportSheetEditor
          key={`${passportSrc}:${lockedSpecId}`}
          src={passportSrc}
          customerName={customerName}
          specId={lockedSpecId}
          onRecrop={() => void handleRecropFromSheet()}
          onBack={() => setPhase('done')}
        />
      </main>
    )
  }

  return (
    <main className="fixed inset-0 z-50 flex flex-col bg-[#0e1018]">
      {/* Studio Header */}
      <header className="border-b border-white/10 bg-[#0e1018]/95 px-3.5 py-2.5 text-white backdrop-blur sm:px-5 sm:py-3">
        <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => {
              stopCamera()
              onExit()
            }}
            className="h-9 w-9 shrink-0 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white"
            aria-label="Close scanner"
          >
            <X className="h-5 w-5" />
          </Button>
          <div className="flex min-w-0 flex-1 flex-col items-center text-center">
            <p className="truncate text-sm font-bold tracking-tight sm:text-base">
              {t.docNames[docId]}
            </p>
            {phase !== 'done' && (
              <p className="text-[11px] font-medium text-white/65">{stepText}</p>
            )}
          </div>
          <div className="w-9 shrink-0" />
        </div>

        {phase === 'crop' && docId === 'image-tools' && (
          <div className="mx-auto mt-2.5 flex w-full max-w-md items-center gap-2">
            <label className="sr-only" htmlFor="crop-preset">
              Crop size
            </label>
            <select
              id="crop-preset"
              value={cropPreset.label}
              onChange={(e) =>
                handleCropPresetChange(
                  CROP_PRESETS.find((preset) => preset.label === e.target.value) ??
                    CROP_PRESETS[0],
                )
              }
              className="h-9 min-w-0 flex-1 rounded-full border border-white/15 bg-[#191d2b] px-3.5 text-xs font-semibold text-white outline-none focus:border-[#091DBD] sm:text-sm"
            >
              {CROP_PRESETS.map((preset) => (
                <option key={preset.label} value={preset.label} className="bg-[#191d2b] text-white">
                  {preset.label}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="output-format">
              Output format
            </label>
            <select
              id="output-format"
              value={outputFormat.label}
              onChange={(e) =>
                setOutputFormat(
                  OUTPUT_FORMATS.find((format) => format.label === e.target.value) ??
                    OUTPUT_FORMATS[0],
                )
              }
              className="h-9 w-20 rounded-full border border-white/15 bg-[#191d2b] px-3 text-xs font-semibold text-white outline-none focus:border-[#091DBD] sm:w-24 sm:text-sm"
            >
              {OUTPUT_FORMATS.map((format) => (
                <option key={format.label} value={format.label} className="bg-[#191d2b] text-white">
                  {format.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </header>

      {/* Body */}
      <div className="relative flex-1 overflow-hidden">
        {phase === 'camera' && (
          <>
            {cameraError ? (
              <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
                <AlertTriangle className="h-10 w-10 text-white/70" />
                <p className="max-w-xs text-pretty text-sm leading-relaxed text-white/80">
                  {cameraError}
                </p>
                <div className="flex w-full max-w-xs flex-col gap-2.5 pt-2">
                  <Button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={processing}
                    className="h-11 w-full rounded-full"
                  >
                    {processing ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <ImageIcon className="h-5 w-5" />
                    )}
                    Upload from Gallery
                  </Button>
                  <Button
                    onClick={startCamera}
                    variant="secondary"
                    disabled={processing}
                    className="h-11 w-full rounded-full"
                  >
                    Try Camera Again
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="h-full w-full object-contain"
                />
                {/* framing guide */}
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                  <div className="aspect-[1.586/1] w-full max-w-md rounded-xl border-2 border-dashed border-white/60" />
                </div>
                <div className="pointer-events-none absolute inset-x-0 top-4 flex justify-center">
                  <span className="rounded-full bg-black/50 px-3 py-1 text-xs text-white">
                    {t.cameraGuide}
                  </span>
                </div>
                {/* Flash button (shown only when camera supports torch) */}
                {hasTorch && (
                  <button
                    type="button"
                    onClick={toggleFlash}
                    className={`absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur transition-colors ${
                      flashOn
                        ? 'border-[#DB7532] bg-[#DB7532] text-white'
                        : 'border-white/20 bg-black/55 text-white hover:bg-white/20'
                    }`}
                    aria-label="Toggle flashlight"
                    aria-pressed={flashOn}
                  >
                    <Zap className="h-5 w-5" />
                  </button>
                )}

                {/* Hardware Zoom pills (1x / 1.5x / 2x) when camera supports zoom */}
                {zoomStops.length > 1 && (
                  <div className="absolute inset-x-0 bottom-4 flex justify-center">
                    <div className="flex items-center gap-1 rounded-full border border-white/15 bg-black/60 p-1 backdrop-blur">
                      {zoomStops.map((stop) => {
                        const active = Math.abs(zoomLevel - stop) < 0.15
                        return (
                          <button
                            key={stop}
                            type="button"
                            onClick={() => void applyZoom(stop)}
                            className={`h-7 min-w-[40px] rounded-full px-2.5 text-xs font-bold tabular-nums transition-colors ${
                              active
                                ? 'bg-[#091DBD] text-white'
                                : 'text-white/80 hover:text-white'
                            }`}
                          >
                            {stop}×
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {phase === 'crop' && (!displaySrc || !cropQuad) && (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-white/80" />
          </div>
        )}

        {phase === 'crop' && displaySrc && cropQuad && (
          <>
            <CropEditor
              src={displaySrc}
              initialQuad={cropQuad}
              lockedAspectRatio={docId === 'image-tools' ? cropPreset.ratio : undefined}
              rectangular={docId === 'image-tools'}
              presetLabel={docId === 'image-tools' && cropPreset.ratio ? cropPreset.label : undefined}
              onChange={(q) => {
                liveQuadRef.current = q
              }}
            />
            {/* Floating Studio Quick-Action Stack (Auto, Full, Rotate, Enhance) */}
            <div className="absolute right-2.5 top-3 z-20 flex flex-col gap-2 rounded-2xl border border-white/10 bg-[#0e1018]/70 p-1.5 backdrop-blur-md sm:right-4">
              <button
                type="button"
                onClick={autoDetectCrop}
                disabled={processing}
                aria-label="Auto detect edges"
                title="Auto Detect"
                className="group flex flex-col items-center gap-0.5 rounded-full px-1 py-1 text-white transition-colors disabled:opacity-50"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/10 transition-colors group-hover:bg-[#091DBD]">
                  <Scan className="h-4 w-4" />
                </span>
                <span className="text-[10px] font-medium text-white/80">Auto</span>
              </button>
              <button
                type="button"
                onClick={expandFullCrop}
                disabled={processing}
                aria-label="Select full image"
                title="Full Image"
                className="group flex flex-col items-center gap-0.5 rounded-full px-1 py-1 text-white transition-colors disabled:opacity-50"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/10 transition-colors group-hover:bg-[#091DBD]">
                  <Maximize2 className="h-4 w-4" />
                </span>
                <span className="text-[10px] font-medium text-white/80">Full</span>
              </button>
              <button
                type="button"
                onClick={rotate}
                disabled={processing}
                aria-label="Rotate 90 degrees"
                title="Rotate 90°"
                className="group flex flex-col items-center gap-0.5 rounded-full px-1 py-1 text-white transition-colors disabled:opacity-50"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/10 transition-colors group-hover:bg-[#091DBD]">
                  <RotateCw className="h-4 w-4" />
                </span>
                <span className="text-[10px] font-medium text-white/80">Rotate</span>
              </button>
              <button
                type="button"
                onClick={toggleEnhance}
                disabled={processing}
                aria-label="Auto color enhance"
                title="Color Enhance"
                aria-pressed={enhanced}
                className="group flex flex-col items-center gap-0.5 rounded-full px-1 py-1 text-white transition-colors disabled:opacity-50"
              >
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
                    enhanced
                      ? 'border-[#029E76] bg-[#029E76] text-white'
                      : 'border-white/15 bg-white/10 text-white group-hover:bg-[#091DBD]'
                  }`}
                >
                  <Sparkles className="h-4 w-4" />
                </span>
                <span
                  className={`text-[10px] font-medium ${
                    enhanced ? 'text-[#4adeb4]' : 'text-white/80'
                  }`}
                >
                  Enhance
                </span>
              </button>
            </div>
          </>
        )}

        {phase === 'arrange' && (
          <ArrangeEditor
            images={arrangedImages}
            onChange={(next) => setArrangedImages(next)}
            onCommit={(next) => setOtherImages(next)}
            onAddPhoto={() => { setCapturedSrc(null); setPreviewSrc(null); setPhase('camera') }}
            onConvert={() => setPhase('done')}
          />
        )}

        {phase === 'preview' && previewSrc && (
          <div className="relative flex h-full w-full items-center justify-center bg-[#0e1018] p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewSrc}
              alt="Straightened document preview"
              className="max-h-full max-w-full rounded-lg object-contain shadow-xl"
            />
            <button
              type="button"
              onClick={() => void togglePreviewEnhance()}
              disabled={processing}
              aria-pressed={enhanced}
              className={`absolute right-4 top-4 inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold backdrop-blur transition-colors disabled:opacity-50 ${
                enhanced
                  ? 'border-[#029E76] bg-[#029E76] text-white'
                  : 'border-white/20 bg-black/65 text-white hover:bg-[#091DBD]'
              }`}
            >
              {processing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {enhanced ? 'Color Enhanced' : 'Color Enhance'}
            </button>
          </div>
        )}

        {phase === 'done' && (
          <div className="flex h-full flex-col items-center justify-center gap-6 px-8 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-accent/20">
              <CheckCircle2 className="h-12 w-12 text-accent" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">
                {t.docNames[docId]} ready
              </h2>
              <p className="mt-1 text-sm text-white/70">
                {docId === 'image-tools'
                  ? `${imageFileName(customerName, previewSrc ?? (outputFormat.mimeType === 'image/png' ? 'data:image/png;,' : 'data:image/jpeg;,'))} is ready.`
                  : `${pdfFileName(customerName, docId)} is ready.`}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Controls */}
      <footer className="border-t border-white/10 bg-[#0e1018]/95 px-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-3.5">
        {phase === 'camera' && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple={docId === 'others'}
              onChange={handleGallerySelect}
              className="hidden"
              aria-label="Select image from gallery"
              disabled={processing}
            />
            {!cameraError && (
              <div className="flex items-center justify-center gap-6">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={processing}
                  aria-label="Select from gallery"
                  className="flex h-15 w-15 items-center justify-center rounded-full border-2 border-white/35 bg-white/10 text-white transition-colors hover:bg-white/20 disabled:opacity-50"
                >
                  <ImageIcon className="h-6 w-6" />
                </button>
                <button
                  onClick={capture}
                  disabled={processing}
                  aria-label="Capture"
                  className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white bg-white/20 p-1 disabled:opacity-50"
                >
                  <span className="flex h-full w-full items-center justify-center rounded-full bg-white text-primary">
                    {processing ? (
                      <Loader2 className="h-7 w-7 animate-spin" />
                    ) : (
                      <Camera className="h-7 w-7" />
                    )}
                  </span>
                </button>
              </div>
            )}
          </>
        )}

        {phase === 'crop' && (
          <div className="mx-auto flex w-full max-w-md flex-col gap-2.5">
            <p className="text-center text-xs text-white/65">
              {t.cropGuide}
            </p>
            <div className="flex gap-3">
              <Button
                variant="secondary"
                onClick={retake}
                disabled={processing}
                className="h-11 flex-1 rounded-full font-semibold"
              >
                <RotateCcw className="h-4 w-4" />
                {t.retake}
              </Button>
              <Button
                onClick={processCrop}
                disabled={processing}
                className="h-11 flex-1 rounded-full font-semibold"
              >
                {processing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                {docId === 'image-tools' ? 'Crop' : 'Next'}
              </Button>
            </div>
          </div>
        )}

        {phase === 'preview' && (
          <div className="mx-auto flex w-full max-w-md flex-col gap-2.5">
            <p className="text-center text-xs text-white/65">
              {t.previewGuide}
            </p>
            <div className="flex gap-3">
              <Button
                variant="secondary"
                onClick={editCrop}
                disabled={processing}
                className="h-11 flex-1 rounded-full font-semibold"
              >
                <RotateCcw className="h-4 w-4" />
                Adjust
              </Button>
              <Button
                onClick={acceptPreview}
                disabled={processing}
                className="h-11 flex-1 rounded-full font-semibold"
              >
                <Check className="h-4 w-4" />
                {sideIndex >= config.sides.length - 1 ? 'Done' : 'Next side'}
              </Button>
            </div>
          </div>
        )}

        {phase === 'done' && (
          <div className="mx-auto flex w-full max-w-md flex-col gap-3">
            {docId === 'image-tools' && passportSrc && (
              <Button
                onClick={() => setPhase('passport-sheet')}
                disabled={processing}
                className="h-12 w-full rounded-full text-base font-semibold"
              >
                <Grid2x2 className="h-5 w-5" />
                {t.passportSheet} (4×6 / A5 / A4)
              </Button>
            )}

            {docId !== 'image-tools' && onSignPdf && (
              <Button
                variant="secondary"
                onClick={handleSignOutput}
                disabled={processing}
                className="h-11 w-full rounded-full bg-white text-sm font-bold text-[#091DBD] hover:bg-white/90"
              >
                <FileSignature className="h-4 w-4" />
                Add Signature &amp; Self Attested
              </Button>
            )}

            <div className="flex gap-2.5">
              {docId !== 'image-tools' && (
                <Button
                  variant="secondary"
                  onClick={handlePrintOutput}
                  disabled={processing}
                  className="h-12 flex-1 rounded-full"
                >
                  <Printer className="h-4 w-4" />
                  {t.print}
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={handleShareOutput}
                disabled={processing}
                className="h-12 flex-1 rounded-full"
              >
                <Share2 className="h-4 w-4" />
                {t.share}
              </Button>
              <Button
                variant="secondary"
                onClick={handleSavePdf}
                disabled={processing}
                className="h-12 flex-[1.4] rounded-full"
              >
                {processing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                {docId === 'image-tools' ? `Save ${outputFormat.label}` : 'Save PDF'}
              </Button>
            </div>

            {nextDoc ? (
              <Button
                onClick={() => onScanDoc(nextDoc.id)}
                className="h-12 w-full rounded-full text-base font-semibold"
              >
                Scan Next: {t.docNames[nextDoc.id]}
                <ArrowRight className="h-5 w-5" />
              </Button>
            ) : null}
            <Button
              variant="ghost"
              onClick={() => {
                stopCamera()
                onExit()
              }}
              className="h-12 w-full rounded-full text-white hover:bg-white/10 hover:text-white"
            >
              Back to Dashboard
            </Button>
          </div>
        )}
      </footer>
    </main>
  )
}
