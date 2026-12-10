'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  FileDown,
  FileText,
  Info,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import {
  FileDropZone,
  PDF_SIZE_PRESETS,
  PdfExportActions,
  PdfPasswordCard,
  TargetSizePicker,
  ToolErrorBanner,
  prefixedToolFilename,
  type PdfExportActionType,
} from '@/components/tools/tool-shared'
import { isPdfFile } from '@/lib/file-utils'
import { formatBytes } from '@/lib/i18n'
import {
  compressPdf,
  type PdfCompressResult,
  type PdfCompressStage,
} from '@/lib/pdf-compress'
import { friendlyPdfError, isAbortError, isPasswordPdfError } from '@/lib/pdfjs'
import { printPdfBlob, safeFileName, shareFileBlob, triggerDownload } from '@/lib/pdf-utils'
import { useSession } from '@/lib/session-store'
import { maxKBForExportSize } from '@/lib/types'
import { baseName } from '@/lib/tool-image-engine'
import { cn } from '@/lib/utils'

export function PdfResizerTool({ customerName }: { customerName?: string }) {
  const { exportSize } = useSession()
  const [file, setFile] = useState<File | null>(null)
  const [targetBytes, setTargetBytes] = useState<number | null>(() => {
    const kb = maxKBForExportSize(exportSize)
    return kb ? kb * 1024 : 200 * 1024
  })
  const [keepText, setKeepText] = useState(false)
  const [compressing, setCompressing] = useState(false)
  const [progress, setProgress] = useState(0)
  const [stage, setStage] = useState<PdfCompressStage>('inspect')
  const [result, setResult] = useState<(PdfCompressResult & { filename: string }) | null>(null)
  const [actionBusy, setActionBusy] = useState<PdfExportActionType | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [passwordNeeded, setPasswordNeeded] = useState(false)
  const [pdfPassword, setPdfPassword] = useState<string | undefined>(undefined)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const controllerRef = useRef<AbortController | null>(null)

  useEffect(() => () => controllerRef.current?.abort(), [])

  const handleFiles = useCallback((files: FileList) => {
    const selected = files[0]
    if (!selected) return
    if (!isPdfFile(selected)) {
      setError('Please select a valid PDF file.')
      return
    }
    setFile(selected)
    setError(null)
    setPasswordNeeded(false)
    setPdfPassword(undefined)
    setPasswordError(null)
    setResult(null)
    setProgress(0)
  }, [])

  const handleCompress = async (overridePassword?: string) => {
    if (!file || !targetBytes) return
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller

    const activePassword = overridePassword ?? pdfPassword
    setCompressing(true)
    setError(null)
    setPasswordError(null)
    setResult(null)
    setProgress(4)
    setStage('inspect')

    try {
      const buffer = await file.arrayBuffer()
      const output = await compressPdf(buffer, {
        targetBytes,
        keepText,
        password: activePassword,
        signal: controller.signal,
        onProgress: (pct, nextStage) => {
          if (controller.signal.aborted) return
          setProgress(pct)
          if (nextStage) setStage(nextStage)
        },
      })
      if (controller.signal.aborted) return

      const filename =
        output.method === 'original'
          ? `${safeFileName(baseName(file.name, 'Doc'), 'Doc', 24)}.pdf`
          : prefixedToolFilename(
              customerName,
              baseName(file.name, 'Doc'),
              'Min',
              'pdf',
            )

      if (overridePassword) setPdfPassword(overridePassword)
      setPasswordNeeded(false)
      setPasswordError(null)
      setResult({ ...output, filename })
      setProgress(100)
      toast.success('PDF compressed!')
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return
      if (isPasswordPdfError(err)) {
        setPasswordNeeded(true)
        setPasswordError(
          overridePassword ? 'Incorrect password. Please try again.' : null,
        )
        return
      }
      setError(friendlyPdfError(err))
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        setCompressing(false)
      }
    }
  }

  const handleCancel = () => {
    controllerRef.current?.abort()
    controllerRef.current = null
    setCompressing(false)
    setProgress(0)
  }

  const handleReset = () => {
    handleCancel()
    setFile(null)
    setResult(null)
    setError(null)
    setPasswordNeeded(false)
    setPdfPassword(undefined)
    setPasswordError(null)
  }

  const stageLabel: Record<PdfCompressStage, string> = {
    inspect: 'Checking PDF...',
    lossless: 'Lossless optimize...',
    images: 'Compressing images...',
    rasterize: 'Optimizing pages...',
  }

  const methodLabel: Record<PdfCompressResult['method'], string> = {
    original: 'Original file (unchanged)',
    optimized: 'Lossless — text kept intact',
    images: 'Images compressed — text selectable',
    'pages-as-images': 'Pages optimized as images',
  }

  if (!file) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
        <FileDropZone
          accept="application/pdf,.pdf"
          icon="pdf"
          title="Select PDF"
          hint="Any PDF · 100% on-device"
          onFiles={handleFiles}
        />
        {error && <ToolErrorBanner message={error} />}
      </div>
    )
  }

  if (passwordNeeded) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
        <PdfPasswordCard
          filename={file.name}
          loading={compressing}
          error={passwordError}
          submitLabel="Unlock & Compress"
          onSubmit={(pw) => void handleCompress(pw.trim())}
          onCancel={() => {
            handleCancel()
            setPasswordNeeded(false)
            setPasswordError(null)
          }}
        />
      </div>
    )
  }

  const savedPercent = result
    ? Math.max(0, Math.round((1 - result.blob.size / Math.max(1, file.size)) * 100))
    : 0

  return (
    <div className="mx-auto grid w-full max-w-5xl grid-cols-1 items-start gap-5 lg:grid-cols-12">
      {/* Left: File & Compression Settings */}
      <div className="flex flex-col gap-4 lg:col-span-7">
        {/* Selected PDF info */}
        <div className="flex items-center gap-3.5 rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_20px_rgba(9,29,189,0.05)]">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#DB7532]/12 text-[#DB7532]">
            <FileText className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-[#141413]">{file.name}</p>
            <p className="mt-0.5 text-xs tabular-nums text-[#5a5a6a]">
              Original: {formatBytes(file.size)}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleReset}
            className="shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Change
          </Button>
        </div>

        {/* Target Size Picker */}
        <TargetSizePicker
          presets={PDF_SIZE_PRESETS}
          selectedBytes={targetBytes}
          onSelect={setTargetBytes}
          disabled={compressing}
        />

        {/* Keep Text Selectable Pill Switch */}
        <button
          type="button"
          disabled={compressing}
          onClick={() => setKeepText((v) => !v)}
          className={cn(
            'flex items-center justify-between gap-3 rounded-2xl border p-4 text-left transition-colors',
            keepText
              ? 'border-[#091DBD]/40 bg-[#091DBD]/5'
              : 'border-[#e0e4f8] bg-white hover:bg-[#f4f5fb]/60',
          )}
        >
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#141413]">Keep text selectable</p>
            <p className="mt-0.5 text-xs text-[#5a5a6a]">
              Keeps text searchable (may not hit tiny KB targets).
            </p>
          </div>
          <span
            className={cn(
              'inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors',
              keepText ? 'bg-[#091DBD]' : 'bg-[#d4daf5]',
            )}
          >
            <span
              className={cn(
                'h-5 w-5 rounded-full bg-white shadow-xs transition-transform',
                keepText ? 'translate-x-5' : 'translate-x-0',
              )}
            />
          </span>
        </button>

        {/* Action Row */}
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="lg"
            onClick={() => void handleCompress()}
            disabled={!targetBytes || compressing}
            className="h-12 flex-1 rounded-full text-sm font-bold shadow-[0_6px_20px_rgba(9,29,189,0.22)]"
          >
            {compressing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {stageLabel[stage]}
              </>
            ) : (
              <>
                <FileDown className="h-4 w-4" />
                Compress PDF
              </>
            )}
          </Button>
          {compressing && (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={handleCancel}
              className="h-12 rounded-full border-[#DB7532]/40 text-[#DB7532] hover:bg-[#DB7532] hover:text-white"
            >
              <X className="h-4 w-4" />
              Cancel
            </Button>
          )}
        </div>

        {compressing && (
          <div className="space-y-1.5">
            <Progress value={progress} />
            <p className="text-center text-xs font-medium tabular-nums text-[#5a5a6a]">
              {stageLabel[stage]} ({progress}%)
            </p>
          </div>
        )}

        {error && <ToolErrorBanner message={error} />}
      </div>

      {/* Right: Result Card */}
      <div className="lg:col-span-5">
        {result ? (
          <div
            className={cn(
              'flex flex-col gap-4 rounded-2xl border bg-white p-5 shadow-[0_4px_24px_rgba(9,29,189,0.08)]',
              result.reachedTarget ? 'border-[#029E76]/45' : 'border-[#DB7532]/45',
            )}
          >
            <div className="flex items-start gap-3">
              <div
                className={cn(
                  'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white',
                  result.reachedTarget ? 'bg-[#029E76]' : 'bg-[#DB7532]',
                )}
              >
                {result.reachedTarget ? <Check className="h-5 w-5" /> : <Info className="h-5 w-5" />}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#141413]">
                  {result.method === 'original'
                    ? result.reachedTarget
                      ? 'Already under target'
                      : 'Already smallest size'
                    : result.reachedTarget
                      ? 'Compression complete'
                      : 'Smallest size reached'}
                </p>
                <p className="mt-1 text-xs tabular-nums text-[#5a5a6a]">
                  {formatBytes(file.size)} →{' '}
                  <strong className="text-[#141413]">{formatBytes(result.blob.size)}</strong>
                  {savedPercent > 0 && (
                    <span className="ml-1.5 font-bold text-[#016b50]">(-{savedPercent}%)</span>
                  )}
                </p>
                <p className="mt-1 text-[11px] font-medium text-[#5a5a6a]">
                  {result.pageCount} {result.pageCount === 1 ? 'page' : 'pages'} ·{' '}
                  {methodLabel[result.method]}
                </p>
                {!result.reachedTarget && keepText && (
                  <p className="mt-1.5 text-[11px] font-medium text-[#DB7532]">
                    Turn off &ldquo;Keep text selectable&rdquo; to shrink further.
                  </p>
                )}
              </div>
            </div>

            {/* Print + Share + Download (Shared Export Actions) */}
            <PdfExportActions
              layout="stacked"
              primaryAction="download"
              primaryVariant="green"
              busyAction={actionBusy}
              downloadLabel={`Download PDF (${formatBytes(result.blob.size)})`}
              onPrint={async () => {
                setActionBusy('print')
                try {
                  const res = await printPdfBlob(result.blob, result.filename)
                  if (res === 'downloaded') {
                    toast.message('Saved PDF for printing')
                  }
                } catch {
                  toast.error('Could not open print dialog.')
                } finally {
                  setActionBusy(null)
                }
              }}
              onShare={async () => {
                setActionBusy('share')
                try {
                  const res = await shareFileBlob(result.blob, result.filename, result.filename)
                  if (res === 'downloaded') toast.success('Saved')
                } catch {
                  toast.error('Could not share PDF.')
                } finally {
                  setActionBusy(null)
                }
              }}
              onDownload={() => triggerDownload(result.blob, result.filename)}
            />
          </div>
        ) : (
          <div className="rounded-2xl border border-[#e0e4f8] bg-white p-6 text-center shadow-[0_4px_20px_rgba(9,29,189,0.04)]">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f4f5fb] text-[#091DBD]">
              <FileDown className="h-6 w-6" />
            </div>
            <p className="text-sm font-bold text-[#141413]">3-Step Smart Compression</p>
            <p className="mt-1 text-xs leading-relaxed text-[#5a5a6a]">
              Pick your target KB/MB and tap Compress. Keeps text sharp whenever possible.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
