'use client'

import { useMemo, useState } from 'react'
import Image from 'next/image'
import {
  Settings,
  CheckCircle2,
  Circle,
  Download,
  CreditCard,
  Vote,
  IdCard,
  Wheat,
  Files,
  Image as ImageIcon,
  ChevronRight,
  Loader2,
  Trash2,
  Eye,
  RotateCcw,
  X,
  Grid2x2,
  Pencil,
  Check,
  Printer,
  Share2,
  Users,
  FileSignature,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { PassportSheetEditor } from '@/components/passport-sheet-editor'
import { QUICK_TOOLS, type ToolId } from '@/components/tools/tool-shared'
import { useSession } from '@/lib/session-store'
import { useBackButton } from '@/lib/use-back-button'
import { formatBytes } from '@/lib/i18n'
import {
  DOC_CONFIGS,
  EXPORT_SIZE_OPTIONS,
  getDocConfig,
  isDocComplete,
  type DocId,
  type ExportSize,
} from '@/lib/types'
import {
  buildSingleDocFile,
  downloadSingleDoc,
  exportAllDocs,
  printPdfBlob,
  shareFileBlob,
} from '@/lib/pdf-utils'
import { cn } from '@/lib/utils'

const DOC_ICONS: Record<DocId, typeof CreditCard> = {
  aadhaar: CreditCard,
  voter: Vote,
  pan: IdCard,
  ration: Wheat,
  others: Files,
  'image-tools': ImageIcon,
}

const COMPACT_SIZE_LABELS: Record<ExportSize, string> = {
  original: 'Best',
  under300: '300K',
  under200: '200K',
  under100: '100K',
  under50: '50K',
}

export function DashboardScreen({
  onScan,
  onRecropPassport,
  onOpenSettings,
  onOpenTool,
  onSignPdf,
}: {
  onScan: (docId: DocId, initialSide?: 'front' | 'back') => void
  onRecropPassport: (src: string, specId?: string) => void
  onOpenSettings: () => void
  onOpenTool: (tool: ToolId) => void
  onSignPdf: (file: File) => void
}) {
  const {
    customerName,
    renameCustomer,
    docs,
    switchCustomer,
    endSession,
    exportSize,
    setExportSize,
    clearDoc,
    t,
  } = useSession()

  const [exporting, setExporting] = useState(false)
  const [busyDocAction, setBusyDocAction] = useState<{
    docId: DocId
    action: 'download' | 'print' | 'share' | 'sign'
  } | null>(null)
  const [switchDialogOpen, setSwitchDialogOpen] = useState(false)
  const [clearTarget, setClearTarget] = useState<DocId | null>(null)
  const [previewDocId, setPreviewDocId] = useState<DocId | null>(null)
  const [passportSheetSrc, setPassportSheetSrc] = useState<string | null>(null)
  const [editingName, setEditingName] = useState(false)
  const [draftName, setDraftName] = useState(customerName)

  useBackButton(previewDocId !== null, () => setPreviewDocId(null))
  useBackButton(passportSheetSrc !== null, () => setPassportSheetSrc(null))
  useBackButton(switchDialogOpen, () => setSwitchDialogOpen(false))
  useBackButton(clearTarget !== null, () => setClearTarget(null))

  const completedCount = useMemo(
    () => DOC_CONFIGS.filter((c) => isDocComplete(c, docs[c.id])).length,
    [docs],
  )
  const pendingCount = DOC_CONFIGS.length - completedCount

  const handleSaveName = () => {
    const trimmed = draftName.trim()
    if (!trimmed) {
      toast.error('Customer name cannot be empty.')
      return
    }
    renameCustomer(trimmed)
    setEditingName(false)
    toast.success('Customer name updated.')
  }

  const handleExportAll = async () => {
    if (completedCount === 0) {
      toast.error('Scan at least one document first.')
      return
    }
    setExporting(true)
    try {
      const result = await exportAllDocs(customerName, docs, exportSize)
      for (const notice of result.notices) toast.message(notice)
      for (const failure of result.failures) toast.error(failure, { duration: 6000 })
      if (result.count === 0) return
      if (result.method === 'folder') {
        toast.success(`Saved ${result.count} file(s) to folder.`, { duration: 2500 })
      } else {
        toast.success(`Downloading ${result.count} file(s).`, { duration: 2500 })
      }
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') {
        toast.message('Export cancelled.')
      } else {
        const message = err instanceof Error ? err.message : 'Export failed.'
        toast.error(message)
      }
    } finally {
      setExporting(false)
    }
  }

  const handleDownloadSingle = async (docId: DocId) => {
    setBusyDocAction({ docId, action: 'download' })
    try {
      const res = await downloadSingleDoc(customerName, docId, docs[docId], exportSize)
      if (res.notice) toast.message(res.notice)
      toast.success(`${t.docNames[docId]} saved (${formatBytes(res.bytes)})`)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Download failed.'
      toast.error(message)
    } finally {
      setBusyDocAction(null)
    }
  }

  const handleShareSingle = async (docId: DocId) => {
    setBusyDocAction({ docId, action: 'share' })
    try {
      const { blob, filename, notice } = await buildSingleDocFile(
        customerName,
        docId,
        docs[docId],
        exportSize,
      )
      if (notice) toast.message(notice)
      const outcome = await shareFileBlob(blob, filename, `${customerName} - ${t.docNames[docId]}`)
      if (outcome === 'downloaded') {
        toast.success(`Saved ${filename} (${formatBytes(blob.size)})`)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not share file.'
      toast.error(message)
    } finally {
      setBusyDocAction(null)
    }
  }

  const handlePrintSingle = async (docId: DocId) => {
    setBusyDocAction({ docId, action: 'print' })
    try {
      const { blob, filename } = await buildSingleDocFile(
        customerName,
        docId,
        docs[docId],
        exportSize,
      )
      const outcome = await printPdfBlob(blob, filename)
      if (outcome === 'downloaded') {
        toast.message('Opened download — print the saved PDF directly.')
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not print document.'
      toast.error(message)
    } finally {
      setBusyDocAction(null)
    }
  }

  const handleSignSingle = async (docId: DocId) => {
    setBusyDocAction({ docId, action: 'sign' })
    try {
      const { blob, filename, notice } = await buildSingleDocFile(
        customerName,
        docId,
        docs[docId],
        exportSize,
      )
      if (notice) toast.message(notice)
      const pdfFile = new File([blob], filename, { type: 'application/pdf' })
      setPreviewDocId(null)
      onSignPdf(pdfFile)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not prepare PDF for signing.'
      toast.error(message)
    } finally {
      setBusyDocAction(null)
    }
  }

  const previewConfig = previewDocId ? getDocConfig(previewDocId) : null
  const previewData = previewDocId ? docs[previewDocId] : null

  return (
    <main className="flex min-h-[100dvh] flex-col bg-[#f4f5fb]/50 text-[#141413]">
      {/* Responsive Top Navbar */}
      <header className="sticky top-0 z-10 border-b border-[#e8eaf6] bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Image
              src="/logo.png"
              alt="Bongly DocScan"
              width={36}
              height={36}
              className="hidden h-9 w-9 shrink-0 rounded-xl shadow-xs sm:block"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-medium text-[#5a5a6a]">{t.customer}</p>
              {editingName ? (
                <form
                  className="mt-0.5 flex max-w-xs items-center gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault()
                    handleSaveName()
                  }}
                >
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    autoFocus
                    aria-label={t.editName}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-[#091DBD] bg-[#f4f5fb] px-2.5 text-sm font-bold text-[#141413] outline-none"
                  />
                  <button
                    type="submit"
                    aria-label={t.saveName}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#029E76] text-white"
                  >
                    <Check className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingName(false)
                      setDraftName(customerName)
                    }}
                    aria-label={t.cancel}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#f4f5fb] text-[#5a5a6a]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-1.5">
                  <h1 className="truncate text-base font-bold leading-tight text-[#141413] sm:text-lg">
                    {customerName}
                  </h1>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftName(customerName)
                      setEditingName(true)
                    }}
                    aria-label={t.editName}
                    title={t.editName}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#5a5a6a] transition-colors hover:bg-[#f4f5fb] hover:text-[#091DBD]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon"
              onClick={onOpenSettings}
              aria-label={t.settings}
              title={t.settings}
            >
              <Settings className="h-5 w-5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setSwitchDialogOpen(true)}
              aria-label={t.switchCustomer}
              title={t.switchCustomer}
            >
              <Users className="h-5 w-5" />
            </Button>
          </div>
        </div>
      </header>

      {/* Main Responsive Workspace (Mobile 1-col / Tablet 2-col / PC 12-col with Sticky Export Sidebar) */}
      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6 lg:py-7">
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Document Cards Area */}
          <div className="lg:col-span-8">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#5a5a6a]">{t.documents}</h2>
              <span className="rounded-full bg-[#091DBD]/10 px-3 py-1 text-xs font-semibold text-[#091DBD]">
                {t.docsDone(completedCount, DOC_CONFIGS.length)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              {DOC_CONFIGS.map((config) => {
                const Icon = DOC_ICONS[config.id]
                const complete = isDocComplete(config, docs[config.id])
                const data = docs[config.id]
                const started =
                  !complete && !!data && config.sides.some((s) => !!data[s])
                const otherImageCount = data?.images?.length ?? 0
                const anyCaptured =
                  config.id === 'others'
                    ? otherImageCount > 0
                    : config.id === 'image-tools'
                      ? Boolean(data?.front || data?.back)
                      : !!data && config.sides.some((s) => !!data[s])
                const displayName = t.docNames[config.id]
                const isDownloading =
                  busyDocAction?.docId === config.id && busyDocAction.action === 'download'

                const thumbs: string[] =
                  config.id === 'others'
                    ? (data?.images ?? []).slice(0, 3).map((i) => i.src)
                    : config.id === 'image-tools'
                      ? [data?.front ?? data?.back].filter(Boolean) as string[]
                      : config.sides.map((s) => data?.[s]).filter(Boolean) as string[]

                return (
                  <div
                    key={config.id}
                    className={cn(
                      'flex flex-col justify-between gap-3 rounded-2xl border bg-white p-4 shadow-[0_4px_24px_rgba(9,29,189,0.06)] transition-all hover:shadow-[0_6px_28px_rgba(9,29,189,0.1)]',
                      complete
                        ? 'border-[#029E76]/45'
                        : started
                          ? 'border-[#DB7532]/45'
                          : 'border-[#e0e4f8]',
                    )}
                  >
                    {/* Card Header */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onScan(config.id)}
                          className={cn(
                            'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-transform active:scale-95',
                            complete
                              ? 'bg-[#029E76]/15 text-[#029E76]'
                              : started
                                ? 'bg-[#DB7532]/15 text-[#DB7532]'
                                : 'bg-[#091DBD]/10 text-[#091DBD]',
                          )}
                          aria-label={`${t.scan} ${displayName}`}
                        >
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => onScan(config.id)}
                            className="block w-full truncate text-left text-[15px] font-bold leading-tight text-[#141413] hover:text-[#091DBD]"
                          >
                            {displayName}
                          </button>
                          <p className="mt-0.5 truncate text-xs text-[#5a5a6a]">
                            {t.docDescriptions[config.id]}
                          </p>
                        </div>
                      </div>

                      {!anyCaptured && (
                        <button
                          type="button"
                          onClick={() => onScan(config.id)}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#f4f5fb] text-[#5a5a6a] transition-colors hover:bg-[#091DBD] hover:text-white"
                          aria-label={`Open ${displayName}`}
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    {/* Live Mini Thumbnail Strip when captured */}
                    {thumbs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setPreviewDocId(config.id)}
                        className="flex items-center justify-between gap-2 rounded-xl bg-[#f4f5fb] p-2 text-left transition-colors hover:bg-[#eceffb]"
                      >
                        <div className="flex items-center gap-2">
                          {thumbs.map((src, i) => (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              key={i}
                              src={src}
                              alt={`${displayName} ${i + 1}`}
                              className="h-12 w-16 rounded-lg border border-[#e0e4f8] bg-white object-cover"
                            />
                          ))}
                          {config.id === 'others' && otherImageCount > 3 && (
                            <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-white text-xs font-bold text-[#091DBD]">
                              +{otherImageCount - 3}
                            </span>
                          )}
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-[#091DBD] shadow-2xs">
                          <Eye className="h-3 w-3" />
                          View
                        </span>
                      </button>
                    )}

                    {/* Card Footer: Side Status Pills + Action Icons */}
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {config.id === 'others' ? (
                          <button
                            type="button"
                            onClick={() => onScan('others')}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors',
                              otherImageCount > 0
                                ? 'bg-[#029E76]/15 text-[#016b50]'
                                : 'bg-[#f4f5fb] text-[#5a5a6a] hover:bg-[#091DBD]/10 hover:text-[#091DBD]',
                            )}
                          >
                            {otherImageCount > 0 ? (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            ) : (
                              <Circle className="h-3.5 w-3.5" />
                            )}
                            {otherImageCount} {otherImageCount === 1 ? 'photo' : 'photos'}
                          </button>
                        ) : (
                          config.sides.map((side) => {
                            const done =
                              config.id === 'image-tools'
                                ? Boolean(data?.front || data?.back)
                                : Boolean(data?.[side])
                            const label =
                              config.id === 'image-tools'
                                ? t.photo
                                : side === 'front'
                                  ? t.front
                                  : t.backSide
                            return (
                              <button
                                key={side}
                                type="button"
                                onClick={() =>
                                  done ? setPreviewDocId(config.id) : onScan(config.id, side)
                                }
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors',
                                  done
                                    ? 'bg-[#029E76]/15 text-[#016b50]'
                                    : 'bg-[#f4f5fb] text-[#5a5a6a] hover:bg-[#091DBD]/10 hover:text-[#091DBD]',
                                )}
                              >
                                {done ? (
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                ) : (
                                  <Circle className="h-3.5 w-3.5" />
                                )}
                                {label}
                              </button>
                            )
                          })
                        )}
                      </div>

                      {anyCaptured && (
                        <div className="flex shrink-0 items-center gap-1">
                          {config.id === 'image-tools' && (
                            <button
                              type="button"
                              onClick={() => {
                                const src = data?.front ?? data?.back
                                if (src) setPassportSheetSrc(src)
                              }}
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#029E76]/30 bg-[#029E76]/15 text-[#016b50] transition-colors hover:bg-[#029E76] hover:text-white"
                              aria-label="Passport Photo Sheet"
                              title="Passport Sheet (A4 / 4×6)"
                            >
                              <Grid2x2 className="h-4 w-4" />
                            </button>
                          )}
                          {complete && (
                            <button
                              type="button"
                              disabled={busyDocAction !== null}
                              onClick={() => handleDownloadSingle(config.id)}
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#091DBD]/20 bg-[#091DBD]/10 text-[#091DBD] transition-colors hover:bg-[#091DBD] hover:text-white disabled:opacity-50"
                              aria-label={`${t.download} ${displayName}`}
                              title={t.download}
                            >
                              {isDownloading ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Download className="h-4 w-4" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setClearTarget(config.id)}
                            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#e0e4f8] text-[#5a5a6a] transition-colors hover:border-[#DB7532]/60 hover:text-[#DB7532]"
                            aria-label={`Clear ${displayName}`}
                            title={t.clearDoc}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Extra PDF & Image Tools (auto-names exported files with customerName) */}
            <div className="mt-6">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#5a5a6a]">PDF & Image Tools</h2>
                <span className="text-[11px] font-medium text-[#5a5a6a]">
                  Auto-named for customer
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {QUICK_TOOLS.map((tool) => {
                  const ToolIcon = tool.icon
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => onOpenTool(tool.id)}
                      className="group flex flex-col items-start gap-2 rounded-2xl border border-[#e0e4f8] bg-white p-3.5 text-left shadow-[0_4px_18px_rgba(9,29,189,0.05)] transition-all hover:border-[#091DBD]/35 hover:shadow-[0_6px_22px_rgba(9,29,189,0.1)] active:scale-[0.98]"
                    >
                      <div
                        className={cn(
                          'flex h-9 w-9 items-center justify-center rounded-xl transition-transform group-hover:scale-105',
                          tool.accent === 'green'
                            ? 'bg-[#029E76]/15 text-[#029E76]'
                            : tool.accent === 'orange'
                              ? 'bg-[#DB7532]/15 text-[#DB7532]'
                              : 'bg-[#091DBD]/12 text-[#091DBD]',
                        )}
                      >
                        <ToolIcon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 w-full">
                        <p className="truncate text-xs font-bold text-[#141413] group-hover:text-[#091DBD]">
                          {tool.shortTitle}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-[#5a5a6a]">
                          {tool.desc}
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Desktop/PC Sticky Session Summary & Export Sidebar (lg+) */}
          <aside className="hidden lg:sticky lg:top-20 lg:col-span-4 lg:flex lg:flex-col lg:gap-4">
            <div className="rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_4px_24px_rgba(9,29,189,0.08)]">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#141413]">Session Summary</h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#029E76]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#016b50]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#029E76]" />
                  Saved
                </span>
              </div>

              {/* 3 Stat Tiles */}
              <div className="mb-5 grid grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-[#f4f5fb] p-2.5 text-center">
                  <p className="text-xl font-bold text-[#091DBD]">{completedCount}</p>
                  <p className="text-[11px] text-[#5a5a6a]">Done</p>
                </div>
                <div className="rounded-xl bg-[#f4f5fb] p-2.5 text-center">
                  <p className="text-xl font-bold text-[#141413]">{pendingCount}</p>
                  <p className="text-[11px] text-[#5a5a6a]">Left</p>
                </div>
                <div className="rounded-xl bg-[#f4f5fb] p-2.5 text-center">
                  <p className="text-base font-bold leading-7 text-[#029E76]">
                    {COMPACT_SIZE_LABELS[exportSize]}
                  </p>
                  <p className="text-[11px] text-[#5a5a6a]">{t.exportSize}</p>
                </div>
              </div>

              {/* Quick KB Limit Selector */}
              <div className="mb-5">
                <p className="mb-2 text-xs font-semibold text-[#5a5a6a]">{t.exportSize}</p>
                <div className="flex flex-wrap gap-1.5">
                  {EXPORT_SIZE_OPTIONS.map((opt) => {
                    const active = opt.value === exportSize
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setExportSize(opt.value)}
                        className={cn(
                          'rounded-full px-3 py-1.5 text-xs font-semibold transition-colors',
                          active
                            ? 'bg-[#091DBD] text-white'
                            : 'bg-[#f4f5fb] text-[#5a5a6a] hover:text-[#141413]',
                        )}
                      >
                        {COMPACT_SIZE_LABELS[opt.value]}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Single Primary Button on Desktop */}
              <Button
                onClick={handleExportAll}
                disabled={exporting || completedCount === 0}
                className="h-12 w-full rounded-full text-sm font-semibold"
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                {t.exportAll}
              </Button>
            </div>
          </aside>
        </div>
      </div>

      {/* Mobile & Tablet Sticky Footer (< lg) */}
      <footer className="sticky bottom-0 border-t border-[#e8eaf6] bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur lg:hidden">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="shrink-0 text-[11px] font-semibold text-[#5a5a6a]">
              {t.exportSize}:
            </span>
            <div className="flex flex-1 items-center justify-end gap-1 overflow-x-auto">
              {EXPORT_SIZE_OPTIONS.map((opt) => {
                const active = opt.value === exportSize
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setExportSize(opt.value)}
                    className={cn(
                      'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors',
                      active
                        ? 'bg-[#091DBD] text-white'
                        : 'bg-[#f4f5fb] text-[#5a5a6a] hover:text-[#141413]',
                    )}
                    title={t.exportSizeLabels[opt.value]}
                  >
                    {COMPACT_SIZE_LABELS[opt.value]}
                  </button>
                )
              })}
            </div>
          </div>

          <Button
            onClick={handleExportAll}
            disabled={exporting || completedCount === 0}
            className="h-12 w-full rounded-full text-base font-semibold"
          >
            {exporting ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Download className="h-5 w-5" />
            )}
            {t.exportAll}
          </Button>
        </div>
      </footer>

      {/* Document Preview, Retake, Print & Share Modal */}
      {previewDocId && previewConfig && previewData && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={`${t.docNames[previewDocId]} preview`}
          onClick={() => setPreviewDocId(null)}
        >
          <div
            className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#e0e4f8] bg-white shadow-[0_16px_48px_rgba(9,29,189,0.18)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#e8eaf6] px-5 py-3.5">
              <div>
                <h2 className="text-base font-bold text-[#141413]">
                  {t.docNames[previewDocId]}
                </h2>
                <p className="text-xs text-[#5a5a6a]">
                  {t.docDescriptions[previewDocId]}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setPreviewDocId(null)}
                aria-label="Close preview"
              >
                <X className="h-5 w-5" />
              </Button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {previewDocId === 'others' ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {(previewData.images ?? []).map((img, idx) => (
                    <div
                      key={img.id}
                      className="overflow-hidden rounded-xl border border-[#e0e4f8] bg-[#f4f5fb] p-2"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={img.src}
                        alt={`Document ${idx + 1}`}
                        className="h-32 w-full rounded-lg bg-white object-contain"
                      />
                      <p className="mt-1.5 text-center text-xs font-medium text-[#5a5a6a]">
                        Photo {idx + 1}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  className={cn(
                    'grid gap-3',
                    previewConfig.sides.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1',
                  )}
                >
                  {previewConfig.sides.map((side) => {
                    const src =
                      previewDocId === 'image-tools'
                        ? (previewData.front ?? previewData.back)
                        : previewData[side]
                    const label =
                      previewDocId === 'image-tools'
                        ? t.photo
                        : side === 'front'
                          ? t.front
                          : t.backSide
                    return (
                      <div
                        key={side}
                        className="rounded-xl border border-[#e0e4f8] bg-[#f4f5fb] p-3"
                      >
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-xs font-semibold text-[#141413]">
                            {label}
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const targetId = previewDocId
                              setPreviewDocId(null)
                              onScan(targetId, side)
                            }}
                            className="h-7 rounded-full px-3 text-xs"
                          >
                            <RotateCcw className="h-3 w-3" />
                            {src ? t.retake : t.scan}
                          </Button>
                        </div>
                        {src ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={src}
                            alt={`${t.docNames[previewDocId]} ${label}`}
                            className="max-h-52 w-full rounded-lg bg-white object-contain"
                          />
                        ) : (
                          <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-[#e0e4f8] bg-white text-xs text-[#5a5a6a]">
                            Not scanned
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2 border-t border-[#e8eaf6] bg-white px-5 py-3.5">
              {previewDocId === 'others' && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setPreviewDocId(null)
                    onScan('others')
                  }}
                  className="h-10 w-full rounded-full"
                >
                  Edit A4 Layout
                </Button>
              )}
              {previewDocId === 'image-tools' && (previewData.front || previewData.back) && (
                <Button
                  onClick={() => {
                    const src = previewData.front ?? previewData.back
                    setPreviewDocId(null)
                    if (src) setPassportSheetSrc(src)
                  }}
                  className="h-10 w-full rounded-full"
                >
                  <Grid2x2 className="h-4 w-4" />
                  {t.passportSheet} (4×6 / A5 / A4)
                </Button>
              )}
              {isDocComplete(previewConfig, previewData) &&
                (previewDocId === 'image-tools' ? (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      disabled={busyDocAction !== null}
                      onClick={() => handleShareSingle(previewDocId)}
                      className="h-10 flex-1 rounded-full"
                    >
                      {busyDocAction?.docId === previewDocId &&
                      busyDocAction.action === 'share' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Share2 className="h-4 w-4" />
                      )}
                      {t.share}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busyDocAction !== null}
                      onClick={() => handleDownloadSingle(previewDocId)}
                      className="h-10 flex-[1.3] rounded-full"
                    >
                      {busyDocAction?.docId === previewDocId &&
                      busyDocAction.action === 'download' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      {t.downloadImage}
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <div className="grid grid-cols-3 gap-2">
                      <Button
                        variant="outline"
                        disabled={busyDocAction !== null}
                        onClick={() => handleSignSingle(previewDocId)}
                        className="h-10 rounded-full border-[#091DBD]/40 text-xs font-semibold text-[#091DBD] hover:bg-[#091DBD] hover:text-white"
                      >
                        {busyDocAction?.docId === previewDocId &&
                        busyDocAction.action === 'sign' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <FileSignature className="h-4 w-4" />
                        )}
                        Sign
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busyDocAction !== null}
                        onClick={() => handlePrintSingle(previewDocId)}
                        className="h-10 rounded-full text-xs font-semibold"
                      >
                        {busyDocAction?.docId === previewDocId &&
                        busyDocAction.action === 'print' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Printer className="h-4 w-4" />
                        )}
                        {t.print}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busyDocAction !== null}
                        onClick={() => handleShareSingle(previewDocId)}
                        className="h-10 rounded-full text-xs font-semibold"
                      >
                        {busyDocAction?.docId === previewDocId &&
                        busyDocAction.action === 'share' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Share2 className="h-4 w-4" />
                        )}
                        {t.share}
                      </Button>
                    </div>
                    <Button
                      disabled={busyDocAction !== null}
                      onClick={() => handleDownloadSingle(previewDocId)}
                      className="h-11 w-full rounded-full font-semibold"
                    >
                      {busyDocAction?.docId === previewDocId &&
                      busyDocAction.action === 'download' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      {t.downloadPdf}
                    </Button>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Full-screen Passport Photo Sheet overlay */}
      {passportSheetSrc && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#f4f5fb]">
          <PassportSheetEditor
            key={`${passportSheetSrc}:${docs['image-tools']?.passportSpecId ?? 'auto'}`}
            src={passportSheetSrc}
            customerName={customerName}
            specId={docs['image-tools']?.passportSpecId}
            onRecrop={() => {
              const sourceForRecrop =
                docs['image-tools']?.passportOriginalSrc ?? passportSheetSrc
              setPassportSheetSrc(null)
              onRecropPassport(sourceForRecrop, docs['image-tools']?.passportSpecId)
            }}
            onBack={() => setPassportSheetSrc(null)}
          />
        </div>
      )}

      {/* Switch Customer / Delete Session Modal */}
      {switchDialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="switch-customer-title"
          onClick={() => setSwitchDialogOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#e0e4f8] bg-white p-6 shadow-[0_16px_48px_rgba(9,29,189,0.18)]"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="switch-customer-title" className="text-lg font-bold text-[#141413]">
              {t.switchCustomer}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#5a5a6a]">
              {t.switchCustomerDesc}
            </p>
            <div className="mt-5 flex flex-col gap-2.5">
              <Button
                type="button"
                onClick={() => {
                  setSwitchDialogOpen(false)
                  switchCustomer()
                }}
                className="h-11 w-full rounded-full font-semibold"
              >
                {t.keepAndSwitch}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSwitchDialogOpen(false)
                  endSession()
                  toast.message(`${customerName} session deleted.`)
                }}
                className="h-11 w-full rounded-full border-[#DB7532]/40 text-[#DB7532] hover:bg-[#DB7532] hover:text-white"
              >
                {t.deleteSessionNow}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setSwitchDialogOpen(false)}
                className="h-10 w-full rounded-full text-[#5a5a6a]"
              >
                {t.cancel}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation: Clear Document */}
      <ConfirmDialog
        open={clearTarget !== null}
        title={clearTarget ? `Clear ${t.docNames[clearTarget]}?` : t.clearDoc}
        description={t.clearDocDesc}
        confirmLabel={t.clearDoc}
        cancelLabel={t.cancel}
        destructive
        onCancel={() => setClearTarget(null)}
        onConfirm={() => {
          if (clearTarget) {
            const name = t.docNames[clearTarget]
            clearDoc(clearTarget)
            toast.message(`${name} cleared.`)
          }
          setClearTarget(null)
        }}
      />
    </main>
  )
}
