'use client'

import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  Download,
  Loader2,
  Minus,
  Plus,
  Printer,
  Grid2x2,
  Square,
  Share2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/i18n'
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
  initialSpecId?: string
  onBack: () => void
}

const QUICK_COPY_PRESETS = [3, 4, 6, 8, 12]

export function PassportSheetEditor({
  src,
  customerName,
  initialSpecId,
  onBack,
}: PassportSheetEditorProps) {
  const defaultSpec =
    PASSPORT_PHOTO_SPECS.find((s) => s.id === initialSpecId) ?? PASSPORT_PHOTO_SPECS[0]

  const [paper, setPaper] = useState<PassportPaperSize>('4x6')
  const [photoSpec, setPhotoSpec] = useState<PassportPhotoSpec>(defaultSpec)
  const [copies, setCopies] = useState<number>(() => {
    const initial = computePassportSheetLayout('4x6', defaultSpec.widthMM, defaultSpec.heightMM, 8)
    return Math.min(8, initial.maxCopies)
  })
  const [blackBorder, setBlackBorder] = useState<boolean>(true)
  const [busy, setBusy] = useState<'download' | 'print' | 'share' | null>(null)

  const layout = useMemo(
    () =>
      computePassportSheetLayout(
        paper,
        photoSpec.widthMM,
        photoSpec.heightMM,
        copies,
      ),
    [paper, photoSpec, copies],
  )

  const handlePaperChange = (nextPaper: PassportPaperSize) => {
    setPaper(nextPaper)
    const nextLayout = computePassportSheetLayout(
      nextPaper,
      photoSpec.widthMM,
      photoSpec.heightMM,
      copies,
    )
    if (copies > nextLayout.maxCopies) {
      setCopies(nextLayout.maxCopies)
    }
  }

  const handleSpecChange = (nextSpec: PassportPhotoSpec) => {
    setPhotoSpec(nextSpec)
    const nextLayout = computePassportSheetLayout(
      paper,
      nextSpec.widthMM,
      nextSpec.heightMM,
      copies,
    )
    if (copies > nextLayout.maxCopies) {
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
        { blackBorder },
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
        { blackBorder },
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
        { blackBorder },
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
                {layout.cols}×{layout.usedRows} grid · {layout.activeCopies}/{layout.maxCopies} pcs
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#091DBD]/10 px-3 py-1 text-xs font-semibold text-[#091DBD]">
            <Grid2x2 className="h-3.5 w-3.5" />
            {paper === 'a4' ? 'A4' : '4×6 in'}
          </span>
        </div>
      </div>

      {/* Main Responsive Split: Stacked on Mobile, Side-by-Side Studio on Tablet/PC */}
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col lg:grid lg:grid-cols-12">
        {/* Controls Panel (Top on Mobile, Left Sidebar on PC) */}
        <aside className="flex flex-col justify-between gap-4 border-b border-[#e8eaf6] bg-white px-4 py-3 lg:col-span-5 lg:border-b-0 lg:border-r lg:p-6 xl:col-span-4">
          <div className="space-y-3.5 lg:space-y-5">
            {/* Paper Size */}
            <div>
              <p className="mb-1.5 hidden text-xs font-bold uppercase tracking-wider text-[#5a5a6a] lg:block">
                Paper Size
              </p>
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center lg:flex-col lg:items-stretch">
                <div className="grid flex-1 grid-cols-2 gap-1.5 rounded-full bg-[#f4f5fb] p-1">
                  <button
                    type="button"
                    onClick={() => handlePaperChange('4x6')}
                    className={cn(
                      'rounded-full px-3 py-1.5 text-xs font-semibold transition-all lg:py-2',
                      paper === '4x6'
                        ? 'bg-[#091DBD] text-white shadow-xs'
                        : 'text-[#5a5a6a] hover:text-[#141413]',
                    )}
                  >
                    4×6 Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePaperChange('a4')}
                    className={cn(
                      'rounded-full px-3 py-1.5 text-xs font-semibold transition-all lg:py-2',
                      paper === 'a4'
                        ? 'bg-[#091DBD] text-white shadow-xs'
                        : 'text-[#5a5a6a] hover:text-[#141413]',
                    )}
                  >
                    A4 Paper
                  </button>
                </div>

                <div className="sm:w-56 lg:w-full">
                  <label htmlFor="passport-photo-spec" className="sr-only">
                    Photo print size
                  </label>
                  <select
                    id="passport-photo-spec"
                    value={photoSpec.id}
                    onChange={(e) => {
                      const found = PASSPORT_PHOTO_SPECS.find((s) => s.id === e.target.value)
                      if (found) handleSpecChange(found)
                    }}
                    className="h-9 w-full rounded-full border border-[#e0e4f8] bg-[#f4f5fb] px-3.5 text-xs font-semibold text-[#141413] outline-none focus:border-[#091DBD] lg:h-10"
                  >
                    {PASSPORT_PHOTO_SPECS.map((spec) => (
                      <option key={spec.id} value={spec.id}>
                        {spec.label}
                      </option>
                    ))}
                  </select>
                </div>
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
                      Max ({layout.maxCopies})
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
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto p-4 sm:p-6 lg:col-span-7 lg:p-10 xl:col-span-8">
          <div
            className="relative w-full overflow-hidden rounded-sm border border-[#e0e4f8] bg-white shadow-[0_12px_36px_rgba(9,29,189,0.14)]"
            style={{
              aspectRatio: `${layout.paperWidthMM} / ${layout.paperHeightMM}`,
              maxWidth: paper === '4x6' ? '520px' : '440px',
              maxHeight: '100%',
            }}
          >
            {layout.boxes.map((box, idx) => (
              <div
                key={idx}
                className="absolute box-border overflow-hidden bg-white"
                style={{
                  left: `${(box.xMM / layout.paperWidthMM) * 100}%`,
                  top: `${(box.yMM / layout.paperHeightMM) * 100}%`,
                  width: `${(box.wMM / layout.paperWidthMM) * 100}%`,
                  height: `${(box.hMM / layout.paperHeightMM) * 100}%`,
                  border: blackBorder ? '1.5px solid #000000' : undefined,
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={src}
                  alt={`Passport copy ${idx + 1}`}
                  className="h-full w-full object-cover"
                />
              </div>
            ))}
          </div>
          <p className="mt-3 text-center text-xs font-medium text-[#5a5a6a]">
            {paper === 'a4' ? 'A4' : '4×6 in'} · {photoSpec.widthMM}×{photoSpec.heightMM} mm ·{' '}
            {blackBorder ? 'Black Border ON' : 'Border OFF'}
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
