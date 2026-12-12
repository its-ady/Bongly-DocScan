'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PDFDocument } from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileCheck2,
  Info,
  Loader2,
  Move,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  FileDropZone,
  PdfExportActions,
  PdfPasswordCard,
  ToolErrorBanner,
  prefixedToolFilename,
  type PdfExportActionType,
} from '@/components/tools/tool-shared'
import { clampNumber, dataUrlToUint8Array, isPdfFile, toPdfBlob } from '@/lib/file-utils'
import { formatBytes } from '@/lib/i18n'
import {
  verifyPdfSignatures,
  type PdfVerificationReport,
  type VerifiedPdfSignature,
} from '@/lib/pdf-signature-verify'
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
  })
}

/**
 * Renders a razor-sharp 4× high-DPI PNG of the Adobe-style Green Tick verification
 * badge populated with real verified signer & certificate metadata.
 */
function renderVerifiedTickStampDataUrl(
  sig: VerifiedPdfSignature,
  solidWhiteBg: boolean,
): string {
  const W = 960
  const H = 360
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!

  if (solidWhiteBg) {
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, W, H)
  }

  // Crisp subtle green frame
  ctx.strokeStyle = 'rgba(2, 158, 118, 0.35)'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.roundRect(6, 6, W - 12, H - 12, 22)
  ctx.stroke()

  // Left emerald green checkmark circle (authentic print clarity)
  const cx = 132
  const cy = H / 2
  const r = 82

  ctx.fillStyle = 'rgba(2, 158, 118, 0.14)'
  ctx.beginPath()
  ctx.arc(cx, cy, r + 14, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = '#029E76'
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fill()

  // Bold white checkmark inside circle
  ctx.strokeStyle = '#FFFFFF'
  ctx.lineWidth = 20
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(cx - 38, cy + 4)
  ctx.lineTo(cx - 10, cy + 32)
  ctx.lineTo(cx + 42, cy - 28)
  ctx.stroke()

  // Right verified text block
  const tx = 252
  const maxTextW = W - tx - 32

  ctx.fillStyle = '#016b50'
  ctx.font = '700 46px Sora, system-ui, -apple-system, sans-serif'
  ctx.fillText('Signature Valid', tx, 94, maxTextW)

  ctx.fillStyle = '#141413'
  ctx.font = '600 29px Sora, system-ui, -apple-system, sans-serif'
  const signerLine = `Digitally signed by ${sig.signer.commonName}`
  ctx.fillText(signerLine, tx, 152, maxTextW)

  ctx.fillStyle = '#3f3f4a'
  ctx.font = '500 24px Sora, system-ui, -apple-system, sans-serif'
  const dateLine = sig.signingTime
    ? `Date: ${formatDisplayDate(sig.signingTime)}`
    : `Valid until: ${formatShortDate(sig.validTo)}`
  ctx.fillText(dateLine, tx, 204, maxTextW)

  const issuerLine = `Issuer: ${sig.issuer.organization || sig.issuer.commonName}`
  ctx.fillText(issuerLine, tx, 248, maxTextW)

  ctx.fillStyle = '#029E76'
  ctx.font = '600 22px Sora, system-ui, -apple-system, sans-serif'
  const footerLine = sig.authorityLabel
    ? `Verified (${sig.digestAlgorithm}) · ${sig.authorityLabel}`
    : `Cryptographic integrity verified (${sig.digestAlgorithm})`
  ctx.fillText(footerLine, tx, 300, maxTextW)

  const dataUrl = canvas.toDataURL('image/png')
  releaseCanvas(canvas)
  return dataUrl
}

interface StampPlacement {
  /** Normalized 0..1 top-left coordinates on the PDF page */
  xPct: number
  yPct: number
  /** Normalized 0..1 width relative to page width */
  wPct: number
}

export function PdfVerifyTool({ customerName }: { customerName?: string }) {
  const [file, setFile] = useState<File | null>(null)
  const [pdfBuffer, setPdfBuffer] = useState<ArrayBuffer | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [report, setReport] = useState<PdfVerificationReport | null>(null)
  const [expandedSig, setExpandedSig] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Preview & Print-Ready Green Tick Copy state
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const previewContainerRef = useRef<HTMLDivElement | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [activePage, setActivePage] = useState(1)
  const [pageSizePt, setPageSizePt] = useState<{ w: number; h: number }>({ w: 595, h: 842 })
  const [previewLoading, setPreviewLoading] = useState(false)
  const [passwordNeeded, setPasswordNeeded] = useState(false)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [solidWhiteBg, setSolidWhiteBg] = useState(true)
  const [stampScale, setStampScale] = useState(100)
  const [placement, setPlacement] = useState<StampPlacement>({
    xPct: 0.56,
    yPct: 0.72,
    wPct: 0.36,
  })
  const [buildingCopy, setBuildingCopy] = useState(false)
  const [exportBlob, setExportBlob] = useState<{ blob: Blob; filename: string } | null>(null)
  const [actionBusy, setActionBusy] = useState<PdfExportActionType | null>(null)

  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originXPct: number
    originYPct: number
  } | null>(null)

  const primaryValidSig = report?.signatures.find((s) => s.integrityValid) ?? null

  const stampPreviewUrl = useMemo(() => {
    if (!primaryValidSig || typeof document === 'undefined') return null
    return renderVerifiedTickStampDataUrl(primaryValidSig, solidWhiteBg)
  }, [primaryValidSig, solidWhiteBg])

  useEffect(() => {
    return () => {
      void closePdf(pdfDocRef.current)
      pdfDocRef.current = null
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
        setActivePage(1)
        setPasswordNeeded(false)

        // Snap stamp automatically onto detected /Rect signature box if available
        const firstPage = await doc.getPage(1)
        const vp = firstPage.getViewport({ scale: 1 })
        setPageSizePt({ w: vp.width, h: vp.height })

        if (nextReport.widgetRect && vp.width > 0 && vp.height > 0) {
          const r = nextReport.widgetRect
          const wPct = clampNumber((r.x2 - r.x1) / vp.width, 0.2, 0.55)
          const xPct = clampNumber(r.x1 / vp.width, 0.02, 1 - wPct - 0.02)
          // Convert PDF bottom-left y2 to screen top-left yPct
          const hPct = wPct * (360 / 960) * (vp.width / vp.height)
          const yPct = clampNumber(1 - r.y2 / vp.height, 0.02, 1 - hPct - 0.02)
          setPlacement({ xPct, yPct, wPct })
        } else {
          setPlacement({ xPct: 0.56, yPct: 0.72, wPct: 0.36 })
        }
        firstPage.cleanup()

        // Allow canvas element to mount then draw
        requestAnimationFrame(() => {
          if (pdfDocRef.current === doc) {
            void renderPagePreview(doc, 1)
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

      setFile(selected)
      setError(null)
      setReport(null)
      setExpandedSig(null)
      setExportBlob(null)
      setPasswordNeeded(false)
      setPasswordError(null)
      setPageCount(0)
      setStampScale(100)
      setVerifying(true)

      try {
        const buffer = await selected.arrayBuffer()
        setPdfBuffer(buffer)
        const nextReport = verifyPdfSignatures(buffer)
        setReport(nextReport)

        const hasIntegrityPass = nextReport.signatures.some((s) => s.integrityValid)
        if (hasIntegrityPass) {
          void openForPreview(buffer, nextReport)
        }
      } catch (err) {
        setError(friendlyPdfError(err))
      } finally {
        setVerifying(false)
      }
    },
    [openForPreview],
  )

  const handleReset = useCallback(() => {
    void closePdf(pdfDocRef.current)
    pdfDocRef.current = null
    setFile(null)
    setPdfBuffer(null)
    setReport(null)
    setError(null)
    setExportBlob(null)
    setPasswordNeeded(false)
    setPasswordError(null)
    setPageCount(0)
    setExpandedSig(null)
  }, [])

  const effectiveWPct = clampNumber(placement.wPct * (stampScale / 100), 0.16, 0.72)
  const effectiveHPct =
    effectiveWPct * (360 / 960) * (pageSizePt.w / Math.max(1, pageSizePt.h))
  const clampedXPct = clampNumber(placement.xPct, 0.01, Math.max(0.01, 0.99 - effectiveWPct))
  const clampedYPct = clampNumber(placement.yPct, 0.01, Math.max(0.01, 0.99 - effectiveHPct))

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
    setExportBlob(null)
  }

  const handleStampPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null
    }
  }

  const handleBuildVerifiedCopy = async () => {
    if (!pdfBuffer || !file || !primaryValidSig || !stampPreviewUrl) return
    setBuildingCopy(true)
    setError(null)
    try {
      const stampBytes = dataUrlToUint8Array(stampPreviewUrl)
      let outBytes: Uint8Array

      if (report?.isEncryptedHeader) {
        // Unlocked encrypted PDF (e.g. e-Aadhaar / e-PAN): render crisp high-DPI pages via pdf.js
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
              const drawH = drawW * (360 / 960)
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
        outBytes = await outDoc.save({ useObjectStreams: true })
      } else {
        // Unencrypted PDF: overlay stamp directly onto original vector page
        const pdfDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: false })
        const stampImg = await pdfDoc.embedPng(stampBytes)
        const pages = pdfDoc.getPages()
        const targetPage = pages[Math.min(activePage - 1, pages.length - 1)]
        const { width: widthPt, height: heightPt } = targetPage.getSize()
        const drawW = widthPt * effectiveWPct
        const drawH = drawW * (360 / 960)
        const drawX = widthPt * clampedXPct
        const drawY = heightPt - heightPt * clampedYPct - drawH
        targetPage.drawImage(stampImg, {
          x: drawX,
          y: drawY,
          width: drawW,
          height: drawH,
        })
        outBytes = await pdfDoc.save({ useObjectStreams: true })
      }

      const blob = toPdfBlob(outBytes)
      const filename = prefixedToolFilename(
        customerName,
        baseName(file.name, 'Document'),
        'Verified',
        'pdf',
      )
      setExportBlob({ blob, filename })
      toast.success('Print-ready verified PDF created.')
    } catch (err) {
      setError(friendlyPdfError(err))
    } finally {
      setBuildingCopy(false)
    }
  }

  const handleExportAction = async (type: PdfExportActionType) => {
    if (!exportBlob) return
    setActionBusy(type)
    try {
      if (type === 'download') {
        triggerDownload(exportBlob.blob, exportBlob.filename)
        toast.success(`Downloaded ${exportBlob.filename}`)
      } else if (type === 'print') {
        const res = await printPdfBlob(exportBlob.blob, exportBlob.filename)
        toast.success(
          res === 'printed'
            ? 'Opening print dialog…'
            : 'Print preview unavailable — PDF downloaded.',
        )
      } else {
        const res = await shareFileBlob(exportBlob.blob, exportBlob.filename, 'Verified PDF')
        if (res === 'shared') toast.success('Shared successfully.')
        else if (res === 'downloaded') toast.success(`Downloaded ${exportBlob.filename}`)
      }
    } finally {
      setActionBusy(null)
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4">
      {error && <ToolErrorBanner message={error} />}

      {!file ? (
        <div className="space-y-4">
          <FileDropZone
            accept="application/pdf,.pdf"
            icon="pdf"
            title="Drop signed PDF to verify"
            hint="e-Aadhaar, e-Ration, e-PAN, Caste/Income certificates · 100% offline check"
            onFiles={handleFiles}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              {
                title: 'Tamper Detection',
                desc: 'Verifies SHA-256 hash & RSA signature bytes offline.',
              },
              {
                title: 'Indian Govt & CCA CAs',
                desc: 'Identifies UIDAI, WB Food, eMudhra, (n)Code & NIC certs.',
              },
              {
                title: 'Print-Ready Green Tick',
                desc: 'Replaces yellow ? with a crisp verified stamp for printing.',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_18px_rgba(9,29,189,0.04)]"
              >
                <p className="text-xs font-bold text-[#141413]">{item.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-[#5a5a6a]">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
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
                  {report?.isEncryptedHeader ? ' · Password-protected PDF' : ''}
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
              Verify another
            </Button>
          </div>

          {verifying && (
            <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-[#e0e4f8] bg-white p-8 text-sm font-semibold text-[#091DBD]">
              <Loader2 className="h-5 w-5 animate-spin" />
              Inspecting embedded PKCS#7 digital signatures…
            </div>
          )}

          {report && (
            <>
              {/* Overall Cryptographic Verdict Banner */}
              <div
                className={cn(
                  'rounded-2xl border p-4 sm:p-5',
                  report.overallStatus === 'valid'
                    ? 'border-[#029E76]/35 bg-[#029E76]/8'
                    : report.overallStatus === 'unverified-ca'
                      ? 'border-[#091DBD]/30 bg-[#091DBD]/6'
                      : report.overallStatus === 'tampered'
                        ? 'border-red-300 bg-red-50'
                        : 'border-[#DB7532]/35 bg-[#DB7532]/8',
                )}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={cn(
                      'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl',
                      report.overallStatus === 'valid'
                        ? 'bg-[#029E76] text-white'
                        : report.overallStatus === 'unverified-ca'
                          ? 'bg-[#091DBD] text-white'
                          : report.overallStatus === 'tampered'
                            ? 'bg-red-600 text-white'
                            : 'bg-[#DB7532] text-white',
                    )}
                  >
                    {report.overallStatus === 'valid' ? (
                      <ShieldCheck className="h-6 w-6" />
                    ) : report.overallStatus === 'unverified-ca' ? (
                      <ShieldQuestion className="h-6 w-6" />
                    ) : report.overallStatus === 'tampered' ? (
                      <ShieldAlert className="h-6 w-6" />
                    ) : (
                      <AlertTriangle className="h-6 w-6" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <h2 className="text-base font-bold text-[#141413]">
                      {report.overallStatus === 'valid'
                        ? 'Signature Valid · Document Unmodified'
                        : report.overallStatus === 'unverified-ca'
                          ? 'Document Unmodified · Unrecognized CA'
                          : report.overallStatus === 'tampered'
                            ? 'Warning: Signature Invalid or File Modified'
                            : 'No Digital Signature Found'}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#5a5a6a]">
                      {report.overallStatus === 'valid'
                        ? 'Cryptographic hash and RSA signature verified offline. Document bytes have not been altered since signing.'
                        : report.overallStatus === 'unverified-ca'
                          ? 'Cryptographic hash and signature passed (file is unmodified), but the signing certificate is self-signed or not from a built-in Indian CCA/Govt CA.'
                          : report.overallStatus === 'tampered'
                            ? 'This PDF does not match its embedded digital signature — the document was edited after signing or the signature is corrupted.'
                            : 'This PDF does not contain an embedded PKCS#7 / CMS digital signature (scanned or re-saved PDFs lose embedded digital signatures).'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Per-Signature Verification Cards */}
              {report.signatures.map((sig) => {
                const isExpanded = expandedSig === sig.index
                return (
                  <section
                    key={sig.index}
                    className="rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_20px_rgba(9,29,189,0.05)] sm:p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-[#f4f5fb] px-2.5 py-0.5 text-[11px] font-semibold text-[#5a5a6a]">
                            Signature #{sig.index}
                          </span>
                          {sig.authorityLabel && (
                            <span className="rounded-full bg-[#029E76]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#016b50]">
                              {sig.authorityLabel}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-2 text-sm font-bold text-[#141413] sm:text-base">
                          {sig.signer.commonName}
                        </h3>
                        {sig.signer.organization && (
                          <p className="text-xs text-[#5a5a6a]">{sig.signer.organization}</p>
                        )}
                      </div>

                      <div className="text-left sm:text-right">
                        <p className="text-[11px] font-medium text-[#5a5a6a]">Signed On</p>
                        <p className="text-xs font-semibold text-[#141413]">
                          {formatDisplayDate(sig.signingTime)}
                        </p>
                      </div>
                    </div>

                    {/* Verification Check Badges */}
                    <div className="mt-3.5 flex flex-wrap gap-2">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold',
                          sig.digestMatches
                            ? 'bg-[#029E76]/15 text-[#016b50]'
                            : 'bg-red-100 text-red-700',
                        )}
                      >
                        <Check className="h-3 w-3" />
                        {sig.digestMatches ? `${sig.digestAlgorithm} Hash OK` : 'Hash Mismatch'}
                      </span>

                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold',
                          sig.cryptoSignatureValid
                            ? 'bg-[#029E76]/15 text-[#016b50]'
                            : 'bg-red-100 text-red-700',
                        )}
                      >
                        <Check className="h-3 w-3" />
                        {sig.cryptoSignatureValid
                          ? `${sig.keyAlgorithm} Verified`
                          : 'Crypto Check Failed'}
                      </span>

                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold',
                          sig.coversWholeDocument
                            ? 'bg-[#091DBD]/12 text-[#091DBD]'
                            : 'bg-[#DB7532]/15 text-[#8a3a0a]',
                        )}
                      >
                        {sig.coversWholeDocument
                          ? 'Covers Full Document'
                          : 'Data Appended After Sign'}
                      </span>

                      {sig.isExpiredNow && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#f4f5fb] px-2.5 py-1 text-[11px] font-semibold text-[#5a5a6a]">
                          Cert Expired ({formatShortDate(sig.validTo)})
                        </span>
                      )}
                    </div>

                    {sig.errorMessage && (
                      <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">
                        {sig.errorMessage}
                      </p>
                    )}

                    {/* Expandable Technical Certificate Details */}
                    <button
                      type="button"
                      onClick={() => setExpandedSig(isExpanded ? null : sig.index)}
                      className="mt-3.5 inline-flex items-center gap-1 rounded-full bg-[#f4f5fb] px-3 py-1.5 text-xs font-semibold text-[#091DBD] transition-colors hover:bg-[#e8ecfc]"
                    >
                      {isExpanded ? (
                        <>
                          Hide Certificate Details
                          <ChevronUp className="h-3.5 w-3.5" />
                        </>
                      ) : (
                        <>
                          Certificate &amp; Crypto Details
                          <ChevronDown className="h-3.5 w-3.5" />
                        </>
                      )}
                    </button>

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
                            Certificate Validity
                          </dt>
                          <dd className="mt-0.5 font-medium text-[#141413]">
                            {formatShortDate(sig.validFrom)} → {formatShortDate(sig.validTo)}
                          </dd>
                        </div>
                        {sig.certSerialHex && (
                          <div>
                            <dt className="text-[11px] font-semibold text-[#5a5a6a]">
                              Serial Number
                            </dt>
                            <dd className="mt-0.5 break-all font-mono text-[11px] text-[#141413]">
                              {sig.certSerialHex}
                            </dd>
                          </div>
                        )}
                        <div>
                          <dt className="text-[11px] font-semibold text-[#5a5a6a]">
                            Algorithm &amp; Format
                          </dt>
                          <dd className="mt-0.5 font-medium text-[#141413]">
                            {sig.digestAlgorithm} · {sig.keyAlgorithm}
                            {sig.subFilter ? ` · ${sig.subFilter}` : ''}
                          </dd>
                        </div>
                        {sig.reason && (
                          <div>
                            <dt className="text-[11px] font-semibold text-[#5a5a6a]">Reason</dt>
                            <dd className="mt-0.5 font-medium text-[#141413]">{sig.reason}</dd>
                          </div>
                        )}
                        {sig.location && (
                          <div>
                            <dt className="text-[11px] font-semibold text-[#5a5a6a]">Location</dt>
                            <dd className="mt-0.5 font-medium text-[#141413]">{sig.location}</dd>
                          </div>
                        )}
                      </dl>
                    )}
                  </section>
                )
              })}

              {/* Print-Ready Green Tick Copy Builder (Only unlocked when integrity verified!) */}
              {primaryValidSig && (
                <section className="rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_24px_rgba(9,29,189,0.06)] sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="flex items-center gap-2 text-sm font-bold text-[#141413] sm:text-base">
                        <CheckCircle2 className="h-4.5 w-4.5 text-[#029E76]" />
                        Print-Ready Green Tick Copy
                      </h3>
                      <p className="mt-0.5 text-xs text-[#5a5a6a]">
                        Drag the verified green checkmark right over the yellow ? box, then
                        download or print.
                      </p>
                    </div>
                  </div>

                  {passwordNeeded && pdfBuffer && report && (
                    <div className="mt-4">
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
                    <div className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-[#f4f5fb] py-10 text-xs font-semibold text-[#091DBD]">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Loading PDF page preview…
                    </div>
                  )}

                  {!passwordNeeded && pageCount > 0 && (
                    <div className="mt-4 space-y-4">
                      {/* Interactive Controls */}
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#f4f5fb] p-3">
                        <div className="flex items-center gap-2.5">
                          <label
                            htmlFor="verify-stamp-scale"
                            className="text-xs font-semibold text-[#141413]"
                          >
                            Stamp Size ({stampScale}%)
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
                              setExportBlob(null)
                            }}
                            className="h-2 w-28 accent-[#091DBD] sm:w-36"
                          />
                        </div>

                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#141413]">
                          <input
                            type="checkbox"
                            checked={solidWhiteBg}
                            onChange={(e) => {
                              setSolidWhiteBg(e.target.checked)
                              setExportBlob(null)
                            }}
                            className="h-4 w-4 accent-[#029E76]"
                          />
                          Cover yellow ? underneath
                        </label>

                        {pageCount > 1 && (
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              disabled={activePage <= 1}
                              onClick={() => {
                                setActivePage((p) => Math.max(1, p - 1))
                                setExportBlob(null)
                              }}
                              aria-label="Previous page"
                              className="h-8 w-8 rounded-full"
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </Button>
                            <span className="text-xs font-semibold text-[#141413]">
                              Page {activePage} / {pageCount}
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              disabled={activePage >= pageCount}
                              onClick={() => {
                                setActivePage((p) => Math.min(pageCount, p + 1))
                                setExportBlob(null)
                              }}
                              aria-label="Next page"
                              className="h-8 w-8 rounded-full"
                            >
                              <ChevronRight className="h-4 w-4" />
                            </Button>
                          </div>
                        )}
                      </div>

                      {/* Interactive Page Canvas with Draggable Green Tick Overlay */}
                      <div className="flex justify-center rounded-xl border border-[#e0e4f8] bg-[#f4f5fb] p-3">
                        <div
                          ref={previewContainerRef}
                          className="relative w-full max-w-[560px] select-none overflow-hidden rounded-lg bg-white shadow-md"
                        >
                          <canvas
                            ref={previewCanvasRef}
                            className="block h-auto w-full"
                          />

                          {stampPreviewUrl && (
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
                              className="group absolute cursor-grab touch-none rounded-md ring-2 ring-[#029E76] ring-offset-1 active:cursor-grabbing"
                              title="Drag to align over signature box"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={stampPreviewUrl}
                                alt="Verified signature stamp overlay"
                                draggable={false}
                                className="block h-auto w-full rounded-sm"
                              />
                              <span className="pointer-events-none absolute -top-5 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-[#029E76] px-2 py-0.5 text-[10px] font-semibold text-white shadow">
                                <Move className="h-2.5 w-2.5" />
                                Drag to align
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Build & Export Controls */}
                      {!exportBlob ? (
                        <Button
                          type="button"
                          onClick={() => void handleBuildVerifiedCopy()}
                          disabled={buildingCopy}
                          className="h-11 w-full rounded-full bg-[#091DBD] text-sm font-semibold text-white hover:bg-[#071696]"
                        >
                          {buildingCopy ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Creating print-ready verified PDF…
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="h-4 w-4" />
                              Create Print-Ready Green Tick PDF
                            </>
                          )}
                        </Button>
                      ) : (
                        <div className="space-y-3 rounded-xl border border-[#029E76]/30 bg-[#029E76]/6 p-4">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-[#016b50]">
                              Ready: {exportBlob.filename} ({formatBytes(exportBlob.blob.size)})
                            </p>
                            <button
                              type="button"
                              onClick={() => setExportBlob(null)}
                              className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-[#091DBD] hover:bg-white"
                            >
                              Adjust position
                            </button>
                          </div>
                          <PdfExportActions
                            busyAction={actionBusy}
                            onDownload={() => void handleExportAction('download')}
                            onPrint={() => void handleExportAction('print')}
                            onShare={() => void handleExportAction('share')}
                          />
                        </div>
                      )}

                      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[#5a5a6a]">
                        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#091DBD]" />
                        <span>
                          The verified green tick copy is designed for printing and visual proof.
                          Live online revocation (CRL/OCSP) is not checked offline — keep the
                          original PDF when submitting digitally to portals requiring Adobe
                          cryptographic validation.
                        </span>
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
