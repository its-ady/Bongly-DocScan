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
  Lock,
  Unlock,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { CropEditor } from '@/components/crop-editor'
import { ArrangeEditor, PAGE_H, PAGE_W, type PlacedImage } from '@/components/arrange-editor'
import { PassportSheetEditor } from '@/components/passport-sheet-editor'
import { useSession } from '@/lib/session-store'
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

interface Props {
  docId: DocId
  initialSide?: 'front' | 'back'
  onExit: () => void
  onScanDoc: (docId: DocId) => void
}

export function Scanner({ docId, initialSide, onExit, onScanDoc }: Props) {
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
    docId === 'others' && (docs.others.images ?? []).length > 0 ? 'arrange' : 'camera',
  )
  const [capturedSrc, setCapturedSrc] = useState<string | null>(null)
  const [enhancedSrc, setEnhancedSrc] = useState<string | null>(null)
  const [enhanced, setEnhanced] = useState(false)
  const [cropQuad, setCropQuad] = useState<Quad | null>(null)
  const [previewSrc, setPreviewSrc] = useState<string | null>(null)
  const [processing, setProcessing] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [flashOn, setFlashOn] = useState(false)
  const [capturedDims, setCapturedDims] = useState<{ width: number; height: number } | null>(null)
  const [arrangedImages, setArrangedImages] = useState<PlacedImage[]>(() =>
    docId === 'others' ? (docs.others.images ?? []) : [],
  )
  // Default Passport Photo to standard 35×45 mm Indian Passport ratio, with
  // independent edge adjustment by default (user can toggle Ratio Lock anytime).
  const [cropPreset, setCropPreset] = useState<CropPreset>(() =>
    docId === 'image-tools' ? CROP_PRESETS[1] : CROP_PRESETS[0],
  )
  const [ratioLocked, setRatioLocked] = useState(false)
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
    if (!stream) return
    try {
      const videoTrack = stream.getVideoTracks()[0]
      if (videoTrack) {
        const capabilities = (videoTrack.getCapabilities?.() ?? {}) as MediaTrackCapabilities & {
          torch?: boolean
        }
        if (capabilities.torch) {
          const constraints: MediaTrackConstraints & {
            advanced?: Array<{ torch?: boolean }>
          } = { advanced: [{ torch: !flashOn }] }
          await videoTrack.applyConstraints(constraints)
          setFlashOn(!flashOn)
        }
      }
    } catch (e) {
      console.error('Flashlight toggle failed:', e)
    }
  }, [flashOn])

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
      setCameraError(null)
      setFlashOn(false)
    } catch {
      setCameraError(t.cameraError)
      setFlashOn(false)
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
        setCropQuad(rotatedQuad)
        liveQuadRef.current = rotatedQuad
      } else {
        const detected = await detectDocumentQuad(rotated)
        setCropQuad(detected)
        liveQuadRef.current = detected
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

  // Straighten (perspective correct) the selected quad and show a preview.
  const processCrop = async () => {
    if (!displaySrc || !liveQuadRef.current) return
    setProcessing(true)
    try {
      const straightened = await warpPerspective(displaySrc, liveQuadRef.current)
      let output = straightened
      if (docId === 'image-tools') {
        if (cropPreset.width && cropPreset.height) {
          const { width: naturalWidth, height: naturalHeight } = await getImageDimensions(straightened)
          const targetRatio = cropPreset.width / cropPreset.height
          const sourceRatio = naturalWidth / naturalHeight
          let sourceWidth = naturalWidth
          let sourceHeight = naturalHeight
          let sourceX = 0
          let sourceY = 0

          // Keep the selected output size without stretching the photo. If
          // perspective correction leaves a tiny ratio difference, trim only
          // the excess edges before scaling to the requested 300 DPI pixels.
          if (sourceRatio > targetRatio) {
            sourceWidth = naturalHeight * targetRatio
            sourceX = (naturalWidth - sourceWidth) / 2
          } else if (sourceRatio < targetRatio) {
            sourceHeight = naturalWidth / targetRatio
            sourceY = (naturalHeight - sourceHeight) / 2
          }

          output = await cropImage(
            straightened,
            { x: sourceX, y: sourceY, width: sourceWidth, height: sourceHeight },
            { width: cropPreset.width, height: cropPreset.height, mimeType: outputFormat.mimeType },
          )
        } else if (outputFormat.mimeType !== 'image/jpeg') {
          const { width, height } = await getImageDimensions(straightened)
          output = await cropImage(straightened, { x: 0, y: 0, width, height }, { mimeType: outputFormat.mimeType })
        }
      }
      setPreviewSrc(output)
      setPhase('preview')
    } catch {
      toast.error('Could not crop the image.')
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
    setDocSide(docId, currentSide, previewSrc)
    const allOtherSidesPresent = config.sides.every(
      (side) => side === currentSide || Boolean(docs[docId]?.[side]),
    )
    const isLastSide = sideIndex >= config.sides.length - 1
    if (isLastSide || (initialSide && allOtherSidesPresent)) {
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

  if (phase === 'passport-sheet' && passportSrc) {
    return (
      <main className="fixed inset-0 z-50 flex flex-col bg-[#f4f5fb]">
        <PassportSheetEditor
          src={passportSrc}
          customerName={customerName}
          initialSpecId={cropPreset.specId ?? '35x45'}
          onBack={() => setPhase('done')}
        />
      </main>
    )
  }

  return (
    <main className="fixed inset-0 z-50 flex flex-col bg-black">
      {/* Header */}
      <header className="flex items-center justify-between px-4 py-3 text-white">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => {
            stopCamera()
            onExit()
          }}
          className="text-white hover:bg-white/10 hover:text-white"
          aria-label="Close scanner"
        >
          <X className="h-6 w-6" />
        </Button>
        <div className="flex min-w-0 flex-1 flex-col items-center text-center">
          <p className="text-sm font-semibold">{t.docNames[docId]}</p>
          {phase !== 'done' && (
            <p className="text-xs text-white/70">{stepText}</p>
          )}
          {phase === 'crop' && docId === 'image-tools' && (
            <div className="mt-3 flex w-full max-w-md items-center gap-2">
              <label className="sr-only" htmlFor="crop-preset">Crop size</label>
              <select
                id="crop-preset"
                value={cropPreset.label}
                onChange={(e) =>
                  handleCropPresetChange(
                    CROP_PRESETS.find((preset) => preset.label === e.target.value) ?? CROP_PRESETS[0],
                  )
                }
                className="min-w-0 flex-1 rounded-full border border-white/20 bg-black/70 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur sm:text-sm"
              >
                {CROP_PRESETS.map((preset) => <option key={preset.label} value={preset.label}>{preset.label}</option>)}
              </select>
              {cropPreset.ratio && (
                <button
                  type="button"
                  onClick={() => {
                    const nextLocked = !ratioLocked
                    setRatioLocked(nextLocked)
                    if (nextLocked && capturedDims) {
                      const base = liveQuadRef.current ?? cropQuad
                      if (base) {
                        const fitted = fitQuadToAspect(
                          base,
                          cropPreset.ratio!,
                          capturedDims.width,
                          capturedDims.height,
                        )
                        setCropQuad(fitted)
                        liveQuadRef.current = fitted
                      }
                    }
                  }}
                  aria-pressed={ratioLocked}
                  title={ratioLocked ? 'Ratio Locked' : 'Free Edges'}
                  className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-semibold backdrop-blur transition-colors ${
                    ratioLocked
                      ? 'border-[#029E76] bg-[#029E76] text-white'
                      : 'border-white/20 bg-black/70 text-white/85 hover:bg-white/15'
                  }`}
                >
                  {ratioLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                  {ratioLocked ? 'Lock' : 'Free'}
                </button>
              )}
              <label className="sr-only" htmlFor="output-format">Output format</label>
              <select
                id="output-format"
                value={outputFormat.label}
                onChange={(e) => setOutputFormat(OUTPUT_FORMATS.find((format) => format.label === e.target.value) ?? OUTPUT_FORMATS[0])}
                className="w-20 rounded-full border border-white/20 bg-black/70 px-3 py-2 text-xs font-semibold text-white backdrop-blur sm:w-24 sm:text-sm"
              >
                {OUTPUT_FORMATS.map((format) => <option key={format.label} value={format.label}>{format.label}</option>)}
              </select>
            </div>
          )}
        </div>
        <div className="w-10" />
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
                {/* Flash button */}
                <button
                  onClick={toggleFlash}
                  className="absolute right-4 top-20 flex h-12 w-12 items-center justify-center rounded-full bg-white/20 text-white hover:bg-white/30 transition-colors"
                  aria-label="Toggle flashlight"
                >
                  <Zap className={`h-6 w-6 ${flashOn ? 'fill-yellow-300 text-yellow-300' : ''}`} />
                </button>
              </>
            )}
          </>
        )}

        {phase === 'crop' && displaySrc && cropQuad && (
          <>
            <CropEditor
              src={displaySrc}
              initialQuad={cropQuad}
              lockedAspectRatio={
                docId === 'image-tools' && ratioLocked ? cropPreset.ratio : undefined
              }
              rectangular={docId === 'image-tools'}
              presetLabel={docId === 'image-tools' && cropPreset.ratio ? cropPreset.label : undefined}
              onChange={(q) => {
                liveQuadRef.current = q
              }}
            />
            {/* Pro crop quick-action toolbar (Auto-Detect, Full Frame, Rotate, Color Enhance) */}
            <div className="absolute right-3 top-3 z-20 flex flex-col gap-2">
              <button
                type="button"
                onClick={autoDetectCrop}
                disabled={processing}
                aria-label="Auto detect edges"
                title="Auto Detect"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur transition-colors hover:bg-[#091DBD] disabled:opacity-50"
              >
                <Scan className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={expandFullCrop}
                disabled={processing}
                aria-label="Select full image"
                title="Full Image"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur transition-colors hover:bg-[#091DBD] disabled:opacity-50"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={rotate}
                disabled={processing}
                aria-label="Rotate 90 degrees"
                title="Rotate 90°"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur transition-colors hover:bg-[#091DBD] disabled:opacity-50"
              >
                <RotateCw className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={toggleEnhance}
                disabled={processing}
                aria-label="Auto color enhance"
                title="Color Enhance"
                aria-pressed={enhanced}
                className={`flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur transition-colors disabled:opacity-50 ${
                  enhanced
                    ? 'border-[#029E76] bg-[#029E76] text-white'
                    : 'border-white/15 bg-black/65 text-white hover:bg-[#091DBD]'
                }`}
              >
                <Sparkles className="h-5 w-5" />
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
          <div className="flex h-full w-full items-center justify-center bg-black p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewSrc}
              alt="Straightened document preview"
              className="max-h-full max-w-full rounded-md object-contain shadow-lg"
            />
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
      <footer className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4">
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
                  className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-white/40 bg-white/10 text-white hover:bg-white/20 disabled:opacity-50 transition-colors"
                >
                  <ImageIcon className="h-7 w-7" />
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
          <div className="mx-auto flex w-full max-w-md flex-col gap-3">
            <p className="text-center text-xs text-white/70">
              {t.cropGuide}
            </p>
            <div className="flex gap-3">
              <Button
                variant="secondary"
                onClick={retake}
                disabled={processing}
                className="h-12 flex-1 rounded-full"
              >
                <RotateCcw className="h-5 w-5" />
                {t.retake}
              </Button>
              <Button
                onClick={processCrop}
                disabled={processing}
                className="h-12 flex-1 rounded-full"
              >
                {processing ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Check className="h-5 w-5" />
                )}
                {docId === 'image-tools' ? 'Crop' : 'Next'}
              </Button>
            </div>
          </div>
        )}

        {phase === 'preview' && (
          <div className="mx-auto flex w-full max-w-md flex-col gap-3">
            <p className="text-center text-xs text-white/70">
              {t.previewGuide}
            </p>
            <div className="flex gap-3">
              <Button
                variant="secondary"
                onClick={editCrop}
                disabled={processing}
                className="h-12 flex-1"
              >
                <RotateCcw className="h-5 w-5" />
                Adjust
              </Button>
              <Button
                onClick={acceptPreview}
                disabled={processing}
                className="h-12 flex-1"
              >
                <Check className="h-5 w-5" />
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
                {t.passportSheet} (A4 / 4×6)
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
