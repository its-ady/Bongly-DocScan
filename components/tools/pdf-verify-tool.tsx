'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crop,
  Download,
  FileCheck2,
  Globe,
  Loader2,
  MousePointerClick,
  Printer,
  RotateCcw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  FileDropZone,
  PdfPasswordCard,
  ToolErrorBanner,
  prefixedToolFilename,
} from '@/components/tools/tool-shared'
import {
  computeAdobeStampAspect,
  renderAdobeVerifiedSignatureDataUrl,
  type AdobeStampMode,
} from '@/lib/adobe-signature-stamp'
import { clampNumber, dataUrlToUint8Array, isPdfFile, toPdfBlob } from '@/lib/file-utils'
import { formatBytes } from '@/lib/i18n'
import type { DocPresetId } from '@/lib/id-print-layout'
import { isAadhaarSignature } from '@/lib/pdf-sig-detect'
import type {
  PdfVerificationReport,
  SignatureWidgetRect,
} from '@/lib/pdf-signature-verify'
import {
  prefetchPdfLib,
  prefetchSignatureEngine,
  prefetchTool,
  scheduleIdle,
} from '@/lib/prefetch-modules'
import {
  closePdf,
  friendlyPdfError,
  isPasswordPdfError,
  openPdf,
  renderPdfPageToCanvas,
} from '@/lib/pdfjs'
import { printPdfBlob, shareFileBlob, triggerDownload } from '@/lib/pdf-utils'
import { baseName, canvasToBlob, releaseCanvas } from '@/lib/tool-image-engine'
import { cn } from '@/lib/utils'

function formatDisplayDate(iso?: string): string {
  if (!iso) return 'Not recorded'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })
}

function formatShortDate(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
}

interface StampPlacement {
  xPct: number
  yPct: number
  wPct: number
}

interface PdfJsAnnotationLike {
  subtype?: string
  fieldType?: string
  fieldName?: string
  rect?: number[]
}

interface OnlineCheckResult {
  checking: boolean
  rootTrusted: boolean
  trustedRootName: string | null
  chainVerified: boolean
  revocationStatus: 'good' | 'revoked' | 'unavailable'
  checkedOnline: boolean
}

type DirectActionType = 'print' | 'download' | 'share' | 'print-studio'

export function PdfVerifyTool({
  customerName,
  onOpenInPrintStudio,
}: {
  customerName?: string
  onOpenInPrintStudio?: (file: File, presetId?: DocPresetId) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [pdfBuffer, setPdfBuffer] = useState<ArrayBuffer | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [report, setReport] = useState<PdfVerificationReport | null>(null)
  const [onlineCheck, setOnlineCheck] = useState<OnlineCheckResult | null>(null)
  const [expandedSig, setExpandedSig] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Preview & Adobe click-to-verify state
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const previewContainerRef = useRef<HTMLDivElement | null>(null)
  const onlineAbortRef = useRef<AbortController | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [activePage, setActivePage] = useState(1)
  const [pageSizePt, setPageSizePt] = useState<{ w: number; h: number }>({ w: 595, h: 842 })
  const [previewLoading, setPreviewLoading] = useState(false)
  const [passwordNeeded, setPasswordNeeded] = useState(false)
  const [passwordError, setPasswordError] = useState<string | null>(null)

  // Interactive Adobe-style click on '?' -> Verify Now -> in-place green tick
  const [verifyPopoverOpen, setVerifyPopoverOpen] = useState(false)
  const [appliedVerify, setAppliedVerify] = useState(false)
  const [detectedWidgetRect, setDetectedWidgetRect] = useState<SignatureWidgetRect | undefined>(
    undefined,
  )
  const [stampMode, setStampMode] = useState<AdobeStampMode>('adobe')
  const [solidWhiteBg, setSolidWhiteBg] = useState(true)
  const [stampScale, setStampScale] = useState(100)
  const [placement, setPlacement] = useState<StampPlacement>({
    xPct: 0.56,
    yPct: 0.72,
    wPct: 0.34,
  })
  const [directBusy, setDirectBusy] = useState<DirectActionType | null>(null)
  const cachedVerifiedRef = useRef<{ key: string; blob: Blob; filename: string } | null>(null)

  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originXPct: number
    originYPct: number
  } | null>(null)

  const primaryValidSig = report?.signatures.find((s) => s.integrityValid) ?? null

  const effectiveRootTrusted = Boolean(primaryValidSig?.rootTrusted || onlineCheck?.rootTrusted)
  const effectiveRootName =
    primaryValidSig?.trustedRootName ?? onlineCheck?.trustedRootName ?? undefined
  const isRevoked = onlineCheck?.revocationStatus === 'revoked'

  const adobeAspect = useMemo(
    () => computeAdobeStampAspect(detectedWidgetRect),
    [detectedWidgetRect],
  )
  const stampAspect = stampMode === 'tick-only' ? 1 : adobeAspect

  const stampPreviewUrl = useMemo(() => {
    if (!primaryValidSig || typeof document === 'undefined') return null
    return renderAdobeVerifiedSignatureDataUrl({
      signature: primaryValidSig,
      solidWhiteBg,
      mode: stampMode,
      aspectRatio: adobeAspect,
    })
  }, [primaryValidSig, solidWhiteBg, stampMode, adobeAspect])

  useEffect(() => {
    const cancelIdle = scheduleIdle(() => {
      prefetchSignatureEngine()
      prefetchPdfLib()
      prefetchTool('id-print-studio')
    }, 600)
    return () => {
      cancelIdle()
      onlineAbortRef.current?.abort()
      void closePdf(pdfDocRef.current)
      pdfDocRef.current = null
    }
  }, [])

  const runOnlineChainCheck = useCallback(async (certPems: string[]) => {
    onlineAbortRef.current?.abort()
    if (certPems.length === 0 || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setOnlineCheck(null)
      return
    }

    const controller = new AbortController()
    onlineAbortRef.current = controller
    setOnlineCheck({
      checking: true,
      rootTrusted: false,
      trustedRootName: null,
      chainVerified: false,
      revocationStatus: 'unavailable',
      checkedOnline: false,
    })

    try {
      const res = await fetch('/api/verify-cert-chain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ certPems }),
        signal: controller.signal,
      })
      if (!res.ok) {
        setOnlineCheck(null)
        return
      }
      const data = (await res.json()) as {
        rootTrusted?: boolean
        trustedRootName?: string | null
        chainVerified?: boolean
        revocationStatus?: 'good' | 'revoked' | 'unavailable'
      }
      if (!controller.signal.aborted) {
        setOnlineCheck({
          checking: false,
          rootTrusted: Boolean(data.rootTrusted),
          trustedRootName: data.trustedRootName ?? null,
          chainVerified: Boolean(data.chainVerified),
          revocationStatus: data.revocationStatus ?? 'unavailable',
          checkedOnline: true,
        })
      }
    } catch {
      if (!controller.signal.aborted) {
        setOnlineCheck(null)
      }
    }
  }, [])

  const renderPagePreview = useCallback(async (doc: PDFDocumentProxy, pageNum: number) => {
    const canvas = previewCanvasRef.current
    if (!canvas) return
    const page = await doc.getPage(pageNum)
    const baseViewport = page.getViewport({ scale: 1 })
    setPageSizePt({ w: baseViewport.width, h: baseViewport.height })

    const targetW = 720
    const scale = clampNumber(targetW / Math.max(1, baseViewport.width), 0.7, 2.2)
    const rendered = await renderPdfPageToCanvas(page, scale, '#ffffff')
    try {
      canvas.width = rendered.canvas.width
      canvas.height = rendered.canvas.height
      const ctx = canvas.getContext('2d')
      ctx?.drawImage(rendered.canvas, 0, 0)
    } finally {
      releaseCanvas(rendered.canvas)
    }
  }, [])

  const openForPreview = useCallback(
    async (buffer: ArrayBuffer, nextReport: PdfVerificationReport, password?: string) => {
      setPreviewLoading(true)
      setPasswordError(null)
      try {
        await closePdf(pdfDocRef.current)
        pdfDocRef.current = null
        const doc = await openPdf(buffer, password)
        pdfDocRef.current = doc
        setPageCount(doc.numPages)
        setPasswordNeeded(false)

        let targetPageNum = 1
        let foundRect: SignatureWidgetRect | undefined = nextReport.widgetRect

        for (let p = 1; p <= Math.min(doc.numPages, 8); p++) {
          const pg = await doc.getPage(p)
          try {
            const annots = (await pg.getAnnotations()) as PdfJsAnnotationLike[]
            const sigAnnot = annots.find(
              (a) =>
                a.subtype === 'Widget' &&
                (a.fieldType === 'Sig' || (a.fieldName && /sig/i.test(a.fieldName))) &&
                Array.isArray(a.rect) &&
                a.rect.length === 4,
            )
            if (sigAnnot?.rect) {
              const [rx1, ry1, rx2, ry2] = sigAnnot.rect
              const rw = Math.abs(rx2 - rx1)
              const rh = Math.abs(ry2 - ry1)
              if (rw >= 20 && rh >= 12) {
                foundRect = {
                  x1: Math.min(rx1, rx2),
                  y1: Math.min(ry1, ry2),
                  x2: Math.max(rx1, rx2),
                  y2: Math.max(ry1, ry2),
                }
                targetPageNum = p
                break
              }
            }
          } finally {
            pg.cleanup()
          }
        }

        setActivePage(targetPageNum)
        setDetectedWidgetRect(foundRect)

        const targetPage = await doc.getPage(targetPageNum)
        const vp = targetPage.getViewport({ scale: 1 })
        setPageSizePt({ w: vp.width, h: vp.height })

        const boxAspect = computeAdobeStampAspect(foundRect)
        if (foundRect && vp.width > 0 && vp.height > 0) {
          const bleedX = 1.5 / vp.width
          const bleedY = 1.5 / vp.height
          const wPct = clampNumber((foundRect.x2 - foundRect.x1) / vp.width + bleedX * 2, 0.16, 0.62)
          const xPct = clampNumber(foundRect.x1 / vp.width - bleedX, 0.01, 1 - wPct - 0.01)
          const hPct = wPct * boxAspect * (vp.width / vp.height)
          const yPct = clampNumber(1 - foundRect.y2 / vp.height - bleedY, 0.01, 1 - hPct - 0.01)
          setPlacement({ xPct, yPct, wPct })
        } else {
          setPlacement({ xPct: 0.56, yPct: 0.72, wPct: 0.34 })
        }
        targetPage.cleanup()

        requestAnimationFrame(() => {
          if (pdfDocRef.current === doc) {
            void renderPagePreview(doc, targetPageNum)
          }
        })
      } catch (err) {
        if (isPasswordPdfError(err)) {
          setPasswordNeeded(true)
          if (password) {
            setPasswordError('Incorrect password. Please try again.')
          }
        } else {
          setError(friendlyPdfError(err))
        }
      } finally {
        setPreviewLoading(false)
      }
    },
    [renderPagePreview],
  )

  useEffect(() => {
    const doc = pdfDocRef.current
    if (!doc || pageCount === 0 || passwordNeeded) return
    void renderPagePreview(doc, activePage)
  }, [activePage, pageCount, passwordNeeded, renderPagePreview])

  const handleFiles = useCallback(
    async (files: FileList) => {
      const selected = files[0]
      if (!selected) return
      if (!isPdfFile(selected)) {
        setError('Please select a valid PDF file.')
        return
      }

      onlineAbortRef.current?.abort()
      cachedVerifiedRef.current = null
      setFile(selected)
      setError(null)
      setReport(null)
      setOnlineCheck(null)
      setExpandedSig(null)
      setPasswordNeeded(false)
      setPasswordError(null)
      setPageCount(0)
      setAppliedVerify(false)
      setVerifyPopoverOpen(false)
      setDetectedWidgetRect(undefined)
      setStampMode('adobe')
      setStampScale(100)
      setVerifying(true)

      try {
        const [buffer, { verifyPdfSignatures }] = await Promise.all([
          selected.arrayBuffer(),
          import('@/lib/pdf-signature-verify'),
        ])
        setPdfBuffer(buffer)
        const nextReport = verifyPdfSignatures(buffer)
        setReport(nextReport)

        const validSig = nextReport.signatures.find((s) => s.integrityValid)
        if (validSig) {
          void openForPreview(buffer, nextReport)
          prefetchPdfLib()
          prefetchTool('id-print-studio')
          if (validSig.certPems.length > 0) {
            void runOnlineChainCheck(validSig.certPems)
          }
        }
      } catch (err) {
        setError(friendlyPdfError(err))
      } finally {
        setVerifying(false)
      }
    },
    [openForPreview, runOnlineChainCheck],
  )

  const handleReset = useCallback(() => {
    onlineAbortRef.current?.abort()
    cachedVerifiedRef.current = null
    void closePdf(pdfDocRef.current)
    pdfDocRef.current = null
    setFile(null)
    setPdfBuffer(null)
    setReport(null)
    setOnlineCheck(null)
    setError(null)
    setPasswordNeeded(false)
    setPasswordError(null)
    setPageCount(0)
    setExpandedSig(null)
    setAppliedVerify(false)
    setVerifyPopoverOpen(false)
    setDetectedWidgetRect(undefined)
  }, [])

  const baseWPct = stampMode === 'tick-only' ? Math.min(0.14, placement.wPct * 0.44) : placement.wPct
  const effectiveWPct = clampNumber(baseWPct * (stampScale / 100), 0.06, 0.72)
  const effectiveHPct =
    effectiveWPct * stampAspect * (pageSizePt.w / Math.max(1, pageSizePt.h))
  const clampedXPct = clampNumber(placement.xPct, 0.01, Math.max(0.01, 0.99 - effectiveWPct))
  const clampedYPct = clampNumber(placement.yPct, 0.01, Math.max(0.01, 0.99 - effectiveHPct))

  const switchStampMode = useCallback(
    (nextMode: AdobeStampMode) => {
      if (nextMode === stampMode) return
      const curBaseW =
        stampMode === 'tick-only' ? Math.min(0.14, placement.wPct * 0.44) : placement.wPct
      const curW = clampNumber(curBaseW * (stampScale / 100), 0.06, 0.72)
      const nextBaseW =
        nextMode === 'tick-only' ? Math.min(0.14, placement.wPct * 0.44) : placement.wPct
      const nextW = clampNumber(nextBaseW * (stampScale / 100), 0.06, 0.72)
      const centerX = placement.xPct + curW / 2
      setPlacement((prev) => ({
        ...prev,
        xPct: clampNumber(centerX - nextW / 2, 0.01, Math.max(0.01, 0.99 - nextW)),
      }))
      setStampMode(nextMode)
      cachedVerifiedRef.current = null
    },
    [placement.wPct, placement.xPct, stampMode, stampScale],
  )

  const handleConfirmVerifyClick = useCallback(() => {
    setVerifyPopoverOpen(false)
    setAppliedVerify(true)
    cachedVerifiedRef.current = null
    toast.success('Signature verified — ready to print.')
  }, [])

  const handleStampPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originXPct: clampedXPct,
      originYPct: clampedYPct,
    }
  }

  const handleStampPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    const container = previewContainerRef.current
    if (!drag || drag.pointerId !== e.pointerId || !container) return
    const rect = container.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const dx = (e.clientX - drag.startX) / rect.width
    const dy = (e.clientY - drag.startY) / rect.height
    setPlacement((prev) => ({
      ...prev,
      xPct: clampNumber(drag.originXPct + dx, 0.01, Math.max(0.01, 0.99 - effectiveWPct)),
      yPct: clampNumber(drag.originYPct + dy, 0.01, Math.max(0.01, 0.99 - effectiveHPct)),
    }))
    cachedVerifiedRef.current = null
  }

  const handleStampPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null
    }
  }

  /**
   * Renders the verified print stream on-demand (just like Adobe Reader's print renderer)
   * without ever modifying the user's original PDF bytes.
   */
  const buildVerifiedPrintBlob = async (): Promise<{ blob: Blob; filename: string } | null> => {
    if (!pdfBuffer || !file || !primaryValidSig || !stampPreviewUrl) return null
    const cacheKey = `${file.name}|${activePage}|${stampMode}|${solidWhiteBg}|${clampedXPct.toFixed(4)}|${clampedYPct.toFixed(4)}|${effectiveWPct.toFixed(4)}`
    if (cachedVerifiedRef.current?.key === cacheKey) {
      return {
        blob: cachedVerifiedRef.current.blob,
        filename: cachedVerifiedRef.current.filename,
      }
    }

    const [{ PDFDocument }, stampBytes] = await Promise.all([
      import('pdf-lib'),
      Promise.resolve(dataUrlToUint8Array(stampPreviewUrl)),
    ])
    let outBytes: Uint8Array

    const buildViaPdfJsRaster = async (): Promise<Uint8Array> => {
      const doc = pdfDocRef.current
      if (!doc) throw new Error('Unlock the PDF with its password first.')
      const outDoc = await PDFDocument.create()
      const stampImg = await outDoc.embedPng(stampBytes)

      for (let p = 1; p <= doc.numPages; p++) {
        const pdfPage = await doc.getPage(p)
        const baseVp = pdfPage.getViewport({ scale: 1 })
        const maxDim = Math.max(baseVp.width, baseVp.height, 1)
        const renderScale = clampNumber(2400 / maxDim, 2.0, 3.6)
        const { canvas, widthPt, heightPt } = await renderPdfPageToCanvas(
          pdfPage,
          renderScale,
          '#ffffff',
        )
        try {
          const pageBlob = await canvasToBlob(canvas, 'image/jpeg', 0.92)
          const pageImg = await outDoc.embedJpg(new Uint8Array(await pageBlob.arrayBuffer()))
          const outPage = outDoc.addPage([widthPt, heightPt])
          outPage.drawImage(pageImg, { x: 0, y: 0, width: widthPt, height: heightPt })

          if (p === activePage) {
            const drawW = widthPt * effectiveWPct
            const drawH = drawW * stampAspect
            const drawX = widthPt * clampedXPct
            const drawY = heightPt - heightPt * clampedYPct - drawH
            outPage.drawImage(stampImg, {
              x: drawX,
              y: drawY,
              width: drawW,
              height: drawH,
            })
          }
        } finally {
          releaseCanvas(canvas)
        }
      }
      return outDoc.save({ useObjectStreams: true })
    }

    if (report?.isEncryptedHeader) {
      outBytes = await buildViaPdfJsRaster()
    } else {
      try {
        const pdfDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: false })
        const stampImg = await pdfDoc.embedPng(stampBytes)
        const pages = pdfDoc.getPages()
        const targetPage = pages[Math.min(activePage - 1, pages.length - 1)]
        const { width: widthPt, height: heightPt } = targetPage.getSize()
        const drawW = widthPt * effectiveWPct
        const drawH = drawW * stampAspect
        const drawX = widthPt * clampedXPct
        const drawY = heightPt - heightPt * clampedYPct - drawH
        targetPage.drawImage(stampImg, {
          x: drawX,
          y: drawY,
          width: drawW,
          height: drawH,
        })
        outBytes = await pdfDoc.save({ useObjectStreams: true })
      } catch {
        outBytes = await buildViaPdfJsRaster()
      }
    }

    const blob = toPdfBlob(outBytes)
    const filename = prefixedToolFilename(
      customerName,
      baseName(file.name, 'Document'),
      'Verified',
      'pdf',
    )
    cachedVerifiedRef.current = { key: cacheKey, blob, filename }
    return { blob, filename }
  }

  const handleDirectAction = async (action: DirectActionType) => {
    setDirectBusy(action)
    setError(null)
    try {
      const result = await buildVerifiedPrintBlob()
      if (!result) return

      if (action === 'print-studio') {
        if (!onOpenInPrintStudio) return
        const verifiedFile = new File([result.blob], result.filename, {
          type: 'application/pdf',
        })
        const presetId: DocPresetId | undefined = isAadhaarSignature(
          primaryValidSig?.signer.commonName,
          primaryValidSig?.authorityLabel,
        )
          ? 'big-aadhaar'
          : undefined
        onOpenInPrintStudio(verifiedFile, presetId)
        toast.success(
          presetId === 'big-aadhaar'
            ? 'Opened in Print Studio with Big Aadhaar preset.'
            : 'Opened verified PDF in Print Studio.',
        )
      } else if (action === 'print') {
        const res = await printPdfBlob(result.blob, result.filename)
        toast.success(
          res === 'printed'
            ? 'Opening print dialog with green tick…'
            : 'Print preview unavailable — verified copy downloaded.',
        )
      } else if (action === 'download') {
        triggerDownload(result.blob, result.filename)
        toast.success(`Saved ${result.filename}`)
      } else {
        const res = await shareFileBlob(result.blob, result.filename, 'Verified PDF')
        if (res === 'shared') toast.success('Shared successfully.')
        else if (res === 'downloaded') toast.success(`Saved ${result.filename}`)
      }
    } catch (err) {
      setError(friendlyPdfError(err))
    } finally {
      setDirectBusy(null)
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4">
      {error && <ToolErrorBanner message={error} />}

      {!file ? (
        <FileDropZone
          accept="application/pdf,.pdf"
          icon="pdf"
          title="Drop signed PDF to verify"
          hint="Original e-Aadhaar, e-Ration, e-PAN or govt certificates"
          onFiles={handleFiles}
        />
      ) : (
        <div className="space-y-4">
          {/* Active File Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e0e4f8] bg-white px-4 py-3 shadow-[0_4px_18px_rgba(9,29,189,0.05)]">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#029E76]/12 text-[#029E76]">
                <FileCheck2 className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-[#141413]">{file.name}</p>
                <p className="text-xs text-[#5a5a6a]">
                  {formatBytes(file.size)}
                  {report?.isEncryptedHeader ? ' · Password-protected' : ''}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleReset}
              className="rounded-full"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Change PDF
            </Button>
          </div>

          {verifying && (
            <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-[#e0e4f8] bg-white p-8 text-sm font-semibold text-[#091DBD]">
              <Loader2 className="h-5 w-5 animate-spin" />
              Checking signature…
            </div>
          )}

          {report && (
            <>
              {/* Compact Verdict Banner */}
              <div
                className={cn(
                  'flex items-center gap-3 rounded-2xl border px-4 py-3.5',
                  isRevoked || report.overallStatus === 'tampered'
                    ? 'border-red-300 bg-red-50'
                    : report.overallStatus === 'valid' || effectiveRootTrusted
                      ? 'border-[#029E76]/35 bg-[#029E76]/8'
                      : report.overallStatus === 'unverified-ca'
                        ? 'border-[#091DBD]/30 bg-[#091DBD]/6'
                        : 'border-[#DB7532]/35 bg-[#DB7532]/8',
                )}
              >
                <div
                  className={cn(
                    'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white',
                    isRevoked || report.overallStatus === 'tampered'
                      ? 'bg-red-600'
                      : report.overallStatus === 'valid' || effectiveRootTrusted
                        ? 'bg-[#029E76]'
                        : report.overallStatus === 'unverified-ca'
                          ? 'bg-[#091DBD]'
                          : 'bg-[#DB7532]',
                  )}
                >
                  {isRevoked || report.overallStatus === 'tampered' ? (
                    <ShieldAlert className="h-5 w-5" />
                  ) : report.overallStatus === 'valid' || effectiveRootTrusted ? (
                    <ShieldCheck className="h-5 w-5" />
                  ) : report.overallStatus === 'unverified-ca' ? (
                    <ShieldQuestion className="h-5 w-5" />
                  ) : (
                    <AlertTriangle className="h-5 w-5" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-bold text-[#141413] sm:text-base">
                    {isRevoked
                      ? 'Certificate Revoked'
                      : report.overallStatus === 'tampered'
                        ? 'Invalid or Modified File'
                        : report.overallStatus === 'valid' || effectiveRootTrusted
                          ? 'Signature Valid'
                          : report.overallStatus === 'unverified-ca'
                            ? 'Document Unmodified · Unrecognized CA'
                            : 'No Digital Signature Found'}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#5a5a6a]">
                    {isRevoked
                      ? 'Issuer CA has revoked this certificate.'
                      : report.overallStatus === 'tampered'
                        ? 'PDF was altered after signing.'
                        : report.overallStatus === 'valid' || effectiveRootTrusted
                          ? appliedVerify
                            ? effectiveRootName
                              ? `Verified against ${effectiveRootName} · Original PDF untouched.`
                              : 'Verified view active · Original PDF untouched.'
                            : 'Click the ? box on the PDF to verify & print.'
                          : report.overallStatus === 'unverified-ca'
                            ? 'File is unmodified, but issuer CA is not in CCA India trust store.'
                            : 'Original digital signature missing — file may have been scanned, unlocked, or printed to PDF.'}
                  </p>
                </div>
              </div>

              {/* Per-Signature Summary Card */}
              {report.signatures.map((sig) => {
                const isExpanded = expandedSig === sig.index
                const sigRootTrusted = sig.rootTrusted || (sig.index === primaryValidSig?.index && Boolean(onlineCheck?.rootTrusted))
                const sigRootLabel =
                  sig.trustedRootName ??
                  (sig.index === primaryValidSig?.index ? onlineCheck?.trustedRootName : undefined)
                return (
                  <section
                    key={sig.index}
                    className="rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_20px_rgba(9,29,189,0.05)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {sig.authorityLabel && (
                            <span className="rounded-full bg-[#029E76]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#016b50]">
                              {sig.authorityLabel}
                            </span>
                          )}
                          <span className="text-[11px] font-medium text-[#5a5a6a]">
                            {formatDisplayDate(sig.signingTime)}
                          </span>
                        </div>
                        <h3 className="mt-1.5 text-sm font-bold text-[#141413]">
                          {sig.signer.commonName}
                        </h3>
                      </div>

                      <button
                        type="button"
                        onClick={() => setExpandedSig(isExpanded ? null : sig.index)}
                        className="inline-flex items-center gap-1 rounded-full bg-[#f4f5fb] px-3 py-1.5 text-xs font-semibold text-[#091DBD] transition-colors hover:bg-[#e8ecfc]"
                      >
                        Details
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                          sig.digestMatches
                            ? 'bg-[#029E76]/15 text-[#016b50]'
                            : 'bg-red-100 text-red-700',
                        )}
                      >
                        <Check className="h-3 w-3" />
                        {sig.digestMatches ? `${sig.digestAlgorithm} OK` : 'Hash Mismatch'}
                      </span>

                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                          sig.cryptoSignatureValid
                            ? 'bg-[#029E76]/15 text-[#016b50]'
                            : 'bg-red-100 text-red-700',
                        )}
                      >
                        <Check className="h-3 w-3" />
                        {sig.cryptoSignatureValid ? sig.keyAlgorithm : 'Crypto Failed'}
                      </span>

                      {sigRootTrusted && sigRootLabel && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#029E76]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#016b50]">
                          <ShieldCheck className="h-3 w-3" />
                          {sigRootLabel} Root
                        </span>
                      )}

                      {sig.index === primaryValidSig?.index && onlineCheck?.checking && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#f4f5fb] px-2.5 py-0.5 text-[11px] font-semibold text-[#5a5a6a]">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Checking CA…
                        </span>
                      )}

                      {sig.index === primaryValidSig?.index &&
                        onlineCheck?.revocationStatus === 'good' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#029E76]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#016b50]">
                            <Globe className="h-3 w-3" />
                            Not Revoked
                          </span>
                        )}

                      {sig.index === primaryValidSig?.index &&
                        onlineCheck?.revocationStatus === 'revoked' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
                            <ShieldAlert className="h-3 w-3" />
                            Revoked
                          </span>
                        )}

                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                          sig.coversWholeDocument
                            ? 'bg-[#091DBD]/12 text-[#091DBD]'
                            : 'bg-[#DB7532]/15 text-[#8a3a0a]',
                        )}
                      >
                        {sig.coversWholeDocument ? 'Full Document' : 'Modified After Sign'}
                      </span>

                      {sig.isExpiredNow && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#f4f5fb] px-2.5 py-0.5 text-[11px] font-semibold text-[#5a5a6a]">
                          Cert Expired ({formatShortDate(sig.validTo)})
                        </span>
                      )}
                    </div>

                    {sig.errorMessage && (
                      <p className="mt-2.5 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">
                        {sig.errorMessage}
                      </p>
                    )}

                    {isExpanded && (
                      <dl className="mt-3 grid grid-cols-1 gap-2.5 rounded-xl bg-[#f4f5fb] p-3.5 text-xs sm:grid-cols-2">
                        <div>
                          <dt className="text-[11px] font-semibold text-[#5a5a6a]">Issuer CA</dt>
                          <dd className="mt-0.5 font-medium text-[#141413]">
                            {sig.issuer.commonName}
                            {sig.issuer.organization ? ` (${sig.issuer.organization})` : ''}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-semibold text-[#5a5a6a]">
                            CCA India Root Chain
                          </dt>
                          <dd className="mt-0.5 font-medium text-[#141413]">
                            {sigRootTrusted && sigRootLabel
                              ? `${sigRootLabel} (Verified)`
                              : sig.chainVerified
                                ? 'Intermediate verified'
                                : 'Root not bundled in PDF'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-semibold text-[#5a5a6a]">Validity</dt>
                          <dd className="mt-0.5 font-medium text-[#141413]">
                            {formatShortDate(sig.validFrom)} → {formatShortDate(sig.validTo)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] font-semibold text-[#5a5a6a]">Algorithm</dt>
                          <dd className="mt-0.5 font-medium text-[#141413]">
                            {sig.digestAlgorithm} · {sig.keyAlgorithm}
                          </dd>
                        </div>
                        {sig.certSerialHex && (
                          <div className="sm:col-span-2">
                            <dt className="text-[11px] font-semibold text-[#5a5a6a]">Serial</dt>
                            <dd className="mt-0.5 break-all font-mono text-[11px] text-[#141413]">
                              {sig.certSerialHex}
                            </dd>
                          </div>
                        )}
                      </dl>
                    )}
                  </section>
                )
              })}

              {/* Interactive Adobe-Style Click-to-Verify Viewer & Direct Print */}
              {primaryValidSig && !isRevoked && (
                <section className="rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_24px_rgba(9,29,189,0.06)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#141413]">
                      {appliedVerify ? (
                        <CheckCircle2 className="h-4 w-4 text-[#029E76]" />
                      ) : (
                        <MousePointerClick className="h-4 w-4 text-[#091DBD]" />
                      )}
                      {appliedVerify ? 'Verified View' : 'Click ? on PDF to Verify'}
                    </h3>

                    {appliedVerify && (
                      <div className="inline-flex items-center gap-1.5">
                        <div className="inline-flex rounded-full bg-[#f4f5fb] p-0.5">
                          <button
                            type="button"
                            onClick={() => switchStampMode('adobe')}
                            className={cn(
                              'rounded-full px-3 py-1 text-[11px] font-semibold transition-colors',
                              stampMode === 'adobe'
                                ? 'bg-[#091DBD] text-white'
                                : 'text-[#5a5a6a] hover:text-[#141413]',
                            )}
                          >
                            Adobe Style
                          </button>
                          <button
                            type="button"
                            onClick={() => switchStampMode('tick-only')}
                            className={cn(
                              'rounded-full px-3 py-1 text-[11px] font-semibold transition-colors',
                              stampMode === 'tick-only'
                                ? 'bg-[#091DBD] text-white'
                                : 'text-[#5a5a6a] hover:text-[#141413]',
                            )}
                          >
                            Tick Only
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setAppliedVerify(false)
                            setVerifyPopoverOpen(false)
                            cachedVerifiedRef.current = null
                          }}
                          className="rounded-full bg-[#f4f5fb] px-2.5 py-1 text-[11px] font-semibold text-[#5a5a6a] hover:text-[#141413]"
                        >
                          Show ?
                        </button>
                      </div>
                    )}
                  </div>

                  {passwordNeeded && pdfBuffer && report && (
                    <div className="mt-3.5">
                      <PdfPasswordCard
                        filename={file.name}
                        error={passwordError}
                        loading={previewLoading}
                        onSubmit={(pw) => void openForPreview(pdfBuffer, report, pw)}
                        onCancel={() => setPasswordNeeded(false)}
                      />
                    </div>
                  )}

                  {previewLoading && !passwordNeeded && (
                    <div className="mt-3.5 flex items-center justify-center gap-2 rounded-xl bg-[#f4f5fb] py-10 text-xs font-semibold text-[#091DBD]">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Loading preview…
                    </div>
                  )}

                  {!passwordNeeded && pageCount > 0 && (
                    <div className="mt-3.5 space-y-3.5">
                      {/* Compact Controls */}
                      {(appliedVerify || pageCount > 1) && (
                        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-[#f4f5fb] px-3 py-2.5">
                          {appliedVerify ? (
                            <>
                              <div className="flex items-center gap-2">
                                <label
                                  htmlFor="verify-stamp-scale"
                                  className="text-xs font-semibold text-[#141413]"
                                >
                                  Size {stampScale}%
                                </label>
                                <input
                                  id="verify-stamp-scale"
                                  type="range"
                                  min={60}
                                  max={160}
                                  step={5}
                                  value={stampScale}
                                  onChange={(e) => {
                                    setStampScale(Number(e.target.value))
                                    cachedVerifiedRef.current = null
                                  }}
                                  className="h-2 w-24 accent-[#091DBD] sm:w-32"
                                />
                              </div>

                              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#141413]">
                                <input
                                  type="checkbox"
                                  checked={solidWhiteBg}
                                  onChange={(e) => {
                                    setSolidWhiteBg(e.target.checked)
                                    cachedVerifiedRef.current = null
                                  }}
                                  className="h-4 w-4 accent-[#029E76]"
                                />
                                Hide yellow ?
                              </label>
                            </>
                          ) : (
                            <span className="text-xs font-medium text-[#5a5a6a]">
                              Page {activePage} of {pageCount}
                            </span>
                          )}

                          {pageCount > 1 && (
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                disabled={activePage <= 1}
                                onClick={() => {
                                  setActivePage((p) => Math.max(1, p - 1))
                                  cachedVerifiedRef.current = null
                                }}
                                aria-label="Previous page"
                                className="h-7 w-7 rounded-full"
                              >
                                <ChevronLeft className="h-3.5 w-3.5" />
                              </Button>
                              <span className="px-1 text-xs font-semibold text-[#141413]">
                                {activePage}/{pageCount}
                              </span>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                disabled={activePage >= pageCount}
                                onClick={() => {
                                  setActivePage((p) => Math.min(pageCount, p + 1))
                                  cachedVerifiedRef.current = null
                                }}
                                aria-label="Next page"
                                className="h-7 w-7 rounded-full"
                              >
                                <ChevronRight className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Interactive PDF Page Viewer (original file untouched) */}
                      <div className="flex justify-center rounded-xl border border-[#e0e4f8] bg-[#f4f5fb] p-2.5 sm:p-3">
                        <div
                          ref={previewContainerRef}
                          className="relative w-full max-w-[560px] select-none rounded-lg bg-white shadow-md"
                        >
                          <canvas
                            ref={previewCanvasRef}
                            className="block h-auto w-full rounded-lg"
                          />

                          {/* BEFORE VERIFY: Interactive Click Target right on top of the PDF's '?' box */}
                          {!appliedVerify && (
                            <div
                              style={{
                                left: `${clampedXPct * 100}%`,
                                top: `${clampedYPct * 100}%`,
                                width: `${effectiveWPct * 100}%`,
                                height: `${effectiveHPct * 100}%`,
                              }}
                              className="absolute z-10"
                            >
                              <button
                                type="button"
                                onClick={() => setVerifyPopoverOpen((v) => !v)}
                                aria-label="Click signature box to verify"
                                className="group relative h-full w-full cursor-pointer rounded-sm border-2 border-dashed border-[#091DBD] bg-[#091DBD]/5 transition-colors hover:bg-[#091DBD]/10 focus:outline-none focus:ring-2 focus:ring-[#091DBD]"
                              >
                                {!verifyPopoverOpen && (
                                  <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#091DBD] px-2.5 py-0.5 text-[10px] font-semibold text-white shadow-sm">
                                    Click ? to Verify
                                  </span>
                                )}
                              </button>

                              {/* Adobe-style Verify Now Popup right over the '?' box */}
                              {verifyPopoverOpen && (
                                <div
                                  role="dialog"
                                  aria-label="Verify digital signature"
                                  className="absolute right-0 top-[calc(100%+8px)] z-20 w-60 rounded-2xl border border-[#e0e4f8] bg-white p-3.5 shadow-[0_12px_32px_rgba(9,29,189,0.18)] sm:w-64"
                                >
                                  <div className="flex items-start gap-2">
                                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#029E76]/15 text-[#029E76]">
                                      <ShieldCheck className="h-4 w-4" />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-[#141413]">
                                        Signature Valid
                                      </p>
                                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#5a5a6a]">
                                        {primaryValidSig.signer.commonName}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="mt-3 flex items-center gap-2">
                                    <Button
                                      type="button"
                                      size="sm"
                                      onClick={handleConfirmVerifyClick}
                                      className="h-8 flex-1 rounded-full bg-[#029E76] text-xs font-semibold text-white hover:bg-[#018562]"
                                    >
                                      <Check className="h-3.5 w-3.5" />
                                      Verify Now
                                    </Button>
                                    <button
                                      type="button"
                                      onClick={() => setVerifyPopoverOpen(false)}
                                      className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-[#5a5a6a] hover:bg-[#f4f5fb]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {/* AFTER VERIFY: Exact Adobe Reader 'Signature valid' + 3D Green Checkmark */}
                          {appliedVerify && stampPreviewUrl && (
                            <div
                              onPointerDown={handleStampPointerDown}
                              onPointerMove={handleStampPointerMove}
                              onPointerUp={handleStampPointerUp}
                              onPointerCancel={handleStampPointerUp}
                              style={{
                                left: `${clampedXPct * 100}%`,
                                top: `${clampedYPct * 100}%`,
                                width: `${effectiveWPct * 100}%`,
                              }}
                              className="absolute z-10 cursor-grab touch-none transition-shadow hover:outline hover:outline-1 hover:outline-dashed hover:outline-[#029E76] active:cursor-grabbing"
                              title="Drag to fine-tune position"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={stampPreviewUrl}
                                alt="Verified Adobe signature"
                                draggable={false}
                                className="block h-auto w-full"
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Adobe-Style Direct Print & Save Actions (Original PDF never altered) */}
                      {!appliedVerify ? (
                        <Button
                          type="button"
                          onClick={handleConfirmVerifyClick}
                          className="h-11 w-full rounded-full bg-[#029E76] text-sm font-semibold text-white hover:bg-[#018562]"
                        >
                          <ShieldCheck className="h-4 w-4" />
                          Verify Signature Now
                        </Button>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            onClick={() => void handleDirectAction('print')}
                            disabled={directBusy !== null}
                            className="h-11 flex-1 rounded-full bg-[#091DBD] text-sm font-semibold text-white hover:bg-[#071696]"
                          >
                            {directBusy === 'print' ? (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin" />
                                Preparing Print…
                              </>
                            ) : (
                              <>
                                <Printer className="h-4 w-4" />
                                Print Verified PDF
                              </>
                            )}
                          </Button>

                          {onOpenInPrintStudio && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => void handleDirectAction('print-studio')}
                              onMouseEnter={() => prefetchTool('id-print-studio')}
                              disabled={directBusy !== null}
                              className="h-11 rounded-full border-[#091DBD] px-4 text-sm font-semibold text-[#091DBD] hover:bg-[#f0f2ff]"
                            >
                              {directBusy === 'print-studio' ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Crop className="h-4 w-4" />
                              )}
                              Crop in Print Studio
                            </Button>
                          )}

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void handleDirectAction('download')}
                            disabled={directBusy !== null}
                            className="h-11 rounded-full border-[#e0e4f8] px-4 text-sm font-semibold text-[#141413] hover:bg-[#f4f5fb]"
                          >
                            {directBusy === 'download' ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Download className="h-4 w-4" />
                            )}
                            Save Copy
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void handleDirectAction('share')}
                            disabled={directBusy !== null}
                            aria-label="Share verified PDF"
                            className="h-11 rounded-full border-[#e0e4f8] px-4 text-sm font-semibold text-[#141413] hover:bg-[#f4f5fb]"
                          >
                            {directBusy === 'share' ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Share2 className="h-4 w-4" />
                            )}
                            Share
                          </Button>
                        </div>
                      )}

                      <p className="text-center text-[11px] text-[#5a5a6a]">
                        Original PDF is never altered — green tick renders only for view & print.
                      </p>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
