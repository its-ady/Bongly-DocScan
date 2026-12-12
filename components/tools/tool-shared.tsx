'use client'

import { useRef, useState } from 'react'
import {
  AlertCircle,
  Download,
  Eye,
  EyeOff,
  FileDown,
  FilePlus2,
  FileSignature,
  ImageDown,
  Loader2,
  Lock,
  Printer,
  Share2,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import { safeFileName } from '@/lib/pdf-utils'
import { cn } from '@/lib/utils'

export type ToolId =
  | 'image-resizer'
  | 'pdf-resizer'
  | 'image-to-pdf'
  | 'pdf-signer'
  | 'pdf-verify'
  | 'id-print-studio'

export interface ToolMeta {
  id: ToolId
  icon: typeof ImageDown
  accent: 'blue' | 'orange' | 'green'
  title: string
  shortTitle: string
  desc: string
}

export const QUICK_TOOLS: ToolMeta[] = [
  {
    id: 'image-resizer',
    icon: ImageDown,
    accent: 'blue',
    title: 'Image Resizer',
    shortTitle: 'Resize Image',
    desc: 'Exact KB/MB & pixel size',
  },
  {
    id: 'pdf-resizer',
    icon: FileDown,
    accent: 'blue',
    title: 'PDF Resizer',
    shortTitle: 'Resize PDF',
    desc: 'Compress PDF to KB/MB',
  },
  {
    id: 'image-to-pdf',
    icon: FilePlus2,
    accent: 'green',
    title: 'Image to PDF',
    shortTitle: 'Image → PDF',
    desc: 'Multi-page A4 builder',
  },
  {
    id: 'pdf-signer',
    icon: FileSignature,
    accent: 'orange',
    title: 'Sign PDF',
    shortTitle: 'Sign PDF',
    desc: 'Signature & quick stamps',
  },
  {
    id: 'pdf-verify',
    icon: ShieldCheck,
    accent: 'green',
    title: 'Verify Signature',
    shortTitle: 'Verify PDF',
    desc: 'e-Aadhaar & e-Ration check',
  },
  {
    id: 'id-print-studio',
    icon: Printer,
    accent: 'blue',
    title: 'Print Studio',
    shortTitle: 'Print Studio',
    desc: 'Crop & print at exact mm size',
  },
]

export function getToolMeta(id: ToolId): ToolMeta {
  return QUICK_TOOLS.find((t) => t.id === id) ?? QUICK_TOOLS[0]
}

export function prefixedToolFilename(
  customerName: string | undefined,
  base: string,
  suffix: string,
  ext: string,
): string {
  const cleanSuffix = safeFileName(suffix, 'file', 14)
  if (customerName && customerName.trim()) {
    return `${safeFileName(customerName, 'Customer', 18)}_${cleanSuffix}.${ext}`
  }
  const cleanBase = safeFileName(base, 'File', 18)
  return `${cleanBase}_${cleanSuffix}.${ext}`
}

/* ------------------------------------------------------------------ DropZone */

interface FileDropZoneProps {
  accept: string
  multiple?: boolean
  icon: 'image' | 'pdf'
  title: string
  hint: string
  onFiles: (files: FileList) => void
}

export function FileDropZone({
  accept,
  multiple = false,
  icon,
  title,
  hint,
  onFiles,
}: FileDropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => inputRef.current?.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          inputRef.current?.click()
        }
      }}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (e.dataTransfer.files?.length) onFiles(e.dataTransfer.files)
      }}
      className={cn(
        'group flex min-h-[210px] cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-6 text-center transition-all sm:min-h-[240px] sm:p-8',
        dragging
          ? 'border-[#091DBD] bg-[#091DBD]/5 scale-[1.01]'
          : 'border-[#d4daf5] bg-white hover:border-[#091DBD]/60 hover:bg-[#f4f5fb]/70',
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onFiles(e.target.files)
          e.target.value = ''
        }}
      />

      <div
        className={cn(
          'flex h-14 w-14 items-center justify-center rounded-2xl transition-transform group-hover:scale-105',
          icon === 'pdf'
            ? 'bg-[#DB7532]/12 text-[#DB7532]'
            : 'bg-[#091DBD]/12 text-[#091DBD]',
        )}
      >
        <Upload className="h-6 w-6" />
      </div>

      <div className="space-y-1">
        <p className="text-base font-bold text-[#141413]">{title}</p>
        <p className="text-xs text-[#5a5a6a]">{hint}</p>
      </div>

      <span className="mt-1 inline-flex h-9 items-center gap-1.5 rounded-full bg-[#091DBD] px-5 text-xs font-semibold text-white shadow-xs transition-colors group-hover:bg-[#091DBD]/90">
        <Upload className="h-3.5 w-3.5" />
        {title}
      </span>
    </div>
  )
}

/* ------------------------------------------------------------------ TargetSizePicker */

export interface SizePreset {
  label: string
  bytes: number
}

export const IMAGE_SIZE_PRESETS: SizePreset[] = [
  { label: '20 KB', bytes: 20 * 1024 },
  { label: '30 KB', bytes: 30 * 1024 },
  { label: '50 KB', bytes: 50 * 1024 },
  { label: '100 KB', bytes: 100 * 1024 },
  { label: '200 KB', bytes: 200 * 1024 },
  { label: '500 KB', bytes: 500 * 1024 },
  { label: '1 MB', bytes: 1024 * 1024 },
  { label: '2 MB', bytes: 2 * 1024 * 1024 },
]

export const PDF_SIZE_PRESETS: SizePreset[] = [
  { label: '100 KB', bytes: 100 * 1024 },
  { label: '200 KB', bytes: 200 * 1024 },
  { label: '300 KB', bytes: 300 * 1024 },
  { label: '500 KB', bytes: 500 * 1024 },
  { label: '1 MB', bytes: 1024 * 1024 },
  { label: '2 MB', bytes: 2 * 1024 * 1024 },
  { label: '5 MB', bytes: 5 * 1024 * 1024 },
]

interface TargetSizePickerProps {
  presets: SizePreset[]
  selectedBytes: number | null
  onSelect: (bytes: number | null) => void
  disabled?: boolean
}

export function TargetSizePicker({
  presets,
  selectedBytes,
  onSelect,
  disabled = false,
}: TargetSizePickerProps) {
  const [customVal, setCustomVal] = useState('')
  const [unit, setUnit] = useState<'KB' | 'MB'>('KB')

  const applyCustom = (valStr: string, nextUnit: 'KB' | 'MB') => {
    const num = Number.parseFloat(valStr)
    if (!Number.isFinite(num) || num <= 0) {
      onSelect(null)
      return
    }
    const bytes = Math.round(num * (nextUnit === 'MB' ? 1024 * 1024 : 1024))
    // Guard against unrealistically tiny targets (< 5 KB)
    onSelect(Math.max(5 * 1024, bytes))
  }

  return (
    <div className="space-y-3 rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_20px_rgba(9,29,189,0.05)]">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold text-[#141413]">Target file size</p>
        <span className="text-[11px] font-medium text-[#5a5a6a]">Max limit</span>
      </div>

      {/* Preset pill grid */}
      <div className="grid grid-cols-4 gap-2">
        {presets.map((preset) => {
          const active = selectedBytes === preset.bytes && customVal === ''
          return (
            <button
              key={preset.label}
              type="button"
              disabled={disabled}
              onClick={() => {
                setCustomVal('')
                onSelect(preset.bytes)
              }}
              className={cn(
                'h-10 rounded-full px-2 text-xs font-semibold tabular-nums transition-all active:scale-95 disabled:opacity-50',
                active
                  ? 'bg-[#091DBD] text-white shadow-sm'
                  : 'bg-[#f4f5fb] text-[#141413] hover:bg-[#e8ecfb] hover:text-[#091DBD]',
              )}
            >
              {preset.label}
            </button>
          )
        })}
      </div>

      {/* Custom KB/MB input */}
      <div className="flex items-center gap-2 pt-1">
        <div className="relative flex-1">
          <input
            type="number"
            inputMode="decimal"
            min={unit === 'MB' ? 0.05 : 5}
            step="any"
            disabled={disabled}
            value={customVal}
            onChange={(e) => {
              const v = e.target.value
              setCustomVal(v)
              applyCustom(v, unit)
            }}
            placeholder="Custom size (e.g. 150)"
            aria-label="Custom target size"
            className="h-10 w-full rounded-full border border-[#e0e4f8] bg-[#f4f5fb]/70 px-4 text-sm font-medium text-[#141413] outline-none transition-colors focus:border-[#091DBD] focus:bg-white"
          />
        </div>

        <div className="flex rounded-full bg-[#f4f5fb] p-1">
          {(['KB', 'MB'] as const).map((u) => (
            <button
              key={u}
              type="button"
              disabled={disabled}
              onClick={() => {
                setUnit(u)
                if (customVal) applyCustom(customVal, u)
              }}
              className={cn(
                'h-8 rounded-full px-3 text-xs font-bold transition-colors',
                unit === u
                  ? 'bg-[#091DBD] text-white'
                  : 'text-[#5a5a6a] hover:text-[#141413]',
              )}
            >
              {u}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ ErrorBanner */

export function ToolErrorBanner({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-2xl border border-[#DB7532]/35 bg-[#DB7532]/10 p-3.5 text-sm font-medium text-[#8a3a0a]"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DB7532]" />
      <span>{message}</span>
    </div>
  )
}

/* ------------------------------------------------------------------ PdfPasswordCard */

interface PdfPasswordCardProps {
  filename: string
  hint?: string
  error?: string | null
  loading?: boolean
  submitLabel?: string
  onSubmit: (password: string) => void | Promise<void>
  onCancel: () => void
}

export function PdfPasswordCard({
  filename,
  hint = 'For Aadhaar PDF, enter the first 4 letters of your name in CAPS + birth year (e.g. RAVI1995).',
  error,
  loading = false,
  submitLabel = 'Unlock PDF',
  onSubmit,
  onCancel,
}: PdfPasswordCardProps) {
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!password.trim() || loading) return
    void onSubmit(password)
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mx-auto max-w-md space-y-4 rounded-2xl border border-[#e0e4f8] bg-white p-6 shadow-[0_4px_24px_rgba(9,29,189,0.08)]"
    >
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#DB7532]/15 text-[#DB7532]">
          <Lock className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-bold text-[#141413]">Password-Protected PDF</h3>
          <p className="truncate text-xs text-[#5a5a6a]">{filename}</p>
        </div>
      </div>

      {hint && <p className="text-xs leading-relaxed text-[#5a5a6a]">{hint}</p>}

      <div className="relative">
        <input
          type={showPassword ? 'text' : 'password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Enter PDF password"
          aria-label="PDF password"
          autoFocus
          disabled={loading}
          className="h-11 w-full rounded-full border border-[#d4daf5] bg-[#f4f5fb]/70 pl-4 pr-11 text-sm font-medium text-[#141413] outline-none transition-colors focus:border-[#091DBD] focus:bg-white disabled:opacity-60"
        />
        <button
          type="button"
          onClick={() => setShowPassword((prev) => !prev)}
          aria-label={showPassword ? 'Hide password' : 'Show password'}
          className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[#5a5a6a] transition-colors hover:bg-[#e8ecfb] hover:text-[#141413]"
        >
          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>

      {error && (
        <p role="alert" className="text-xs font-semibold text-[#8a3a0a]">
          {error}
        </p>
      )}

      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={loading}
          className="inline-flex h-10 flex-1 items-center justify-center rounded-full border border-[#e0e4f8] bg-white px-4 text-xs font-semibold text-[#5a5a6a] transition-colors hover:bg-[#f4f5fb] hover:text-[#141413] disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!password.trim() || loading}
          className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-[#091DBD] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#091DBD]/90 disabled:cursor-not-allowed disabled:bg-[#f4f5fb] disabled:text-[#bbb]"
        >
          {loading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Unlocking…
            </>
          ) : (
            submitLabel
          )}
        </button>
      </div>
    </form>
  )
}

/* ------------------------------------------------------------------ PdfExportActions */

export type PdfExportActionType = 'print' | 'share' | 'download'

interface PdfExportActionsProps {
  onPrint: () => void | Promise<void>
  onShare: () => void | Promise<void>
  onDownload: () => void | Promise<void>
  busyAction?: PdfExportActionType | null
  disabled?: boolean
  primaryAction?: 'download' | 'print'
  primaryVariant?: 'primary' | 'green'
  layout?: 'inline' | 'stacked'
  downloadLabel?: string
  printLabel?: string
  shareLabel?: string
  size?: 'sm' | 'md'
  className?: string
}

export function PdfExportActions({
  onPrint,
  onShare,
  onDownload,
  busyAction = null,
  disabled = false,
  primaryAction = 'download',
  primaryVariant = 'primary',
  layout = 'inline',
  downloadLabel = 'Download PDF',
  printLabel = 'Print',
  shareLabel = 'Share',
  size = 'md',
  className,
}: PdfExportActionsProps) {
  const isBusy = busyAction !== null || disabled
  const heightCls = size === 'sm' ? 'h-9 px-3.5 text-xs' : 'h-10 px-4 text-xs'
  const iconCls = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'
  const primaryCls =
    primaryVariant === 'green'
      ? 'bg-[#029E76] text-white shadow-sm hover:bg-[#029E76]/90 disabled:bg-[#f4f5fb] disabled:text-[#bbb] disabled:shadow-none'
      : 'bg-[#091DBD] text-white shadow-sm hover:bg-[#091DBD]/90 disabled:bg-[#f4f5fb] disabled:text-[#bbb] disabled:shadow-none'
  const outlineCls =
    'border-[1.5px] border-[#091DBD] bg-white text-[#091DBD] hover:bg-[#091DBD]/6 disabled:border-[#e0e4f8] disabled:bg-[#f4f5fb] disabled:text-[#bbb]'

  const renderBtn = (
    key: PdfExportActionType,
    label: string,
    Icon: typeof Printer,
    onClick: () => void | Promise<void>,
    isPrimary: boolean,
    extraCls?: string,
  ) => (
    <button
      key={key}
      type="button"
      onClick={() => void onClick()}
      disabled={isBusy}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-full font-semibold whitespace-nowrap transition-all active:scale-[0.98] disabled:cursor-not-allowed',
        heightCls,
        isPrimary ? primaryCls : outlineCls,
        extraCls,
      )}
    >
      {busyAction === key ? (
        <Loader2 className={cn(iconCls, 'animate-spin shrink-0')} />
      ) : (
        <Icon className={cn(iconCls, 'shrink-0')} />
      )}
      <span>{label}</span>
    </button>
  )

  if (layout === 'stacked') {
    return (
      <div className={cn('space-y-2.5', className)}>
        <div className="grid grid-cols-2 gap-2">
          {renderBtn('print', printLabel, Printer, onPrint, false, 'w-full')}
          {renderBtn('share', shareLabel, Share2, onShare, false, 'w-full')}
        </div>
        {renderBtn(
          'download',
          downloadLabel,
          Download,
          onDownload,
          true,
          'h-11 w-full text-sm font-bold',
        )}
      </div>
    )
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {primaryAction === 'print' ? (
        <>
          {renderBtn('share', shareLabel, Share2, onShare, false)}
          {renderBtn('download', downloadLabel, Download, onDownload, false)}
          {renderBtn('print', printLabel, Printer, onPrint, true)}
        </>
      ) : (
        <>
          {renderBtn('print', printLabel, Printer, onPrint, false)}
          {renderBtn('share', shareLabel, Share2, onShare, false)}
          {renderBtn('download', downloadLabel, Download, onDownload, true)}
        </>
      )}
    </div>
  )
}

