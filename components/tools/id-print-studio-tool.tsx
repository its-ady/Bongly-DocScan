'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  FilePlus2,
  Layers,
  Loader2,
  Lock,
  Plus,
  RotateCw,
  Scissors,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  UserSquare2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { CropEditor } from '@/components/crop-editor'
import { CropToolbar } from '@/components/crop-toolbar'
import { FolderTabHeader } from '@/components/ui/folder-tab'
import {
  FileDropZone,
  PdfExportActions,
  PdfPasswordCard,
  ToolErrorBanner,
  prefixedToolFilename,
  type PdfExportActionType,
} from '@/components/tools/tool-shared'
import { isPdfFile, readFileAsDataUrl } from '@/lib/file-utils'
import {
  detectDocumentQuad,
  enhanceImage,
  fullImageQuad,
  getImageDimensions,
  limitImageSize,
  rotateImage90,
  rotateQuad90Cw,
  type Quad,
} from '@/lib/image-utils'
import { rotateQuadBox90InPlace } from '@/lib/crop-quad-math'
import {
  DOC_PRESETS,
  PRINT_PAPERS,
  DEFAULT_PAIR_GAP_MM,
  SAFE_MARGIN_MM,
  TOP_MARGIN_MM,
  computeFreeSpaceMm,
  computeInitialCropRectPx,
  computeItemOverflowMm,
  findNextSlotMm,
  getDocPreset,
  getItemBoxMm,
  getPaperDimensionsMm,
  getPaperSpec,
  getRecommendedPaper,
  repackItemsOnPaper,
  type DocPresetId,
  type PairArrangement,
  type PaperOrientation,
  type PrintPaperId,
  type SheetItem,
} from '@/lib/id-print-layout'
import {
  buildIdPrintSheetPdf,
  cropLockedCard300Dpi,
  renderPdfPageUltraSharp,
} from '@/lib/id-print-engine'
import {
  closePdf,
  friendlyPdfError,
  isPasswordPdfError,
  openPdf,
} from '@/lib/pdfjs'
import { formatBytes } from '@/lib/i18n'
import { hasEmbeddedPdfSignatureBytes } from '@/lib/pdf-sig-detect'
import {
  prefetchPdfLib,
  prefetchSignatureEngine,
  scheduleIdle,
} from '@/lib/prefetch-modules'
import { printPdfBlob, shareFileBlob, triggerDownload } from '@/lib/pdf-utils'
import { isImageFile, releaseCanvas } from '@/lib/tool-image-engine'
import type { PrintImportPayload } from '@/components/app-shell'
import { cn, createSafeId } from '@/lib/utils'

interface Props {
  customerName?: string
  initialImport?: PrintImportPayload
}

type StudioStage = 'crop' | 'sheet'

const PASSPORT_COPY_OPTIONS = [1, 2, 4, 6, 8] as const

function makeRulerTicks(totalMm: number): number[] {
  const step = totalMm <= 160 ? 20 : 30
  const ticks: number[] = []
  for (let v = 0; v <= totalMm; v += step) {
    ticks.push(v)
  }
  if (ticks[ticks.length - 1] < totalMm - 8) {
    ticks.push(Math.round(totalMm))
  }
  return ticks
}

export function IdPrintStudioTool({ customerName, initialImport }: Props) {
  const [stage, setStage] = useState<StudioStage>('crop')

  // Source document state (PDF or image)
  const [sourceName, setSourceName] = useState<string>('')
  const [pdfBuffer, setPdfBuffer] = useState<ArrayBuffer | null>(null)
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null)
  const [pageCount, setPageCount] = useState(1)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSrc, setPageSrc] = useState<string | null>(null)
  const [pageDims, setPageDims] = useState<{ width: number; height: number } | null>(null)
  const [loadingSource, setLoadingSource] = useState(false)
  const [sourceError, setSourceError] = useState<string | null>(null)

  // In-place digital signature verification (0% overhead on images / unsigned PDFs)
  const [hasPdfSignature, setHasPdfSignature] = useState(false)
  const [sigVerifying, setSigVerifying] = useState(false)
  const [sigApplied, setSigApplied] = useState(false)
  const [sigVerifiedLabel, setSigVerifiedLabel] = useState<string | null>(null)
  const rawPageSrcRef = useRef<string | null>(null)
  const appliedImportTokenRef = useRef<number | null>(null)

  // Password prompt for encrypted government PDFs (e-Aadhaar, e-PAN, etc.)
  const [passwordNeeded, setPasswordNeeded] = useState(false)
  const [passwordError, setPasswordError] = useState<string | null>(null)

  // Step 1 Locked Output Size + Free 4-Corner Perspective Crop state
  const [presetId, setPresetId] = useState<DocPresetId>('standard-id')
  const [dualSide, setDualSide] = useState<boolean>(true)
  const [boxRotated, setBoxRotated] = useState<boolean>(false)
  const [activeSide, setActiveSide] = useState<'front' | 'back'>('front')
  const [pendingFrontSrc, setPendingFrontSrc] = useState<string | null>(null)
  const [passportCopies, setPassportCopies] = useState<number>(4)
  const [enhancedPageSrc, setEnhancedPageSrc] = useState<string | null>(null)
  const [enhanced, setEnhanced] = useState<boolean>(false)
  const [actionBusy, setActionBusy] = useState<boolean>(false)
  const [cropQuad, setCropQuad] = useState<Quad | null>(null)
  const liveQuadRef = useRef<Quad | null>(null)
  const [croppingBusy, setCroppingBusy] = useState(false)

  // Step 2 Print Sheet state (4 papers only, NO Legal)
  const [paperId, setPaperId] = useState<PrintPaperId>('a4')
  const [orientation, setOrientation] = useState<PaperOrientation>('portrait')
  const [defaultPairLayout, setDefaultPairLayout] = useState<PairArrangement>('side-by-side')
  const [blackBorder, setBlackBorder] = useState<boolean>(true)
  const [cutMarks, setCutMarks] = useState<boolean>(true)
  const [items, setItems] = useState<SheetItem[]>([])
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const [exportBusy, setExportBusy] = useState<PdfExportActionType | null>(null)

  // Sheet stage drag-to-reposition refs
  const paperElRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    itemId: string
    startClientX: number
    startClientY: number
    origXMm: number
    origYMm: number
    pxPerMm: number
  } | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)

  // Warm pdf-lib in background during idle time & clean up pdf.js worker on unmount
  useEffect(() => {
    const cancelIdle = scheduleIdle(() => {
      prefetchPdfLib()
    }, 1100)
    return () => {
      cancelIdle()
      void closePdf(pdfDocRef.current)
      pdfDocRef.current = null
    }
  }, [])

  const activePreset = getDocPreset(presetId)
  const paperDims = getPaperDimensionsMm(paperId, orientation)
  const paperSpec = getPaperSpec(paperId)
  const displayPageSrc = enhanced && enhancedPageSrc ? enhancedPageSrc : pageSrc

  const resetCropBox = useCallback(
    (
      dims: { width: number; height: number },
      nextPresetId: DocPresetId,
      nextDual: boolean,
      nextBoxRotated = false,
    ) => {
      const rect = computeInitialCropRectPx(
        dims.width,
        dims.height,
        nextPresetId,
        nextDual,
        nextBoxRotated,
      )
      const q: Quad = {
        tl: { x: rect.x, y: rect.y },
        tr: { x: rect.x + rect.width, y: rect.y },
        br: { x: rect.x + rect.width, y: rect.y + rect.height },
        bl: { x: rect.x, y: rect.y + rect.height },
      }
      setCropQuad(q)
      liveQuadRef.current = q
    },
    [],
  )

  const renderPageNumber = useCallback(
    async (
      doc: PDFDocumentProxy,
      pageNum: number,
      targetPreset: DocPresetId,
      targetDual: boolean,
    ) => {
      setLoadingSource(true)
      setSourceError(null)
      try {
        const rendered = await renderPdfPageUltraSharp(doc, pageNum)
        setCurrentPage(pageNum)
        rawPageSrcRef.current = rendered.src
        setPageSrc(rendered.src)
        setSigApplied(false)
        setEnhancedPageSrc(null)
        setEnhanced(false)
        setBoxRotated(false)
        setPageDims({ width: rendered.width, height: rendered.height })
        resetCropBox(
          { width: rendered.width, height: rendered.height },
          targetPreset,
          targetDual,
          false,
        )
      } catch (err) {
        setSourceError(friendlyPdfError(err))
      } finally {
        setLoadingSource(false)
      }
    },
    [resetCropBox],
  )

  const openPdfBufferWithPassword = useCallback(
    async (
      buffer: ArrayBuffer,
      password?: string,
      overridePreset?: DocPresetId,
      overrideDual?: boolean,
    ) => {
      setLoadingSource(true)
      setPasswordError(null)
      setSourceError(null)
      try {
        const doc = await openPdf(buffer, password)
        await closePdf(pdfDocRef.current)
        pdfDocRef.current = doc
        setPageCount(doc.numPages)
        setPasswordNeeded(false)
        await renderPageNumber(
          doc,
          1,
          overridePreset ?? presetId,
          overrideDual ?? dualSide,
        )
      } catch (err) {
        if (isPasswordPdfError(err)) {
          setPasswordNeeded(true)
          setPasswordError(
            password
              ? 'Incorrect password. Please try again.'
              : null,
          )
        } else {
          setSourceError(friendlyPdfError(err))
        }
        setLoadingSource(false)
      }
    },
    [dualSide, presetId, renderPageNumber],
  )

  const openFileInCrop = useCallback(
    async (file: File, overridePresetId?: DocPresetId) => {
      setStage('crop')
      setSourceError(null)
      setPasswordError(null)
      setPasswordNeeded(false)
      setPendingFrontSrc(null)
      setActiveSide('front')
      setBoxRotated(false)
      setSourceName(file.name)
      setHasPdfSignature(false)
      setSigApplied(false)
      setSigVerifiedLabel(null)
      rawPageSrcRef.current = null

      let targetPreset = presetId
      let targetDual = dualSide
      if (overridePresetId) {
        const spec = getDocPreset(overridePresetId)
        targetPreset = overridePresetId
        targetDual = spec.defaultDualSide
        setPresetId(targetPreset)
        setDualSide(targetDual)
      }

      if (isPdfFile(file)) {
        try {
          const buf = await file.arrayBuffer()
          setPdfBuffer(buf)
          const hasSig = hasEmbeddedPdfSignatureBytes(buf)
          setHasPdfSignature(hasSig)
          if (hasSig) {
            // Silently warm crypto verifier while PDF renders / user unlocks password
            prefetchSignatureEngine()
          }
          await openPdfBufferWithPassword(buf, undefined, targetPreset, targetDual)
        } catch (err) {
          setSourceError(friendlyPdfError(err))
        }
        return
      }

      if (!isImageFile(file)) {
        setSourceError('Please select a PDF or image file (JPG / PNG / WebP).')
        return
      }

      setLoadingSource(true)
      try {
        await closePdf(pdfDocRef.current)
        pdfDocRef.current = null
        setPdfBuffer(null)
        setPageCount(1)
        setCurrentPage(1)

        const raw = await readFileAsDataUrl(file)
        const limited = await limitImageSize(raw, 2800)
        const dims = await getImageDimensions(limited)
        rawPageSrcRef.current = limited
        setPageSrc(limited)
        setEnhancedPageSrc(null)
        setEnhanced(false)
        setPageDims(dims)
        resetCropBox(dims, targetPreset, targetDual)
      } catch {
        setSourceError('Could not load this image. Please try another file.')
      } finally {
        setLoadingSource(false)
      }
    },
    [dualSide, openPdfBufferWithPassword, presetId, resetCropBox],
  )

  const handleSelectFiles = async (fileList: FileList) => {
    const file = fileList[0]
    if (!file) return
    await openFileInCrop(file)
  }

  // Handle verified PDF handed off from Verify Signature -> Crop in Print Studio
  useEffect(() => {
    if (!initialImport) return
    if (appliedImportTokenRef.current === initialImport.token) return
    appliedImportTokenRef.current = initialImport.token
    void openFileInCrop(initialImport.file, initialImport.presetId)
  }, [initialImport, openFileInCrop])

  /**
   * Verifies the PDF's embedded digital signature in-place inside Print Studio
   * and composites the exact Adobe Reader "Signature valid" green tick directly
   * onto the 300-DPI crop image (original PDF bytes remain untouched).
   */
  const handleVerifySignatureInStudio = useCallback(async () => {
    const doc = pdfDocRef.current
    const baseSrc = rawPageSrcRef.current ?? pageSrc
    if (!pdfBuffer || !doc || !baseSrc || !pageDims) return

    setSigVerifying(true)
    try {
      const [{ verifyPdfSignatures }, { computeAdobeStampAspect, renderAdobeVerifiedSignatureDataUrl }] =
        await Promise.all([
          import('@/lib/pdf-signature-verify'),
          import('@/lib/adobe-signature-stamp'),
        ])

      const report = verifyPdfSignatures(pdfBuffer)
      const validSig = report.signatures.find((s) => s.integrityValid)
      if (!validSig) {
        toast.error(
          report.overallStatus === 'tampered'
            ? 'Signature invalid — this PDF was modified after signing.'
            : 'No valid digital signature found in this PDF.',
        )
        return
      }

      // Locate exact signature widget bounding box on current page (works for encrypted PDFs too)
      const page = await doc.getPage(currentPage)
      const vp = page.getViewport({ scale: 1 })
      let widgetRect = report.widgetRect
      try {
        const annots = (await page.getAnnotations()) as {
          subtype?: string
          fieldType?: string
          fieldName?: string
          rect?: number[]
        }[]
        const sigAnnot = annots.find(
          (a) =>
            a.subtype === 'Widget' &&
            (a.fieldType === 'Sig' || (a.fieldName && /sig/i.test(a.fieldName))) &&
            Array.isArray(a.rect) &&
            a.rect.length === 4,
        )
        if (sigAnnot?.rect) {
          const [rx1, ry1, rx2, ry2] = sigAnnot.rect
          if (Math.abs(rx2 - rx1) >= 20 && Math.abs(ry2 - ry1) >= 12) {
            widgetRect = {
              x1: Math.min(rx1, rx2),
              y1: Math.min(ry1, ry2),
              x2: Math.max(rx1, rx2),
              y2: Math.max(ry1, ry2),
            }
          }
        }
      } finally {
        page.cleanup()
      }

      const aspect = computeAdobeStampAspect(widgetRect)
      const stampUrl = renderAdobeVerifiedSignatureDataUrl({
        signature: validSig,
        solidWhiteBg: true,
        mode: 'adobe',
        aspectRatio: aspect,
      })

      const loadImg = (src: string) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = reject
          img.src = src
        })

      const [pageImg, stampImg] = await Promise.all([loadImg(baseSrc), loadImg(stampUrl)])
      const canvas = document.createElement('canvas')
      canvas.width = pageImg.naturalWidth
      canvas.height = pageImg.naturalHeight
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(pageImg, 0, 0)

      // Map PDF widget points (bottom-left origin) -> rendered 300-DPI canvas pixels (top-left origin)
      const bleedX = 1.5 / Math.max(1, vp.width)
      const bleedY = 1.5 / Math.max(1, vp.height)
      const xPct = widgetRect
        ? Math.max(0.01, widgetRect.x1 / vp.width - bleedX)
        : 0.56
      const wPct = widgetRect
        ? Math.min(0.62, (widgetRect.x2 - widgetRect.x1) / vp.width + bleedX * 2)
        : 0.34
      const drawW = canvas.width * wPct
      const drawH = drawW * aspect
      const drawX = canvas.width * xPct
      const drawY = widgetRect
        ? Math.max(0, (1 - widgetRect.y2 / vp.height - bleedY) * canvas.height)
        : canvas.height * 0.72

      ctx.drawImage(stampImg, drawX, drawY, drawW, drawH)
      const compositedSrc = canvas.toDataURL('image/png')
      releaseCanvas(canvas)

      setPageSrc(compositedSrc)
      setEnhancedPageSrc(null)
      setEnhanced(false)
      setSigApplied(true)
      setSigVerifiedLabel(
        validSig.trustedRootName
          ? `${validSig.trustedRootName} Root`
          : validSig.authorityLabel ?? 'Signature Valid',
      )
      toast.success('Signature verified — green tick applied.')
    } catch (err) {
      toast.error(friendlyPdfError(err))
    } finally {
      setSigVerifying(false)
    }
  }, [currentPage, pageDims, pageSrc, pdfBuffer])

  const handleRevertSignatureInStudio = useCallback(() => {
    if (!rawPageSrcRef.current) return
    setPageSrc(rawPageSrcRef.current)
    setEnhancedPageSrc(null)
    setEnhanced(false)
    setSigApplied(false)
  }, [])

  const handleSelectPreset = (nextId: DocPresetId) => {
    const spec = getDocPreset(nextId)
    const nextDual = spec.defaultDualSide
    setPresetId(nextId)
    setDualSide(nextDual)
    setBoxRotated(false)
    setActiveSide('front')
    setPendingFrontSrc(null)
    if (pageDims) {
      resetCropBox(pageDims, nextId, nextDual, false)
    }
  }

  const handleToggleDualSide = (nextDual: boolean) => {
    if (!activePreset.supportsDualSide) return
    setDualSide(nextDual)
    setActiveSide('front')
    setPendingFrontSrc(null)
    if (pageDims) {
      resetCropBox(pageDims, presetId, nextDual, boxRotated)
    }
  }

  const handleToggleRotateBox = () => {
    if (!pageDims) return
    const next = !boxRotated
    setBoxRotated(next)
    const base = liveQuadRef.current ?? cropQuad
    if (base) {
      const rotated = rotateQuadBox90InPlace(base, pageDims.width, pageDims.height)
      setCropQuad(rotated)
      liveQuadRef.current = rotated
    } else {
      resetCropBox(pageDims, presetId, dualSide, next)
    }
  }

  const handleAutoDetectCrop = async () => {
    if (!pageSrc || actionBusy || loadingSource) return
    setActionBusy(true)
    try {
      const detected = await detectDocumentQuad(pageSrc)
      setCropQuad(detected)
      liveQuadRef.current = detected
    } catch {
      toast.error('Auto-detect failed.')
    } finally {
      setActionBusy(false)
    }
  }

  const handleFullImageCrop = () => {
    if (!pageDims) return
    const full = fullImageQuad(pageDims.width, pageDims.height)
    setCropQuad(full)
    liveQuadRef.current = full
  }

  const handleRotateSourcePage = async () => {
    if (!pageSrc || loadingSource || actionBusy) return
    setActionBusy(true)
    try {
      const oldDims = pageDims ?? (await getImageDimensions(pageSrc))
      const oldQuad = liveQuadRef.current ?? cropQuad

      const rotatedSrc = await rotateImage90(pageSrc, 'image/png')
      const rotatedEnhanced =
        enhanced && enhancedPageSrc ? await rotateImage90(enhancedPageSrc, 'image/png') : null
      const newDims = { width: oldDims.height, height: oldDims.width }

      setPageSrc(rotatedSrc)
      setEnhancedPageSrc(rotatedEnhanced)
      if (!rotatedEnhanced) setEnhanced(false)
      setPageDims(newDims)

      if (oldQuad) {
        const rotatedQuad = rotateQuad90Cw(oldQuad, oldDims.width, oldDims.height)
        setCropQuad(rotatedQuad)
        liveQuadRef.current = rotatedQuad
      } else {
        resetCropBox(newDims, presetId, dualSide)
      }
    } catch {
      toast.error('Could not rotate page.')
    } finally {
      setActionBusy(false)
    }
  }

  const handleToggleEnhance = async () => {
    if (!pageSrc || actionBusy || loadingSource) return
    if (enhanced) {
      setEnhanced(false)
      return
    }
    setActionBusy(true)
    try {
      const src = enhancedPageSrc ?? (await enhanceImage(pageSrc))
      setEnhancedPageSrc(src)
      setEnhanced(true)
    } catch {
      toast.error('Could not enhance the image.')
    } finally {
      setActionBusy(false)
    }
  }

  const addCroppedItemToSheet = useCallback(
    (frontSrc: string, backSrc?: string) => {
      const preset = getDocPreset(presetId)
      const copiesToAdd = presetId === 'passport-photo' ? Math.max(1, passportCopies) : 1
      const effSplitW = boxRotated ? preset.splitHeightMm : preset.splitWidthMm
      const effSplitH = boxRotated ? preset.splitWidthMm : preset.splitHeightMm
      const pairSideBySideW = effSplitW * 2 + DEFAULT_PAIR_GAP_MM
      const pairTopBottomH = effSplitH * 2 + DEFAULT_PAIR_GAP_MM
      // On narrower papers (like 4x6 portrait or A5 portrait), default a dual-side pair to top-bottom if it fits better!
      const pairArrangement: PairArrangement =
        backSrc &&
        paperDims.widthMm < pairSideBySideW + 4 &&
        paperDims.heightMm >= pairTopBottomH + 4
          ? 'top-bottom'
          : defaultPairLayout

      const baseCount = items.filter((it) => it.presetId === presetId).length
      const nextItems = [...items]
      const added: SheetItem[] = []
      let allFit = true

      for (let i = 0; i < copiesToAdd; i++) {
        const draft: SheetItem = {
          id: createSafeId('sheet'),
          presetId,
          label: `${preset.shortLabel} #${baseCount + i + 1}`,
          frontSrc,
          backSrc,
          pairArrangement,
          pairGapMm: DEFAULT_PAIR_GAP_MM,
          xMm: SAFE_MARGIN_MM,
          yMm: TOP_MARGIN_MM,
          swappedMm: boxRotated || undefined,
          rotated: false,
        }
        const box = getItemBoxMm(draft)
        const slot = findNextSlotMm(
          nextItems,
          box.widthMm,
          box.heightMm,
          paperDims.widthMm,
          paperDims.heightMm,
        )
        if (!slot.fitsInsidePaper) allFit = false
        const placed: SheetItem = {
          ...draft,
          xMm: slot.xMm,
          yMm: slot.yMm,
        }
        nextItems.push(placed)
        added.push(placed)
      }

      setItems(nextItems)
      if (added.length > 0) setSelectedItemId(added[added.length - 1].id)
      setPendingFrontSrc(null)
      setActiveSide('front')
      setStage('sheet')
      window.scrollTo({ top: 0, behavior: 'smooth' })

      const addedLabel =
        added.length > 1
          ? `${added.length} × ${preset.shortLabel} (${boxRotated ? '45×35' : '35×45'} mm)`
          : added[0]?.label ?? preset.shortLabel

      if (allFit) {
        toast.success(`Added ${addedLabel} at exact locked size.`)
      } else {
        toast.warning(
          `${addedLabel} exceeds ${paperSpec.shortLabel} — check red cut-off preview.`,
        )
      }
    },
    [
      boxRotated,
      defaultPairLayout,
      items,
      paperDims.heightMm,
      paperDims.widthMm,
      paperSpec.shortLabel,
      passportCopies,
      presetId,
    ],
  )

  const handleCropAction = async () => {
    if (!displayPageSrc || !liveQuadRef.current) return
    setCroppingBusy(true)
    try {
      const cropped = await cropLockedCard300Dpi(
        displayPageSrc,
        liveQuadRef.current,
        presetId,
        dualSide,
        boxRotated,
      )

      if (dualSide && activePreset.supportsDualSide && activeSide === 'front') {
        setPendingFrontSrc(cropped)
        setActiveSide('back')
        toast.success('Front cropped & straightened! Now drag the 4 corners over the Back side.')
        return
      }

      if (dualSide && activePreset.supportsDualSide && activeSide === 'back' && pendingFrontSrc) {
        addCroppedItemToSheet(pendingFrontSrc, cropped)
        return
      }

      addCroppedItemToSheet(cropped)
    } catch {
      toast.error('Could not crop the selected area. Please try again.')
    } finally {
      setCroppingBusy(false)
    }
  }

  const handleChangePaper = (nextPaperId: PrintPaperId, nextOrientation = orientation) => {
    setPaperId(nextPaperId)
    setOrientation(nextOrientation)
    const nextDims = getPaperDimensionsMm(nextPaperId, nextOrientation)
    setItems((prev) => repackItemsOnPaper(prev, nextDims.widthMm, nextDims.heightMm))
  }

  const handleToggleOrientation = (nextOri: PaperOrientation) => {
    handleChangePaper(paperId, nextOri)
  }

  const handleChangePairLayout = (nextLayout: PairArrangement) => {
    setDefaultPairLayout(nextLayout)
    setItems((prev) => {
      const updated = prev.map((it) =>
        it.backSrc ? { ...it, pairArrangement: nextLayout } : it,
      )
      return repackItemsOnPaper(updated, paperDims.widthMm, paperDims.heightMm)
    })
  }

  const handleRotateItem = (id: string) => {
    setItems((prev) => {
      const updated = prev.map((it) =>
        it.id === id ? { ...it, rotated: !it.rotated } : it,
      )
      return repackItemsOnPaper(updated, paperDims.widthMm, paperDims.heightMm)
    })
  }

  const handleDuplicateItem = (id: string) => {
    const source = items.find((it) => it.id === id)
    if (!source) return
    const box = getItemBoxMm(source)
    const slot = findNextSlotMm(items, box.widthMm, box.heightMm, paperDims.widthMm, paperDims.heightMm)
    const copy: SheetItem = {
      ...source,
      id: createSafeId('sheet'),
      label: `${source.label} (Copy)`,
      xMm: slot.xMm,
      yMm: slot.yMm,
    }
    setItems((prev) => [...prev, copy])
    setSelectedItemId(copy.id)
    if (!slot.fitsInsidePaper) {
      toast.warning(`Copy exceeds ${paperSpec.shortLabel} — check red cut-off preview.`)
    }
  }

  const handleDeleteItem = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id))
    if (selectedItemId === id) setSelectedItemId(null)
  }

  // Dragging items on the true-scale 1:1 mm paper canvas
  const handleItemPointerDown = (e: React.PointerEvent, item: SheetItem) => {
    if (!paperElRef.current) return
    e.stopPropagation()
    const rect = paperElRef.current.getBoundingClientRect()
    const pxPerMm = rect.width / Math.max(1, paperDims.widthMm)
    setSelectedItemId(item.id)
    dragRef.current = {
      itemId: item.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origXMm: item.xMm,
      origYMm: item.yMm,
      pxPerMm,
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  const handleItemPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag) return
    const dxMm = (e.clientX - drag.startClientX) / drag.pxPerMm
    const dyMm = (e.clientY - drag.startClientY) / drag.pxPerMm
    const nextX = Math.max(0, Math.round((drag.origXMm + dxMm) * 2) / 2)
    const nextY = Math.max(0, Math.round((drag.origYMm + dyMm) * 2) / 2)
    setItems((prev) =>
      prev.map((it) => (it.id === drag.itemId ? { ...it, xMm: nextX, yMm: nextY } : it)),
    )
  }

  const handleItemPointerUp = () => {
    dragRef.current = null
  }

  // Live overflow analysis & free space calculation
  const itemOverflows = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeItemOverflowMm>>()
    for (const item of items) {
      map.set(item.id, computeItemOverflowMm(item, paperDims.widthMm, paperDims.heightMm))
    }
    return map
  }, [items, paperDims.widthMm, paperDims.heightMm])

  const overflowingItems = useMemo(
    () => items.filter((it) => itemOverflows.get(it.id)?.isOverflowing),
    [items, itemOverflows],
  )

  const recommendation = useMemo(
    () =>
      overflowingItems.length > 0
        ? getRecommendedPaper(items, paperId, orientation)
        : null,
    [items, orientation, overflowingItems.length, paperId],
  )

  const freeSpace = useMemo(
    () =>
      overflowingItems.length === 0
        ? computeFreeSpaceMm(items, paperDims.widthMm, paperDims.heightMm)
        : null,
    [items, overflowingItems.length, paperDims.heightMm, paperDims.widthMm],
  )

  const hasAnyDualSide = useMemo(() => items.some((it) => Boolean(it.backSrc)), [items])

  // Compute virtual stage bounds so overflowing cards stay 100% visible outside the paper!
  const stageBoundsMm = useMemo(() => {
    let maxRight = paperDims.widthMm
    let maxBottom = paperDims.heightMm
    for (const item of items) {
      const box = getItemBoxMm(item)
      maxRight = Math.max(maxRight, box.xMm + box.widthMm + 8)
      maxBottom = Math.max(maxBottom, box.yMm + box.heightMm + 8)
    }
    return {
      widthMm: maxRight,
      heightMm: maxBottom,
      hasHorizontalOverflow: maxRight > paperDims.widthMm + 0.5,
      hasVerticalOverflow: maxBottom > paperDims.heightMm + 0.5,
    }
  }, [items, paperDims.heightMm, paperDims.widthMm])

  const handleExportSheet = async (mode: PdfExportActionType) => {
    if (items.length === 0) {
      toast.error('Crop and add at least one card or document first.')
      return
    }
    setExportBusy(mode)
    try {
      const blob = await buildIdPrintSheetPdf({
        paperId,
        orientation,
        items,
        blackBorder,
        cutMarks,
      })
      const filename = prefixedToolFilename(
        customerName,
        'PrintSheet',
        `${paperId}_${orientation}`,
        'pdf',
      )
      if (mode === 'download') {
        triggerDownload(blob, filename)
        toast.success(`Saved 300 DPI ${paperSpec.shortLabel} PDF (${formatBytes(blob.size)})`)
      } else if (mode === 'share') {
        const outcome = await shareFileBlob(blob, filename, filename)
        if (outcome === 'downloaded') {
          toast.success(`Saved 300 DPI ${paperSpec.shortLabel} PDF (${formatBytes(blob.size)})`)
        }
      } else {
        const outcome = await printPdfBlob(blob, filename)
        if (outcome === 'downloaded') {
          toast.message('PDF downloaded — print at 100% Actual Size for exact lamination fit.')
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not build print sheet.'
      toast.error(message)
    } finally {
      setExportBusy(null)
    }
  }

  const topTicks = useMemo(() => makeRulerTicks(paperDims.widthMm), [paperDims.widthMm])
  const leftTicks = useMemo(() => makeRulerTicks(paperDims.heightMm), [paperDims.heightMm])

  const baseCropW =
    dualSide && activePreset.supportsDualSide
      ? activePreset.splitWidthMm
      : activePreset.singleWidthMm
  const baseCropH =
    dualSide && activePreset.supportsDualSide
      ? activePreset.splitHeightMm
      : activePreset.singleHeightMm
  const shownCropW = boxRotated ? baseCropH : baseCropW
  const shownCropH = boxRotated ? baseCropW : baseCropH

  const currentCropLabel =
    dualSide && activePreset.supportsDualSide
      ? `${activeSide === 'front' ? 'Front' : 'Back'} · Output ${shownCropW} × ${shownCropH} mm`
      : `${activePreset.shortLabel} · Output ${shownCropW} × ${shownCropH} mm`

  return (
    <div className="space-y-4">
      {/* Hidden input for quick file replacement / adding another PDF */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf,image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleSelectFiles(e.target.files)
          e.target.value = ''
        }}
      />

      {/* Top Studio Stepper Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#e0e4f8] bg-white px-3.5 py-2.5 shadow-[0_4px_18px_rgba(9,29,189,0.05)] sm:px-4">
        <div
          className="inline-flex items-center rounded-full border border-[#e0e4f8] bg-[#f4f5fb] p-1"
          role="tablist"
          aria-label="Print Studio steps"
        >
          <button
            type="button"
            role="tab"
            aria-selected={stage === 'crop'}
            onClick={() => setStage('crop')}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition-all',
              stage === 'crop'
                ? 'border-[#091DBD]/35 bg-white text-[#091DBD] shadow-2xs'
                : 'border-transparent text-[#5a5a6a] hover:text-[#141413]',
            )}
          >
            <Crop className="h-3.5 w-3.5" />
            1. Select &amp; Crop
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stage === 'sheet'}
            onClick={() => setStage('sheet')}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition-all',
              stage === 'sheet'
                ? 'border-[#091DBD]/35 bg-white text-[#091DBD] shadow-2xs'
                : 'border-transparent text-[#5a5a6a] hover:text-[#141413]',
            )}
          >
            <Layers className="h-3.5 w-3.5" />
            2. Print Sheet
            {items.length > 0 && (
              <span
                className={cn(
                  'ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold',
                  stage === 'sheet'
                    ? 'bg-[#091DBD]/12 text-[#091DBD]'
                    : 'bg-[#029E76]/15 text-[#016b50]',
                )}
              >
                {items.length}
              </span>
            )}
          </button>
        </div>

        {/* Right Quick Actions depending on Stage */}
        {stage === 'sheet' ? (
          <PdfExportActions
            size="sm"
            primaryAction="print"
            downloadLabel="Save 300 DPI PDF"
            printLabel="Print Now"
            shareLabel="Share"
            disabled={items.length === 0}
            busyAction={exportBusy}
            onShare={() => void handleExportSheet('share')}
            onDownload={() => void handleExportSheet('download')}
            onPrint={() => void handleExportSheet('print')}
          />
        ) : (
          <div className="flex items-center gap-2">
            {pageSrc && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border-[1.5px] border-[#091DBD]/45 bg-white px-3 text-xs font-semibold text-[#091DBD] transition-colors hover:border-[#091DBD] hover:bg-[#091DBD]/6"
              >
                <Upload className="h-3.5 w-3.5" />
                Change File
              </button>
            )}
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => setStage('sheet')}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border-[1.5px] border-[#029E76] bg-white px-3 text-xs font-semibold text-[#016b50] transition-colors hover:bg-[#029E76] hover:text-white"
              >
                View Sheet ({items.length})
              </button>
            )}
          </div>
        )}
      </div>

      {sourceError && <ToolErrorBanner message={sourceError} />}

      {/* ================================================================= STEP 1: SELECT & CROP */}
      {stage === 'crop' && (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          {/* Left / Main PDF & Crop Canvas */}
          <div className="space-y-3 lg:col-span-8">
            {/* Password Unlock Dialog Card for Encrypted Government PDFs */}
            {passwordNeeded && pdfBuffer ? (
              <PdfPasswordCard
                filename={sourceName}
                hint="Enter the password for this PDF (e.g. e-Aadhaar: first 4 letters + birth year, e-PAN: DDMMYYYY)."
                loading={loadingSource}
                error={passwordError}
                onSubmit={(pw) => void openPdfBufferWithPassword(pdfBuffer, pw.trim())}
                onCancel={() => {
                  setPasswordNeeded(false)
                  setPdfBuffer(null)
                  setSourceName('')
                }}
              />
            ) : loadingSource ? (
              <div className="flex min-h-[340px] flex-col items-center justify-center gap-3 rounded-2xl border border-[#e0e4f8] bg-white p-8 text-center">
                <div className="h-12 w-12 animate-pulse rounded-2xl bg-[#091DBD]/12" />
                <p className="text-sm font-bold text-[#141413]">
                  Rendering at 300 DPI ultra-sharp quality…
                </p>
                <p className="text-xs text-[#5a5a6a]">
                  Keeping text &amp; QR codes crystal clear for printing.
                </p>
              </div>
            ) : !pageSrc || !cropQuad ? (
              <FileDropZone
                accept="application/pdf,.pdf,image/*"
                icon="pdf"
                title="Select PDF or Image"
                hint="PDF (password supported) or JPG / PNG"
                onFiles={(files) => void handleSelectFiles(files)}
              />
            ) : (
              /* Active High-Res PDF / Image Cropper */
              <div className="overflow-hidden rounded-2xl border border-[#e0e4f8] bg-white shadow-[0_6px_24px_rgba(9,29,189,0.06)]">
                {/* Crop Header Bar: Active Side + Filename + PDF Pager */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e8eaf6] bg-[#fafbff] px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11px] font-bold',
                        dualSide && activePreset.supportsDualSide && activeSide === 'back'
                          ? 'bg-[#029E76]/15 text-[#016b50]'
                          : presetId === 'passport-photo'
                            ? 'bg-[#DB7532]/15 text-[#DB7532]'
                            : 'bg-[#091DBD]/12 text-[#091DBD]',
                      )}
                    >
                      {dualSide && activePreset.supportsDualSide
                        ? activeSide === 'front'
                          ? 'Step 1: Crop Front'
                          : 'Step 2: Crop Back'
                        : `Crop ${activePreset.shortLabel}`}
                    </span>
                    <span className="truncate text-xs font-semibold text-[#5a5a6a]">
                      {sourceName}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleToggleRotateBox}
                      disabled={loadingSource || actionBusy || !pageDims}
                      aria-pressed={boxRotated}
                      title="Rotate crop box 90° (switches output between landscape & portrait)"
                      className={cn(
                        'inline-flex h-7 items-center gap-1 rounded-full border-[1.5px] px-2.5 text-[11px] font-bold transition-colors disabled:opacity-45',
                        boxRotated
                          ? 'border-[#091DBD] bg-[#091DBD]/12 text-[#091DBD]'
                          : 'border-[#091DBD]/35 bg-white text-[#091DBD] hover:border-[#091DBD] hover:bg-[#091DBD]/6',
                      )}
                    >
                      <RotateCw className="h-3 w-3" />
                      {boxRotated ? 'Box 90°' : 'Rotate Box'}
                    </button>

                    {enhanced && (
                      <span className="inline-flex h-6 items-center rounded-full bg-[#029E76]/15 px-2.5 text-[11px] font-bold text-[#016b50]">
                        Enhanced
                      </span>
                    )}

                    {pageCount > 1 && (
                      <div className="inline-flex items-center gap-1 rounded-full border border-[#e0e4f8] bg-white p-0.5">
                        <button
                          type="button"
                          disabled={currentPage <= 1 || loadingSource}
                          onClick={() =>
                            pdfDocRef.current &&
                            void renderPageNumber(pdfDocRef.current, currentPage - 1, presetId, dualSide)
                          }
                          aria-label="Previous PDF page"
                          className="flex h-6 w-6 items-center justify-center rounded-full text-[#141413] hover:bg-[#f4f5fb] disabled:opacity-40"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <span className="px-1.5 text-[11px] font-bold tabular-nums text-[#141413]">
                          {currentPage}/{pageCount}
                        </span>
                        <button
                          type="button"
                          disabled={currentPage >= pageCount || loadingSource}
                          onClick={() =>
                            pdfDocRef.current &&
                            void renderPageNumber(pdfDocRef.current, currentPage + 1, presetId, dualSide)
                          }
                          aria-label="Next PDF page"
                          className="flex h-6 w-6 items-center justify-center rounded-full text-[#141413] hover:bg-[#f4f5fb] disabled:opacity-40"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* In-Place Digital Signature Verify Strip (shown ONLY when PDF contains a signature) */}
                {hasPdfSignature && pdfBuffer && (
                  <div
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2',
                      sigApplied
                        ? 'border-[#029E76]/25 bg-[#029E76]/8'
                        : 'border-[#091DBD]/20 bg-[#f0f2ff]',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2 text-xs">
                      {sigApplied ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#029E76]" />
                      ) : (
                        <ShieldCheck className="h-4 w-4 shrink-0 text-[#091DBD]" />
                      )}
                      <span
                        className={cn(
                          'truncate font-bold',
                          sigApplied ? 'text-[#016b50]' : 'text-[#141413]',
                        )}
                      >
                        {sigApplied
                          ? `Signature Verified${sigVerifiedLabel ? ` · ${sigVerifiedLabel}` : ''}`
                          : 'Digital signature detected in PDF'}
                      </span>
                    </div>

                    {sigApplied ? (
                      <button
                        type="button"
                        onClick={handleRevertSignatureInStudio}
                        className="rounded-full border border-[#029E76]/35 bg-white px-3 py-1 text-[11px] font-semibold text-[#016b50] transition-colors hover:bg-[#029E76] hover:text-white"
                      >
                        Show ?
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={sigVerifying}
                        onClick={() => void handleVerifySignatureInStudio()}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#029E76] px-3.5 py-1 text-[11px] font-semibold text-white shadow-2xs transition-colors hover:bg-[#018562] disabled:opacity-60"
                      >
                        {sigVerifying ? (
                          <>
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Verifying…
                          </>
                        ) : (
                          <>
                            <Check className="h-3 w-3" />
                            Verify Signature (?)
                          </>
                        )}
                      </button>
                    )}
                  </div>
                )}

                {/* Pending Front Preview Banner when Cropping Back */}
                {dualSide && pendingFrontSrc && (
                  <div className="flex items-center justify-between gap-2 border-b border-[#029E76]/25 bg-[#029E76]/8 px-3.5 py-2">
                    <div className="flex items-center gap-2.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={pendingFrontSrc}
                        alt="Cropped front"
                        className="h-9 w-14 rounded-md border border-[#029E76]/40 bg-white object-cover"
                      />
                      <div className="text-xs">
                        <p className="font-bold text-[#016b50]">Front cropped &amp; straightened</p>
                        <p className="text-[11px] text-[#5a5a6a]">
                          Adjust the 4 corners over the Back side now.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingFrontSrc(null)
                        setActiveSide('front')
                      }}
                      className="rounded-full border border-[#029E76]/35 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#016b50] hover:bg-[#029E76] hover:text-white"
                    >
                      Redo Front
                    </button>
                  </div>
                )}

                {/* Shared 4-Corner Free Perspective Crop Canvas (auto-straightens & locks to mm on crop) */}
                <div className="relative h-[52dvh] min-h-[340px] max-h-[580px] w-full bg-[#121521]">
                  <CropEditor
                    key={`${pageSrc.slice(0, 48)}:${pageDims?.width ?? 0}x${pageDims?.height ?? 0}`}
                    src={displayPageSrc ?? pageSrc}
                    initialQuad={cropQuad}
                    presetLabel={currentCropLabel}
                    onChange={(q) => {
                      liveQuadRef.current = q
                    }}
                  />
                </div>

                {/* Shared Scanner Action Bar: Auto · Full · Rotate · Enhance */}
                <div className="border-t border-[#e8eaf6] bg-[#fafbff] px-3.5 py-2.5">
                  <CropToolbar
                    variant="light"
                    onAutoDetect={() => void handleAutoDetectCrop()}
                    onFullImage={handleFullImageCrop}
                    onRotate={() => void handleRotateSourcePage()}
                    onToggleEnhance={() => void handleToggleEnhance()}
                    enhanced={enhanced}
                    disabled={loadingSource || actionBusy || croppingBusy}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Right Sidebar: Locked Pouch Size Selector & Controls */}
          <aside className="lg:sticky lg:top-28 lg:col-span-4">
            <div className="flex flex-col">
              <FolderTabHeader label="Document Size" colorHex="#091DBD" />
              <div className="relative z-[3] -mt-3 space-y-4 rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_6px_24px_rgba(9,29,189,0.07)] sm:p-5">
                {/* 5 Locked Size Presets (crisp outline selection — never heavy solid fill) */}
                <div className="grid grid-cols-2 gap-2">
                  {DOC_PRESETS.map((preset) => {
                    const active = preset.id === presetId
                    const isPassport = preset.id === 'passport-photo'
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPreset(preset.id)}
                        className={cn(
                          'flex flex-col items-start rounded-2xl border p-3 text-left transition-all',
                          isPassport && 'col-span-2',
                          active
                            ? isPassport
                              ? 'border-[1.5px] border-[#DB7532] bg-[#DB7532]/8 shadow-2xs'
                              : 'border-[1.5px] border-[#091DBD] bg-[#091DBD]/7 shadow-2xs'
                            : 'border-[#e0e4f8] bg-[#f4f5fb]/60 text-[#141413] hover:border-[#091DBD]/35 hover:bg-white',
                        )}
                      >
                        <div className="flex w-full items-center justify-between gap-1">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1.5 text-xs font-bold leading-tight',
                              active
                                ? isPassport
                                  ? 'text-[#DB7532]'
                                  : 'text-[#091DBD]'
                                : 'text-[#141413]',
                            )}
                          >
                            {isPassport && (
                              <UserSquare2 className="h-3.5 w-3.5 shrink-0 text-[#DB7532]" />
                            )}
                            {preset.shortLabel}
                          </span>
                          <Lock
                            className={cn(
                              'h-3 w-3 shrink-0',
                              active
                                ? isPassport
                                  ? 'text-[#DB7532]'
                                  : 'text-[#091DBD]'
                                : 'text-[#5a5a6a]/70',
                            )}
                          />
                        </div>
                        <span className="mt-1 text-[11px] font-medium tabular-nums text-[#5a5a6a]">
                          {preset.pouchNote}
                        </span>
                      </button>
                    )
                  })}
                </div>

                {/* Front + Back vs Single Side (consistent for Standard ID, Big Aadhaar & Admit Card) */}
                {activePreset.supportsDualSide && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-[#141413]">Sides to Crop</p>
                      <span className="text-[11px] font-semibold tabular-nums text-[#5a5a6a]">
                        {dualSide
                          ? `${shownCropW} × ${shownCropH} mm each`
                          : `${shownCropW} × ${shownCropH} mm`}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 rounded-full bg-[#f4f5fb] p-1">
                      <button
                        type="button"
                        onClick={() => handleToggleDualSide(true)}
                        className={cn(
                          'h-8 rounded-full border text-xs font-bold transition-all',
                          dualSide
                            ? 'border-[#091DBD]/40 bg-white text-[#091DBD] shadow-2xs'
                            : 'border-transparent text-[#5a5a6a] hover:text-[#141413]',
                        )}
                      >
                        Front + Back
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleDualSide(false)}
                        className={cn(
                          'h-8 rounded-full border text-xs font-bold transition-all',
                          !dualSide
                            ? 'border-[#091DBD]/40 bg-white text-[#091DBD] shadow-2xs'
                            : 'border-transparent text-[#5a5a6a] hover:text-[#141413]',
                        )}
                      >
                        Single Side
                      </button>
                    </div>
                  </div>
                )}

                {/* Passport Photo Copy Count Selector (strictly India 35×45 mm) */}
                {presetId === 'passport-photo' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-[#141413]">Copies</p>
                      <span className="text-[11px] font-semibold tabular-nums text-[#5a5a6a]">
                        {shownCropW} × {shownCropH} mm
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5 rounded-full bg-[#f4f5fb] p-1">
                      {PASSPORT_COPY_OPTIONS.map((count) => (
                        <button
                          key={count}
                          type="button"
                          onClick={() => setPassportCopies(count)}
                          className={cn(
                            'h-8 rounded-full border text-xs font-bold tabular-nums transition-all',
                            passportCopies === count
                              ? 'border-[#DB7532]/50 bg-white text-[#DB7532] shadow-2xs'
                              : 'border-transparent text-[#5a5a6a] hover:text-[#141413]',
                          )}
                        >
                          {count}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Black Border + Cut Marks Quick Toggles */}
                <div className="space-y-2.5 border-t border-dashed border-[#dde2f5] pt-3.5">

                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#141413]">
                      <Square className="h-3.5 w-3.5 text-[#141413]" />
                      Black Border
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={blackBorder}
                      aria-label="Black Border"
                      onClick={() => setBlackBorder((v) => !v)}
                      className={cn(
                        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
                        blackBorder ? 'bg-[#029E76]' : 'bg-[#d8dcf0]',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform',
                          blackBorder ? 'translate-x-6' : 'translate-x-1',
                        )}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#141413]">
                      <Scissors className="h-3.5 w-3.5 text-[#091DBD]" />
                      Cut Marks
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={cutMarks}
                      aria-label="Cut Marks"
                      onClick={() => setCutMarks((v) => !v)}
                      className={cn(
                        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
                        cutMarks ? 'bg-[#029E76]' : 'bg-[#d8dcf0]',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform',
                          cutMarks ? 'translate-x-6' : 'translate-x-1',
                        )}
                      />
                    </button>
                  </div>
                </div>

                {/* Primary Crop CTA — THE single filled action button on Step 1 */}
                <div className="border-t border-dashed border-[#dde2f5] pt-3.5">
                  <Button
                    type="button"
                    disabled={!pageSrc || !cropQuad || croppingBusy}
                    onClick={() => void handleCropAction()}
                    className={cn(
                      'h-11 w-full rounded-full text-sm font-semibold',
                      dualSide && activePreset.supportsDualSide && activeSide === 'back'
                        ? 'bg-[#029E76] text-white hover:bg-[#028765]'
                        : '',
                    )}
                  >
                    {croppingBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4" />
                    )}
                    {dualSide && activePreset.supportsDualSide && activeSide === 'front'
                      ? 'Crop Front → Next: Back'
                      : dualSide && activePreset.supportsDualSide && activeSide === 'back'
                        ? 'Crop Back & Add to Sheet'
                        : presetId === 'passport-photo' && passportCopies > 1
                          ? `Crop & Add ${passportCopies} Passports`
                          : 'Crop & Add to Sheet'}
                  </Button>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* ================================================================= STEP 2: TRUE 1:1 MM PRINT SHEET */}
      {stage === 'sheet' && (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          {/* Left / Main True 1:1 Millimeter Paper Canvas */}
          <div className="space-y-3 lg:col-span-8">
            {/* Wrong Paper Overflow Red Warning Banner (NEVER auto-shrunk!) */}
            {overflowingItems.length > 0 && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-red-500/45 bg-red-50 px-4 py-3 text-red-700"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
                  <div className="text-xs leading-relaxed">
                    <p className="font-bold text-red-700">
                      {overflowingItems.length === 1
                        ? `${overflowingItems[0].label} does not fit on ${paperSpec.shortLabel} ${orientation}`
                        : `${overflowingItems.length} items overflow outside ${paperSpec.shortLabel} ${orientation}`}
                    </p>
                    <p className="text-red-700/90">
                      Locked real-world size is preserved — red shaded portion will be cut off when printed.
                    </p>
                  </div>
                </div>

                {recommendation && (
                  <button
                    type="button"
                    onClick={() =>
                      handleChangePaper(recommendation.paperId, recommendation.orientation)
                    }
                    className="shrink-0 rounded-full border border-red-600/40 bg-white px-3.5 py-1.5 text-xs font-bold text-red-700 shadow-2xs transition-colors hover:bg-red-600 hover:text-white"
                  >
                    {recommendation.label}
                  </button>
                )}
              </div>
            )}

            {/* Millimeter Drafting Surface */}
            <div className="rounded-2xl border border-[#e0e4f8] bg-[#e9edf8]/75 p-4 shadow-inner sm:p-6">
              {items.length === 0 ? (
                <div className="flex min-h-[340px] flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#cfd6f0] bg-white/80 p-6 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#091DBD]/10 text-[#091DBD]">
                    <FilePlus2 className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-[#141413]">Sheet is empty</p>
                    <p className="mt-0.5 text-xs text-[#5a5a6a]">
                      Crop a document to preview on {paperSpec.shortLabel}.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStage('crop')}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full border-[1.5px] border-[#091DBD] bg-white px-5 text-xs font-semibold text-[#091DBD] transition-colors hover:bg-[#091DBD] hover:text-white"
                  >
                    <Plus className="h-4 w-4" />
                    Select &amp; Crop
                  </button>
                </div>
              ) : (
                <div className="mx-auto w-full max-w-[540px]">
                  {/* Paper Dimension Header Pill */}
                  <div className="mb-2.5 flex items-center justify-between text-[11px] font-semibold text-[#5a5a6a]">
                    <span>
                      {paperSpec.label} ({orientation === 'portrait' ? 'Portrait' : 'Landscape'}) ·{' '}
                      <strong className="text-[#141413]">
                        {paperDims.widthMm} × {paperDims.heightMm} mm
                      </strong>
                    </span>
                    <span className="tabular-nums">1:1 Exact mm Scale</span>
                  </div>

                  {/* Drafting Frame with Top & Left Millimeter Rulers */}
                  <div className="relative pl-7 pt-6">
                    {/* Stage bounding container scales proportionally so overflowing cards stay fully visible */}
                    <div
                      className="relative w-full"
                      style={{
                        aspectRatio: `${stageBoundsMm.widthMm} / ${stageBoundsMm.heightMm}`,
                      }}
                    >
                      {/* Top Millimeter Ruler aligned to actual Paper Width */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -top-6 left-0 flex h-5 items-end border-b border-[#b9c3e0]"
                        style={{
                          width: `${(paperDims.widthMm / stageBoundsMm.widthMm) * 100}%`,
                        }}
                      >
                        {topTicks.map((mm) => (
                          <span
                            key={mm}
                            className="absolute bottom-0 flex -translate-x-1/2 flex-col items-center text-[9px] font-semibold tabular-nums text-[#5a5a6a]"
                            style={{ left: `${(mm / paperDims.widthMm) * 100}%` }}
                          >
                            <span>{mm}</span>
                            <span className="h-1.5 w-px bg-[#8f9ec5]" />
                          </span>
                        ))}
                      </div>

                      {/* Left Millimeter Ruler aligned to actual Paper Height */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -left-7 top-0 w-6 border-r border-[#b9c3e0]"
                        style={{
                          height: `${(paperDims.heightMm / stageBoundsMm.heightMm) * 100}%`,
                        }}
                      >
                        {leftTicks.map((mm) => (
                          <span
                            key={mm}
                            className="absolute right-0 flex -translate-y-1/2 items-center gap-0.5 text-[9px] font-semibold tabular-nums text-[#5a5a6a]"
                            style={{ top: `${(mm / paperDims.heightMm) * 100}%` }}
                          >
                            <span>{mm}</span>
                            <span className="h-px w-1.5 bg-[#8f9ec5]" />
                          </span>
                        ))}
                      </div>

                      {/* ACTUAL WHITE PAPER SHEET (EXACT PHYSICAL MM PROPORTION) */}
                      <div
                        ref={paperElRef}
                        onPointerDown={() => setSelectedItemId(null)}
                        className={cn(
                          'relative bg-white shadow-[0_12px_34px_rgba(9,29,189,0.14)] ring-1',
                          overflowingItems.length > 0 ? 'ring-red-400' : 'ring-[#d4dbf2]',
                        )}
                        style={{
                          width: `${(paperDims.widthMm / stageBoundsMm.widthMm) * 100}%`,
                          height: `${(paperDims.heightMm / stageBoundsMm.heightMm) * 100}%`,
                        }}
                      >
                        {/* Subtle Free Space Indicator Box when remaining open area exists */}
                        {freeSpace && (
                          <div
                            data-free-space-box="true"
                            className="absolute flex flex-col items-center justify-center gap-1.5 overflow-hidden rounded-lg border border-dashed border-[#091DBD]/35 bg-[#f0f3ff]/75 px-2 text-center"
                            style={{
                              left: `${(freeSpace.xMm / paperDims.widthMm) * 100}%`,
                              top: `${(freeSpace.yMm / paperDims.heightMm) * 100}%`,
                              width: `${(freeSpace.widthMm / paperDims.widthMm) * 100}%`,
                              height: `${(freeSpace.heightMm / paperDims.heightMm) * 100}%`,
                            }}
                          >
                            <p className="text-[10px] font-bold text-[#091DBD] sm:text-xs">
                              Free space: {Math.round(freeSpace.widthMm)} × {Math.round(freeSpace.heightMm)} mm
                            </p>
                            <p className="text-[9px] font-medium text-[#5a5a6a] sm:text-[11px]">
                              {freeSpace.summary}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setStage('crop')
                                }}
                                className="inline-flex items-center gap-1 rounded-full border border-[#091DBD]/30 bg-white px-2.5 py-1 text-[10px] font-bold text-[#091DBD] shadow-2xs transition-colors hover:bg-[#091DBD] hover:text-white"
                              >
                                <Plus className="h-3 w-3" />
                                Add PDF / Card
                              </button>
                              {freeSpace.passportPhotosFit > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleSelectPreset('passport-photo')
                                    setStage('crop')
                                  }}
                                  className="inline-flex items-center gap-1 rounded-full border border-[#DB7532]/40 bg-white px-2.5 py-1 text-[10px] font-bold text-[#DB7532] shadow-2xs transition-colors hover:bg-[#DB7532] hover:text-white"
                                >
                                  <UserSquare2 className="h-3 w-3" />
                                  + Passport Photo
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Placed Locked-Size Items (Rendered at TRUE 1:1 mm coordinates, overflow VISIBLE!) */}
                        {items.map((item) => {
                          const box = getItemBoxMm(item)
                          const overflow = itemOverflows.get(item.id)
                          const isSelected = selectedItemId === item.id
                          const leftPct = (box.xMm / paperDims.widthMm) * 100
                          const topPct = (box.yMm / paperDims.heightMm) * 100
                          const widthPct = (box.widthMm / paperDims.widthMm) * 100
                          const heightPct = (box.heightMm / paperDims.heightMm) * 100

                          // Compute clipped overflow highlight rectangles outside the paper edge
                          const overRightMm = Math.max(0, box.xMm + box.widthMm - paperDims.widthMm)
                          const overBottomMm = Math.max(0, box.yMm + box.heightMm - paperDims.heightMm)

                          return (
                            <div
                              key={item.id}
                              onPointerDown={(e) => handleItemPointerDown(e, item)}
                              onPointerMove={handleItemPointerMove}
                              onPointerUp={handleItemPointerUp}
                              onPointerCancel={handleItemPointerUp}
                              style={{
                                left: `${leftPct}%`,
                                top: `${topPct}%`,
                                width: `${widthPct}%`,
                                height: `${heightPct}%`,
                              }}
                              className={cn(
                                'absolute cursor-grab select-none touch-none active:cursor-grabbing',
                                isSelected ? 'z-[5] ring-2 ring-[#091DBD] ring-offset-1' : 'z-[2]',
                              )}
                            >
                              {/* Render each sub-card (Front, and optional Back) */}
                              {box.cards.map((card) => {
                                const src = card.side === 'back' ? item.backSrc : item.frontSrc
                                if (!src) return null
                                const relLeft = ((card.xMm - box.xMm) / box.widthMm) * 100
                                const relTop = ((card.yMm - box.yMm) / box.heightMm) * 100
                                const relW = (card.widthMm / box.widthMm) * 100
                                const relH = (card.heightMm / box.heightMm) * 100

                                return (
                                  <div
                                    key={card.side}
                                    style={{
                                      left: `${relLeft}%`,
                                      top: `${relTop}%`,
                                      width: `${relW}%`,
                                      height: `${relH}%`,
                                    }}
                                    className={cn(
                                      'absolute bg-white',
                                      blackBorder && 'outline outline-1 outline-black -outline-offset-1',
                                    )}
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={src}
                                      alt={`${item.label} ${card.side}`}
                                      draggable={false}
                                      style={
                                        item.rotated
                                          ? {
                                              width: `${(card.heightMm / card.widthMm) * 100}%`,
                                              height: `${(card.widthMm / card.heightMm) * 100}%`,
                                              transform: 'translate(-50%, -50%) rotate(90deg)',
                                              position: 'absolute',
                                              left: '50%',
                                              top: '50%',
                                              maxWidth: 'none',
                                            }
                                          : undefined
                                      }
                                      className={cn(
                                        'pointer-events-none block',
                                        !item.rotated && 'h-full w-full object-fill',
                                      )}
                                    />

                                    {/* Live Corner Cutting Marks outside card corners */}
                                    {cutMarks && (
                                      <>
                                        {/* Top-left */}
                                        <span className="pointer-events-none absolute -left-2 top-0 h-px w-1.5 bg-[#141413]/75" />
                                        <span className="pointer-events-none absolute -top-2 left-0 h-1.5 w-px bg-[#141413]/75" />
                                        {/* Top-right */}
                                        <span className="pointer-events-none absolute -right-2 top-0 h-px w-1.5 bg-[#141413]/75" />
                                        <span className="pointer-events-none absolute -top-2 right-0 h-1.5 w-px bg-[#141413]/75" />
                                        {/* Bottom-left */}
                                        <span className="pointer-events-none absolute -left-2 bottom-0 h-px w-1.5 bg-[#141413]/75" />
                                        <span className="pointer-events-none absolute -bottom-2 left-0 h-1.5 w-px bg-[#141413]/75" />
                                        {/* Bottom-right */}
                                        <span className="pointer-events-none absolute -right-2 bottom-0 h-px w-1.5 bg-[#141413]/75" />
                                        <span className="pointer-events-none absolute -bottom-2 right-0 h-1.5 w-px bg-[#141413]/75" />
                                      </>
                                    )}
                                  </div>
                                )
                              })}

                              {/* Red Overflow Cut-Off Mask on Right Edge */}
                              {overRightMm > 0.1 && (
                                <div
                                  className="pointer-events-none absolute inset-y-0 right-0 flex items-center justify-center border-l-2 border-dashed border-red-600 bg-red-600/30"
                                  style={{
                                    width: `${Math.min(100, (overRightMm / box.widthMm) * 100)}%`,
                                  }}
                                >
                                  <span className="rounded-full bg-red-600 px-2 py-0.5 text-[9px] font-bold text-white shadow-sm whitespace-nowrap">
                                    Cut Off · {Math.round(overRightMm)} mm
                                  </span>
                                </div>
                              )}

                              {/* Red Overflow Cut-Off Mask on Bottom Edge */}
                              {overBottomMm > 0.1 && (
                                <div
                                  className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center border-t-2 border-dashed border-red-600 bg-red-600/30"
                                  style={{
                                    height: `${Math.min(100, (overBottomMm / box.heightMm) * 100)}%`,
                                  }}
                                >
                                  <span className="rounded-full bg-red-600 px-2 py-0.5 text-[9px] font-bold text-white shadow-sm whitespace-nowrap">
                                    Cut Off · {Math.round(overBottomMm)} mm
                                  </span>
                                </div>
                              )}

                              {/* Overflow Indicator Border */}
                              {overflow?.isOverflowing && (
                                <span className="pointer-events-none absolute inset-0 border border-red-600/80" />
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 text-center text-[11px] text-[#5a5a6a]">
                    Drag to reposition · Exact mm scale
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Right Sidebar: Sheet Setup (4 Papers, Orientation, Black Border, Cut Marks, Items List) */}
          <aside className="lg:sticky lg:top-28 lg:col-span-4">
            <div className="flex flex-col">
              <FolderTabHeader
                label="Sheet Setup"
                colorHex="#091DBD"
                rightSlot={
                  <span className="text-[11px] font-bold text-[#016b50]">300 DPI</span>
                }
              />
              <div className="relative z-[3] -mt-3 space-y-4 rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_6px_24px_rgba(9,29,189,0.07)] sm:p-5">
                {/* 4 Paper Sizes ONLY (NO Legal) — outline + soft tint active state */}
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-[#141413]">Paper Size</p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {PRINT_PAPERS.map((paper) => {
                      const active = paper.id === paperId
                      const hasErr = active && overflowingItems.length > 0
                      return (
                        <button
                          key={paper.id}
                          type="button"
                          onClick={() => handleChangePaper(paper.id)}
                          className={cn(
                            'inline-flex h-9 items-center justify-center gap-1 rounded-full border text-xs font-bold transition-all',
                            hasErr
                              ? 'border-[1.5px] border-red-600 bg-red-50 text-red-700'
                              : active
                                ? 'border-[1.5px] border-[#091DBD] bg-[#091DBD]/10 text-[#091DBD]'
                                : 'border-[#e0e4f8] bg-[#f4f5fb] text-[#5a5a6a] hover:border-[#091DBD]/40 hover:bg-white hover:text-[#141413]',
                          )}
                        >
                          {paper.shortLabel}
                          {hasErr && <AlertTriangle className="h-3 w-3 text-red-600" />}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Portrait / Landscape */}
                <div className="grid grid-cols-2 gap-1.5 rounded-full bg-[#f4f5fb] p-1">
                  {(['portrait', 'landscape'] as const).map((ori) => (
                    <button
                      key={ori}
                      type="button"
                      onClick={() => handleToggleOrientation(ori)}
                      className={cn(
                        'h-8 rounded-full border text-xs font-bold capitalize transition-all',
                        orientation === ori
                          ? 'border-[#091DBD]/40 bg-white text-[#091DBD] shadow-2xs'
                          : 'border-transparent text-[#5a5a6a] hover:text-[#141413]',
                      )}
                    >
                      {ori}
                    </button>
                  ))}
                </div>

                {/* Front + Back Pair Layout */}
                {hasAnyDualSide && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold text-[#141413]">Front &amp; Back Layout</p>
                    <div className="grid grid-cols-2 gap-1.5 rounded-full bg-[#f4f5fb] p-1">
                      <button
                        type="button"
                        onClick={() => handleChangePairLayout('side-by-side')}
                        className={cn(
                          'h-8 rounded-full border text-xs font-bold transition-all',
                          defaultPairLayout === 'side-by-side'
                            ? 'border-[#091DBD]/40 bg-white text-[#091DBD] shadow-2xs'
                            : 'border-transparent text-[#5a5a6a] hover:text-[#141413]',
                        )}
                      >
                        Side-by-Side
                      </button>
                      <button
                        type="button"
                        onClick={() => handleChangePairLayout('top-bottom')}
                        className={cn(
                          'h-8 rounded-full border text-xs font-bold transition-all',
                          defaultPairLayout === 'top-bottom'
                            ? 'border-[#091DBD]/40 bg-white text-[#091DBD] shadow-2xs'
                            : 'border-transparent text-[#5a5a6a] hover:text-[#141413]',
                        )}
                      >
                        Top-Bottom
                      </button>
                    </div>
                  </div>
                )}

                {/* Black Border & Cut Marks Toggles (Live Preview + PDF Export) */}
                <div className="space-y-2.5 border-t border-dashed border-[#dde2f5] pt-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#141413]">
                      <Square className="h-3.5 w-3.5 text-[#141413]" />
                      Black Border
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={blackBorder}
                      aria-label="Toggle Black Border"
                      onClick={() => setBlackBorder((v) => !v)}
                      className={cn(
                        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
                        blackBorder ? 'bg-[#029E76]' : 'bg-[#d8dcf0]',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform',
                          blackBorder ? 'translate-x-6' : 'translate-x-1',
                        )}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#141413]">
                      <Scissors className="h-3.5 w-3.5 text-[#091DBD]" />
                      Cut Marks
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={cutMarks}
                      aria-label="Toggle Cut Marks"
                      onClick={() => setCutMarks((v) => !v)}
                      className={cn(
                        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
                        cutMarks ? 'bg-[#029E76]' : 'bg-[#d8dcf0]',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform',
                          cutMarks ? 'translate-x-6' : 'translate-x-1',
                        )}
                      />
                    </button>
                  </div>
                </div>

                {/* Placed Items List */}
                <div className="space-y-2 border-t border-dashed border-[#dde2f5] pt-3.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-[#141413]">
                      Placed Items ({items.length})
                    </p>
                  </div>

                  {items.length > 0 && (
                    <div className="max-h-52 space-y-2 overflow-y-auto pr-0.5">
                      {items.map((item) => {
                        const box = getItemBoxMm(item)
                        const overflow = itemOverflows.get(item.id)
                        const active = selectedItemId === item.id
                        return (
                          <div
                            key={item.id}
                            onClick={() => setSelectedItemId(item.id)}
                            className={cn(
                              'flex items-center justify-between gap-2 rounded-xl border p-2 transition-colors',
                              overflow?.isOverflowing
                                ? 'border-red-500/45 bg-red-50/60'
                                : active
                                  ? 'border-[#091DBD] bg-[#091DBD]/5'
                                  : 'border-[#e0e4f8] bg-[#fafbff]',
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate text-xs font-bold text-[#141413]">
                                  {item.label}
                                </p>
                                {overflow?.isOverflowing && (
                                  <span className="shrink-0 rounded-full bg-red-600 px-1.5 py-0.5 text-[9px] font-bold text-white">
                                    Cut Off
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] font-medium tabular-nums text-[#5a5a6a]">
                                {Math.round(box.widthMm * 10) / 10} × {Math.round(box.heightMm * 10) / 10} mm
                                {item.backSrc ? ' · Front + Back' : ''}
                              </p>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleRotateItem(item.id)
                                }}
                                title="Rotate 90°"
                                aria-label={`Rotate ${item.label}`}
                                className="flex h-7 w-7 items-center justify-center rounded-full border border-[#e0e4f8] bg-white text-[#141413] hover:border-[#091DBD] hover:text-[#091DBD]"
                              >
                                <RotateCw className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleDuplicateItem(item.id)
                                }}
                                title="Duplicate"
                                aria-label={`Duplicate ${item.label}`}
                                className="flex h-7 w-7 items-center justify-center rounded-full border border-[#e0e4f8] bg-white text-[#141413] hover:border-[#091DBD] hover:text-[#091DBD]"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleDeleteItem(item.id)
                                }}
                                title="Remove"
                                aria-label={`Remove ${item.label}`}
                                className="flex h-7 w-7 items-center justify-center rounded-full bg-red-50 text-red-600 hover:bg-red-600 hover:text-white"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {/* Add Another PDF / Card or Passport Photo to the SAME Sheet */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
                    <button
                      type="button"
                      onClick={() => setStage('crop')}
                      className="flex h-10 w-full items-center justify-center gap-1.5 rounded-full border-[1.5px] border-[#091DBD]/60 bg-white text-xs font-bold text-[#091DBD] transition-colors hover:border-[#091DBD] hover:bg-[#091DBD] hover:text-white"
                    >
                      <Plus className="h-4 w-4" />
                      Add PDF / Card
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleSelectPreset('passport-photo')
                        setStage('crop')
                      }}
                      className="flex h-9 w-full items-center justify-center gap-1.5 rounded-full border-[1.5px] border-[#DB7532]/65 bg-white text-xs font-bold text-[#DB7532] transition-colors hover:border-[#DB7532] hover:bg-[#DB7532] hover:text-white"
                    >
                      <UserSquare2 className="h-3.5 w-3.5" />
                      Add Passport Photo (35×45 mm)
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
