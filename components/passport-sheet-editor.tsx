'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Crop,
  Download,
  Loader2,
  Minus,
  Plus,
  Printer,
  Grid2x2,
  Scissors,
  Square,
  Share2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/i18n'
import { getImageDimensions } from '@/lib/image-utils'
import {
  PASSPORT_PHOTO_SPECS,
  buildPassportSheetPdf,
  computePassportSheetLayout,
  passportSheetFileName,
  printPdfBlob,
  shareFileBlob,
  triggerDownload,
  type PassportPaperSize,
  type PassportPhotoSpec,
} from '@/lib/pdf-utils'
import { cn } from '@/lib/utils'

interface PassportSheetEditorProps {
  src: string
  customerName: string
  /** Locked print spec ID from the Crop page (e.g. '35x45', '31x39', 'free'). */
  specId?: string
  /** Returns to the Crop page to re-frame or change crop size. */
  onRecrop?: () => void
  onBack: () => void
}

const QUICK_COPY_PRESETS = [4, 6, 8, 9, 12, 20]
const CROP_DPI = 300
const mmToPx = (mm: number) => Math.round((mm / 25.4) * CROP_DPI)

function specFromNaturalDims(w: number, h: number, allowPresetMatch: boolean): PassportPhotoSpec {
  if (allowPresetMatch) {
    for (const spec of PASSPORT_PHOTO_SPECS) {
      const expectedW = mmToPx(spec.widthMM)
      const expectedH = mmToPx(spec.heightMM)
      if (Math.abs(w - expectedW) <= 4 && Math.abs(h - expectedH) <= 4) {
        return spec
      }
    }
  }
  const ratio = w / Math.max(1, h)
  let widthMM: number
  let heightMM: number
  if (ratio <= 1) {
    heightMM = 45
    widthMM = Math.max(18, Math.round(45 * ratio * 2) / 2)
  } else {
    widthMM = 45
    heightMM = Math.max(18, Math.round((45 / ratio) * 2) / 2)
  }
  return {
    id: 'free',
    label: `Custom (${widthMM} × ${heightMM} mm)`,
    widthMM,
    heightMM,
  }
}

export function PassportSheetEditor({
  src,
  customerName,
  specId,
  onRecrop,
  onBack,
}: PassportSheetEditorProps) {
  const matchedPreset = specId
    ? PASSPORT_PHOTO_SPECS.find((s) => s.id === specId) ?? null
    : null
  const initialSpec = matchedPreset ?? PASSPORT_PHOTO_SPECS[0]
  const defaultPaper: PassportPaperSize = initialSpec.id === '31x39' ? 'a5' : '4x6'

  const [photoSpec, setPhotoSpec] = useState<PassportPhotoSpec>(initialSpec)
  const [paper, setPaper] = useState<PassportPaperSize>(defaultPaper)
  const [copies, setCopies] = useState<number>(() => {
    const initial = computePassportSheetLayout(
      defaultPaper,
      initialSpec.widthMM,
      initialSpec.heightMM,
      99,
      initialSpec.gapMM,
    )
    return initial.maxCopies
  })
  const [blackBorder, setBlackBorder] = useState<boolean>(true)
  const [cutLines, setCutLines] = useState<boolean>(true)
  const [busy, setBusy] = useState<'download' | 'print' | 'share' | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const update = () => {
      setStageSize({ w: el.clientWidth, h: el.clientHeight })
    }
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Resolve exact locked dimensions when photo was Free-Cropped or came from a legacy session.
  useEffect(() => {
    if (matchedPreset) return
    let cancelled = false
    void getImageDimensions(src)
      .then(({ width, height }) => {
        if (cancelled) return
        const resolved = specFromNaturalDims(width, height, !specId)
        const nextPaper: PassportPaperSize = resolved.id === '31x39' ? 'a5' : '4x6'
        const nextLayout = computePassportSheetLayout(
          nextPaper,
          resolved.widthMM,
          resolved.heightMM,
          99,
          resolved.gapMM,
        )
        setPhotoSpec(resolved)
        setPaper(nextPaper)
        setCopies(nextLayout.maxCopies)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [src, specId, matchedPreset])

  const layout = useMemo(
    () =>
      computePassportSheetLayout(
        paper,
        photoSpec.widthMM,
        photoSpec.heightMM,
        copies,
        photoSpec.gapMM,
      ),
    [paper, photoSpec, copies],
  )

  const handlePaperChange = (nextPaper: PassportPaperSize) => {
    const wasFullSheet = layout.activeCopies >= layout.maxCopies
    setPaper(nextPaper)
    const nextLayout = computePassportSheetLayout(
      nextPaper,
      photoSpec.widthMM,
      photoSpec.heightMM,
      99,
      photoSpec.gapMM,
    )
    if (wasFullSheet || copies > nextLayout.maxCopies) {
      setCopies(nextLayout.maxCopies)
    }
  }

  const setSafeCopies = (val: number) => {
    if (!Number.isFinite(val)) return
    setCopies(Math.min(layout.maxCopies, Math.max(1, Math.round(val))))
  }

  const handleDownloadPdf = async () => {
    setBusy('download')
    try {
      const blob = await buildPassportSheetPdf(
        src,
        paper,
        photoSpec.widthMM,
        photoSpec.heightMM,
        layout.activeCopies,
        { blackBorder, cutLines, gapMM: photoSpec.gapMM },
      )
      const filename = passportSheetFileName(customerName, paper, layout.activeCopies)
      triggerDownload(blob, filename)
      toast.success(`Saved ${filename} (${formatBytes(blob.size)})`)
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not build Passport Sheet PDF.'
      toast.error(message)
    } finally {
      setBusy(null)
    }
  }

  const handlePrint = async () => {
    setBusy('print')
    try {
      const blob = await buildPassportSheetPdf(
        src,
        paper,
        photoSpec.widthMM,
        photoSpec.heightMM,
        layout.activeCopies,
        { blackBorder, cutLines, gapMM: photoSpec.gapMM },
      )
      const filename = passportSheetFileName(customerName, paper, layout.activeCopies)
      const outcome = await printPdfBlob(blob, filename)
      if (outcome === 'downloaded') {
        toast.message('Opened download — print the saved PDF directly.')
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not prepare print sheet.'
      toast.error(message)
    } finally {
      setBusy(null)
    }
  }

  const handleShare = async () => {
    setBusy('share')
    try {
      const blob = await buildPassportSheetPdf(
        src,
        paper,
        photoSpec.widthMM,
        photoSpec.heightMM,
        layout.activeCopies,
        { blackBorder, cutLines, gapMM: photoSpec.gapMM },
      )
      const filename = passportSheetFileName(customerName, paper, layout.activeCopies)
      const outcome = await shareFileBlob(blob, filename, `${customerName} Passport Sheet`)
      if (outcome === 'downloaded') {
        toast.success(`Saved ${filename} (${formatBytes(blob.size)})`)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not share Passport Sheet.'
      toast.error(message)
    } finally {
      setBusy(null)
    }
  }

  const availableQuickPresets = QUICK_COPY_PRESETS.filter(
    (count) => count <= layout.maxCopies,
  )

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-[#f4f5fb] text-[#141413]">
      {/* Top Bar */}
      <div className="border-b border-[#e8eaf6] bg-white">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label="Back"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-[#141413] sm:text-base">
                Passport Photo Sheet
              </p>
              <p className="truncate text-xs text-[#5a5a6a]">
                {photoSpec.widthMM}×{photoSpec.heightMM} mm · {layout.cols}×{layout.usedRows} grid ·{' '}
                {layout.activeCopies}/{layout.maxCopies} pcs
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {onRecrop && (
              <button
                type="button"
                onClick={onRecrop}
                disabled={busy !== null}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#091DBD] bg-white px-3 text-xs font-semibold text-[#091DBD] transition-colors hover:bg-[#091DBD] hover:text-white disabled:opacity-50"
              >
                <Crop className="h-3.5 w-3.5" />
                Recrop
              </button>
            )}
            <span className="hidden shrink-0 items-center gap-1 rounded-full bg-[#091DBD]/10 px-3 py-1 text-xs font-semibold text-[#091DBD] sm:inline-flex">
              <Grid2x2 className="h-3.5 w-3.5" />
              {paper === 'a4' ? 'A4' : paper === 'a5' ? 'A5' : '4×6 in'}
            </span>
          </div>
        </div>
      </div>

      {/* Main Responsive Split: Stacked on Mobile, Side-by-Side Studio on Tablet/PC */}
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col lg:grid lg:grid-cols-12">
        {/* Controls Panel (Top on Mobile, Left Sidebar on PC) */}
        <aside className="flex flex-col justify-between gap-4 border-b border-[#e8eaf6] bg-white px-4 py-3 lg:col-span-5 lg:border-b-0 lg:border-r lg:p-6 xl:col-span-4">
          <div className="space-y-3.5 lg:space-y-5">
            {/* Paper Size (Photo size stays locked to the exact crop size) */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider text-[#5a5a6a]">
                  Paper Size
                </p>
                <span className="rounded-full bg-[#f4f5fb] px-2.5 py-0.5 text-[11px] font-semibold text-[#5a5a6a]">
                  Photo: {photoSpec.widthMM}×{photoSpec.heightMM} mm
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-full bg-[#f4f5fb] p-1">
                <button
                  type="button"
                  onClick={() => handlePaperChange('4x6')}
                  className={cn(
                    'rounded-full px-2.5 py-1.5 text-xs font-semibold transition-all lg:py-2',
                    paper === '4x6'
                      ? 'bg-[#091DBD] text-white shadow-xs'
                      : 'text-[#5a5a6a] hover:text-[#141413]',
                  )}
                >
                  4×6
                </button>
                <button
                  type="button"
                  onClick={() => handlePaperChange('a5')}
                  className={cn(
                    'rounded-full px-2.5 py-1.5 text-xs font-semibold transition-all lg:py-2',
                    paper === 'a5'
                      ? 'bg-[#091DBD] text-white shadow-xs'
                      : 'text-[#5a5a6a] hover:text-[#141413]',
                  )}
                >
                  A5
                </button>
                <button
                  type="button"
                  onClick={() => handlePaperChange('a4')}
                  className={cn(
                    'rounded-full px-2.5 py-1.5 text-xs font-semibold transition-all lg:py-2',
                    paper === 'a4'
                      ? 'bg-[#091DBD] text-white shadow-xs'
                      : 'text-[#5a5a6a] hover:text-[#141413]',
                  )}
                >
                  A4
                </button>
              </div>
            </div>

            {/* Copies & Border */}
            <div>
              <p className="mb-1.5 hidden text-xs font-bold uppercase tracking-wider text-[#5a5a6a] lg:block">
                Copies & Border
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {availableQuickPresets.map((count) => {
                    const active = layout.activeCopies === count
                    return (
                      <button
                        key={count}
                        type="button"
                        onClick={() => setSafeCopies(count)}
                        className={cn(
                          'h-8 rounded-full px-3 text-xs font-semibold transition-colors',
                          active
                            ? 'bg-[#091DBD] text-white'
                            : 'border border-[#e0e4f8] bg-white text-[#141413] hover:border-[#091DBD]/50',
                        )}
                      >
                        {count}
                      </button>
                    )
                  })}
                  {!availableQuickPresets.includes(layout.maxCopies) && (
                    <button
                      type="button"
                      onClick={() => setSafeCopies(layout.maxCopies)}
                      className={cn(
                        'h-8 rounded-full px-3 text-xs font-semibold transition-colors',
                        layout.activeCopies === layout.maxCopies
                          ? 'bg-[#091DBD] text-white'
                          : 'border border-[#e0e4f8] bg-white text-[#141413] hover:border-[#091DBD]/50',
                      )}
                    >
                      Full ({layout.maxCopies})
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {/* Manual stepper */}
                  <div className="inline-flex items-center rounded-full border border-[#e0e4f8] bg-[#f4f5fb] p-0.5">
                    <button
                      type="button"
                      onClick={() => setSafeCopies(layout.activeCopies - 1)}
                      disabled={layout.activeCopies <= 1}
                      aria-label="Decrease copies"
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#141413] shadow-xs transition-colors hover:text-[#091DBD] disabled:opacity-40"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={layout.maxCopies}
                      value={layout.activeCopies}
                      onChange={(e) => {
                        const parsed = parseInt(e.target.value, 10)
                        if (!Number.isNaN(parsed)) setSafeCopies(parsed)
                      }}
                      aria-label="Number of copies"
                      className="w-10 bg-transparent text-center text-xs font-bold text-[#141413] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <button
                      type="button"
                      onClick={() => setSafeCopies(layout.activeCopies + 1)}
                      disabled={layout.activeCopies >= layout.maxCopies}
                      aria-label="Increase copies"
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#141413] shadow-xs transition-colors hover:text-[#091DBD] disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Black Stroke Toggle */}
                  <button
                    type="button"
                    onClick={() => setBlackBorder((prev) => !prev)}
                    aria-pressed={blackBorder}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors',
                      blackBorder
                        ? 'border-[#141413] bg-[#141413] text-white'
                        : 'border-[#e0e4f8] bg-white text-[#5a5a6a]',
                    )}
                    title="Toggle black border"
                  >
                    <Square className="h-3.5 w-3.5" />
                    Border
                  </button>

                  {/* Dashed Cutting Guide Lines Toggle */}
                  <button
                    type="button"
                    onClick={() => setCutLines((prev) => !prev)}
                    aria-pressed={cutLines}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors',
                      cutLines
                        ? 'border-[#091DBD] bg-[#091DBD] text-white'
                        : 'border-[#e0e4f8] bg-white text-[#5a5a6a]',
                    )}
                    title="Toggle dashed cutting lines around selected photos"
                  >
                    <Scissors className="h-3.5 w-3.5" />
                    Cut Lines
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Desktop Actions inside Sidebar (lg+) */}
          <div className="hidden flex-col gap-2.5 border-t border-[#e8eaf6] pt-4 lg:flex">
            <Button
              type="button"
              disabled={busy !== null}
              onClick={handleDownloadPdf}
              className="h-12 w-full rounded-full text-sm font-semibold"
            >
              {busy === 'download' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              Download PDF ({layout.activeCopies} pcs)
            </Button>
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                type="button"
                variant="outline"
                disabled={busy !== null}
                onClick={handlePrint}
                className="h-11 rounded-full text-sm font-semibold"
              >
                {busy === 'print' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Printer className="h-4 w-4" />
                )}
                Print
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy !== null}
                onClick={handleShare}
                className="h-11 rounded-full text-sm font-semibold"
              >
                {busy === 'share' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Share2 className="h-4 w-4" />
                )}
                Share
              </Button>
            </div>
          </div>
        </aside>

        {/* Live True-Scale Paper Preview Stage */}
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-4 sm:p-6 lg:col-span-7 lg:p-8 xl:col-span-8">
          <div
            ref={stageRef}
            className="flex min-h-[220px] w-full flex-1 items-center justify-center overflow-hidden"
          >
            {(() => {
              const paperRatio = layout.paperWidthMM / layout.paperHeightMM
              const maxW = Math.min(
                stageSize.w > 0 ? stageSize.w : 320,
                layout.orientation === 'landscape' ? 540 : 460,
              )
              const maxH = stageSize.h > 0 ? stageSize.h : 420
              let paperPxW = maxW
              let paperPxH = paperPxW / paperRatio
              if (paperPxH > maxH) {
                paperPxH = maxH
                paperPxW = paperPxH * paperRatio
              }
              return (
                <div
                  className="relative shrink-0 overflow-hidden rounded-sm border border-[#e0e4f8] bg-white shadow-[0_12px_36px_rgba(9,29,189,0.14)]"
                  style={{
                    width: `${Math.max(1, Math.floor(paperPxW))}px`,
                    height: `${Math.max(1, Math.floor(paperPxH))}px`,
                  }}
                >
                  {layout.boxes.map((box, idx) => (
                    <div
                      key={idx}
                      className="absolute overflow-hidden bg-white"
                      style={{
                        left: `${(box.xMM / layout.paperWidthMM) * 100}%`,
                        top: `${(box.yMM / layout.paperHeightMM) * 100}%`,
                        width: `${(box.wMM / layout.paperWidthMM) * 100}%`,
                        height: `${(box.hMM / layout.paperHeightMM) * 100}%`,
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={src}
                        alt={`Passport copy ${idx + 1}`}
                        className="h-full w-full object-contain"
                      />
                      {blackBorder && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 border border-black"
                        />
                      )}
                    </div>
                  ))}

                  {/* Dashed Scissor Cutting Lines Overlay (Strictly around selected photos) */}
                  {cutLines && (
                    <svg
                      viewBox={`0 0 ${layout.paperWidthMM} ${layout.paperHeightMM}`}
                      preserveAspectRatio="none"
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 h-full w-full"
                    >
                      {layout.cutLines.map((line, idx) => (
                        <line
                          key={idx}
                          x1={line.x1MM}
                          y1={line.y1MM}
                          x2={line.x2MM}
                          y2={line.y2MM}
                          stroke="#6b7280"
                          strokeWidth="1"
                          strokeDasharray="4 3"
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                    </svg>
                  )}
                </div>
              )
            })()}
          </div>
          <p className="mt-2.5 shrink-0 text-center text-xs font-medium text-[#5a5a6a]">
            {paper === 'a4' ? 'A4' : paper === 'a5' ? 'A5' : '4×6 in'} · {photoSpec.widthMM}×
            {photoSpec.heightMM} mm · {blackBorder ? 'Border ON' : 'Border OFF'} ·{' '}
            {cutLines ? 'Cut Lines ON' : 'Cut Lines OFF'}
          </p>
        </div>
      </div>

      {/* Mobile & Tablet Footer Actions (< lg) */}
      <div className="border-t border-[#e8eaf6] bg-white px-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-3 lg:hidden">
        <div className="mx-auto flex w-full max-w-xl gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={busy !== null}
            onClick={handlePrint}
            className="h-12 flex-1 rounded-full text-sm font-semibold"
          >
            {busy === 'print' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Printer className="h-4 w-4" />
            )}
            Print
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy !== null}
            onClick={handleShare}
            className="h-12 flex-1 rounded-full text-sm font-semibold"
          >
            {busy === 'share' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Share2 className="h-4 w-4" />
            )}
            Share
          </Button>
          <Button
            type="button"
            disabled={busy !== null}
            onClick={handleDownloadPdf}
            className="h-12 flex-[1.7] rounded-full text-sm font-semibold"
          >
            {busy === 'download' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            PDF ({layout.activeCopies} pcs)
          </Button>
        </div>
      </div>
    </div>
  )
}
