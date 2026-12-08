'use client'

import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  Settings,
  CheckCircle2,
  Download,
  CreditCard,
  Vote,
  IdCard,
  Wheat,
  Files,
  Image as ImageIcon,
  Loader2,
  Trash2,
  RotateCcw,
  X,
  Grid2x2,
  Pencil,
  Check,
  Printer,
  Share2,
  FileSignature,
  Wrench,
  ChevronDown,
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
  under300: '300 KB',
  under200: '200 KB',
  under100: '100 KB',
  under50: '50 KB',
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
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false)
  const [editingName, setEditingName] = useState(false)
  const [draftName, setDraftName] = useState(customerName)

  useBackButton(previewDocId !== null, () => setPreviewDocId(null))
  useBackButton(passportSheetSrc !== null, () => setPassportSheetSrc(null))
  useBackButton(switchDialogOpen, () => setSwitchDialogOpen(false))
  useBackButton(clearTarget !== null, () => setClearTarget(null))
  useBackButton(toolsSheetOpen, () => setToolsSheetOpen(false))

  const completedCount = useMemo(
    () => DOC_CONFIGS.filter((c) => isDocComplete(c, docs[c.id])).length,
    [docs],
  )
  const pendingCount = DOC_CONFIGS.length - completedCount
  const progressPercent = Math.round((completedCount / DOC_CONFIGS.length) * 100)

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
    <main className="flex min-h-[100dvh] flex-col bg-[#f4f5fb]/55 text-[#141413]">
      {/* Compact Sticky Top Bar with Inline Export Size Dropdown */}
      <header className="sticky top-0 z-10 border-b border-[#e8eaf6] bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:px-6 sm:py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setSwitchDialogOpen(true)}
              aria-label={t.switchCustomer}
              title={t.switchCustomer}
              className="h-9 w-9 shrink-0 rounded-full text-[#141413]"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>

            <div className="min-w-0 flex-1">
              {editingName ? (
                <form
                  className="flex max-w-xs items-center gap-1.5"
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
                    className="h-8 min-w-0 flex-1 rounded-full border border-[#091DBD] bg-[#f4f5fb] px-3 text-sm font-bold text-[#141413] outline-none"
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
                <div className="flex items-center gap-1">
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
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#5a5a6a] transition-colors hover:bg-[#f4f5fb] hover:text-[#091DBD]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right: Compact Export Size Pill Dropdown + Settings */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div className="relative">
              <select
                value={exportSize}
                onChange={(e) => setExportSize(e.target.value as ExportSize)}
                aria-label={t.exportSize}
                className="h-9 appearance-none rounded-full border border-[#e0e4f8] bg-[#f4f5fb] pl-3 pr-7 text-xs font-semibold text-[#141413] outline-none transition-colors hover:border-[#091DBD]/40 focus:border-[#091DBD] sm:pl-3.5 sm:pr-8"
              >
                {EXPORT_SIZE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value === 'original'
                      ? 'Best Quality'
                      : `Under ${COMPACT_SIZE_LABELS[opt.value]}`}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5a5a6a]"
                aria-hidden="true"
              />
            </div>

            <Button
              variant="ghost"
              size="icon"
              onClick={onOpenSettings}
              aria-label={t.settings}
              title={t.settings}
              className="h-9 w-9 shrink-0 rounded-full"
            >
              <Settings className="h-5 w-5" />
            </Button>
          </div>
        </div>

        {/* Clean Progress Strip */}
        <div className="border-t border-[#f0f2fb] bg-white">
          <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-2 sm:px-6">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e8eaf6]">
              <div
                className="h-full rounded-full bg-[#029E76] transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <span
              className={cn(
                'shrink-0 text-xs font-semibold tabular-nums',
                completedCount > 0 ? 'text-[#029E76]' : 'text-[#5a5a6a]',
              )}
            >
              {completedCount} of {DOC_CONFIGS.length} ready
            </span>
          </div>
        </div>
      </header>

      {/* Main Responsive Workspace */}
      <div className="mx-auto w-full max-w-6xl flex-1 px-3.5 py-4 sm:px-6 sm:py-6">
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Document Cards Area — Clean 2-Column Grid across Mobile, Tablet & Desktop */}
          <div className="lg:col-span-8">
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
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
                    ? (data?.images ?? []).slice(0, 2).map((i) => i.src)
                    : config.id === 'image-tools'
                      ? ([data?.front ?? data?.back].filter(Boolean) as string[])
                      : (config.sides.map((s) => data?.[s]).filter(Boolean) as string[])

                const missingSide =
                  started && config.sides.find((s) => !data?.[s])

                if (!anyCaptured) {
                  // Clean Uncaptured Card — Entire card is 1-tap to scan
                  return (
                    <button
                      key={config.id}
                      type="button"
                      onClick={() => onScan(config.id)}
                      className="group flex flex-col justify-between gap-4 rounded-2xl border border-[#e0e4f8] bg-white p-3.5 text-left shadow-[0_4px_18px_rgba(9,29,189,0.05)] transition-all hover:border-[#091DBD]/35 hover:shadow-[0_6px_24px_rgba(9,29,189,0.1)] active:scale-[0.98] sm:p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#091DBD]/10 text-[#091DBD] transition-transform group-hover:scale-105">
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </div>
                      </div>

                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#141413] group-hover:text-[#091DBD] sm:text-[15px]">
                          {displayName}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-[#5a5a6a] sm:text-xs">
                          {t.docDescriptions[config.id]}
                        </p>
                        <p className="mt-2.5 text-[11px] font-semibold text-[#091DBD]">
                          Tap to scan
                        </p>
                      </div>
                    </button>
                  )
                }

                // Captured / In-Progress Card
                return (
                  <div
                    key={config.id}
                    className={cn(
                      'flex flex-col justify-between gap-2.5 rounded-2xl border bg-white p-3 shadow-[0_4px_20px_rgba(9,29,189,0.06)] transition-all hover:shadow-[0_6px_26px_rgba(9,29,189,0.1)] sm:p-4',
                      complete ? 'border-[#029E76]/45' : 'border-[#DB7532]/50',
                    )}
                  >
                    {/* Top Row: Title + Quick Clear */}
                    <div className="flex items-start justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewDocId(config.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-sm font-bold text-[#141413] hover:text-[#091DBD] sm:text-[15px]">
                          {displayName}
                        </p>
                        <p
                          className={cn(
                            'mt-0.5 flex items-center gap-1 text-[11px] font-semibold',
                            complete ? 'text-[#029E76]' : 'text-[#DB7532]',
                          )}
                        >
                          {complete ? (
                            <>
                              <CheckCircle2 className="h-3 w-3 shrink-0" />
                              {config.id === 'others'
                                ? `${otherImageCount} ${otherImageCount === 1 ? 'page' : 'pages'} ready`
                                : 'Ready'}
                            </>
                          ) : (
                            <span>
                              {missingSide === 'back' ? 'Add Back side' : 'Add Front side'}
                            </span>
                          )}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setClearTarget(config.id)}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#5a5a6a] transition-colors hover:bg-[#DB7532]/12 hover:text-[#DB7532]"
                        aria-label={`Clear ${displayName}`}
                        title={t.clearDoc}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Live Thumbnail Preview (Tap to Open Preview Modal) */}
                    <button
                      type="button"
                      onClick={() =>
                        missingSide
                          ? onScan(config.id, missingSide)
                          : setPreviewDocId(config.id)
                      }
                      className="relative flex h-20 w-full items-center justify-center gap-1.5 overflow-hidden rounded-xl bg-[#f4f5fb] p-1.5 transition-colors hover:bg-[#eceffb] sm:h-24"
                    >
                      {thumbs.map((src, i) => (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          key={i}
                          src={src}
                          alt={`${displayName} ${i + 1}`}
                          className="h-full max-w-full flex-1 rounded-lg border border-[#e0e4f8] bg-white object-cover"
                        />
                      ))}
                      {config.id === 'others' && otherImageCount > 2 && (
                        <span className="absolute bottom-1.5 right-1.5 rounded-full bg-[#141413]/75 px-2 py-0.5 text-[10px] font-bold text-white">
                          +{otherImageCount - 2}
                        </span>
                      )}
                    </button>

                    {/* Compact Bottom Action Row */}
                    <div className="flex items-center gap-1.5 pt-0.5">
                      {missingSide ? (
                        <button
                          type="button"
                          onClick={() => onScan(config.id, missingSide)}
                          className="inline-flex h-8 flex-1 items-center justify-center rounded-full bg-[#DB7532] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#c56526]"
                        >
                          Scan {missingSide === 'back' ? 'Back' : 'Front'}
                        </button>
                      ) : (
                        <>
                          {config.id === 'image-tools' && (
                            <button
                              type="button"
                              onClick={() => {
                                const src = data?.front ?? data?.back
                                if (src) setPassportSheetSrc(src)
                              }}
                              className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-full bg-[#029E76]/15 px-2.5 text-xs font-semibold text-[#016b50] transition-colors hover:bg-[#029E76] hover:text-white"
                              title="Passport Sheet (4×6 / A5 / A4)"
                            >
                              <Grid2x2 className="h-3.5 w-3.5" />
                              Sheet
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPreviewDocId(config.id)}
                            className="inline-flex h-8 flex-1 items-center justify-center rounded-full bg-[#f4f5fb] px-2.5 text-xs font-semibold text-[#141413] transition-colors hover:bg-[#e8eaf6] hover:text-[#091DBD]"
                          >
                            Preview
                          </button>
                          {complete && (
                            <button
                              type="button"
                              disabled={busyDocAction !== null}
                              onClick={() => handleDownloadSingle(config.id)}
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#091DBD]/20 bg-[#091DBD]/10 text-[#091DBD] transition-colors hover:bg-[#091DBD] hover:text-white disabled:opacity-50"
                              aria-label={`${t.download} ${displayName}`}
                              title={t.download}
                            >
                              {isDownloading ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Desktop & Tablet Quick Tools Grid (also reachable via Mobile Quick Tools button) */}
            <div className="mt-7 hidden sm:block">
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="text-sm font-bold text-[#141413]">Quick Tools</h2>
                <span className="text-xs text-[#5a5a6a]">
                  Files auto-named for {customerName}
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
                      className="group flex flex-col items-start gap-2 rounded-2xl border border-[#e0e4f8] bg-white p-3.5 text-left shadow-[0_4px_18px_rgba(9,29,189,0.04)] transition-all hover:border-[#091DBD]/35 hover:shadow-[0_6px_22px_rgba(9,29,189,0.09)] active:scale-[0.98]"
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

          {/* Desktop/PC Sticky Session Summary Sidebar (lg+) */}
          <aside className="hidden lg:sticky lg:top-28 lg:col-span-4 lg:flex lg:flex-col lg:gap-4">
            <div className="rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_4px_24px_rgba(9,29,189,0.08)]">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#141413]">Export Summary</h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#029E76]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#016b50]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#029E76]" />
                  Auto-saved
                </span>
              </div>

              <div className="mb-5 grid grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-[#f4f5fb] p-2.5 text-center">
                  <p className="text-xl font-bold tabular-nums text-[#091DBD]">
                    {completedCount}
                  </p>
                  <p className="text-[11px] text-[#5a5a6a]">Ready</p>
                </div>
                <div className="rounded-xl bg-[#f4f5fb] p-2.5 text-center">
                  <p className="text-xl font-bold tabular-nums text-[#141413]">
                    {pendingCount}
                  </p>
                  <p className="text-[11px] text-[#5a5a6a]">Pending</p>
                </div>
                <div className="rounded-xl bg-[#f4f5fb] p-2.5 text-center">
                  <p className="text-sm font-bold leading-7 text-[#029E76]">
                    {COMPACT_SIZE_LABELS[exportSize]}
                  </p>
                  <p className="text-[11px] text-[#5a5a6a]">Limit</p>
                </div>
              </div>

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
                {completedCount > 0
                  ? `Export All (${completedCount} ${completedCount === 1 ? 'File' : 'Files'})`
                  : t.exportAll}
              </Button>
            </div>
          </aside>
        </div>
      </div>

      {/* Ultra-Clean Single-Row Mobile & Tablet Sticky Footer (< lg) */}
      <footer className="sticky bottom-0 z-10 border-t border-[#e8eaf6] bg-white/95 px-3.5 pb-[max(0.7rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur lg:hidden">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            onClick={() => setToolsSheetOpen(true)}
            className="h-11 shrink-0 rounded-full px-4 text-xs font-semibold sm:text-sm"
          >
            <Wrench className="h-4 w-4" />
            Quick Tools
          </Button>

          <Button
            onClick={handleExportAll}
            disabled={exporting || completedCount === 0}
            className="h-11 flex-1 rounded-full text-sm font-semibold"
          >
            {exporting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {completedCount > 0 ? `Export All (${completedCount})` : t.exportAll}
          </Button>
        </div>
      </footer>

      {/* Mobile Quick Tools Bottom Sheet */}
      {toolsSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#141413]/50 p-3 backdrop-blur-[2px] sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Quick Tools"
          onClick={() => setToolsSheetOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_16px_48px_rgba(9,29,189,0.2)] sm:p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3.5 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#141413]">Quick Tools</h2>
                <p className="text-xs text-[#5a5a6a]">
                  Exports auto-named for {customerName}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setToolsSheetOpen(false)}
                aria-label="Close quick tools"
                className="h-8 w-8 rounded-full"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {QUICK_TOOLS.map((tool) => {
                const ToolIcon = tool.icon
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => {
                      setToolsSheetOpen(false)
                      onOpenTool(tool.id)
                    }}
                    className="flex flex-col items-start gap-2.5 rounded-2xl border border-[#e8eaf6] bg-[#f4f5fb] p-3.5 text-left transition-all hover:border-[#091DBD]/30 hover:bg-white active:scale-[0.98]"
                  >
                    <div
                      className={cn(
                        'flex h-9 w-9 items-center justify-center rounded-xl',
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
                      <p className="truncate text-xs font-bold text-[#141413]">
                        {tool.title}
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
      )}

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
                        Page {idx + 1}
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
