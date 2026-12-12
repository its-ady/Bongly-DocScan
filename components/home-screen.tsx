'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import {
  ArrowRight,
  ChevronRight,
  Clock,
  Download,
  Printer,
  Scan,
  Settings,
  Trash2,
  UserSquare2,
} from 'lucide-react'
import { toast } from 'sonner'
import { BrandWordmark } from '@/components/brand-wordmark'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { FolderTabHeader } from '@/components/ui/folder-tab'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { QUICK_TOOLS, type ToolId } from '@/components/tools/tool-shared'
import { useSession, type CustomerSession } from '@/lib/session-store'
import { useBackButton } from '@/lib/use-back-button'
import { DOC_CONFIGS, isDocComplete } from '@/lib/types'
import {
  prefetchTool,
  prefetchToolsWorkspace,
  scheduleIdle,
} from '@/lib/prefetch-modules'
import { cn } from '@/lib/utils'

function countCompletedDocs(session: CustomerSession): number {
  return DOC_CONFIGS.filter((c) => isDocComplete(c, session.docs[c.id])).length
}

function formatSessionTime(timestamp: number): string {
  const date = new Date(timestamp)
  const now = new Date()
  const sameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear()
  const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (sameDay) return `Today, ${timeStr}`
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${timeStr}`
}

export function HomeScreen({
  onOpenTool,
  onOpenSettings,
  onQuickScan,
}: {
  onOpenTool: (tool: ToolId) => void
  onOpenSettings: () => void
  onQuickScan: (docId: 'image-tools' | 'others') => void
}) {
  const {
    startSession,
    recentSessions,
    resumeSession,
    deleteSession,
    t,
    canInstallPwa,
    installPwa,
  } = useSession()
  const [name, setName] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<CustomerSession | null>(null)

  useBackButton(deleteTarget !== null, () => setDeleteTarget(null))

  // Silently warm frequently used tools in the background once initial paint settles
  useEffect(() => {
    return scheduleIdle(() => {
      prefetchToolsWorkspace()
      prefetchTool('id-print-studio')
      prefetchTool('pdf-verify')
    }, 900)
  }, [])

  const canStart = name.trim().length > 0

  const submit = () => {
    if (canStart) startSession(name)
  }

  return (
    <main className="flex min-h-[100dvh] flex-col bg-white text-[#141413]">
      {/* Minimal Sticky Navbar */}
      <header className="sticky top-0 z-30 border-b border-[#e8eaf6] bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <Image
              src="/logo.png"
              alt="Next DocScan logo"
              width={40}
              height={40}
              priority
              className="h-9 w-9 rounded-xl object-cover shadow-xs"
            />
            <BrandWordmark className="text-base sm:text-lg" />
          </div>

          <div className="flex items-center gap-2">
            {canInstallPwa && (
              <button
                type="button"
                onClick={async () => {
                  const ok = await installPwa()
                  if (ok) toast.success('Next DocScan installed!')
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#029E76]/30 bg-[#029E76]/10 px-3.5 py-1.5 text-xs font-semibold text-[#016b50] transition-colors hover:bg-[#029E76] hover:text-white"
              >
                <Download className="h-3.5 w-3.5" />
                {t.installApp}
              </button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onOpenSettings}
              aria-label={t.settings}
              title={t.settings}
              className="h-9 w-9 shrink-0 rounded-full border border-[#e0e4f8] bg-white text-[#141413] shadow-2xs transition-colors hover:border-[#091DBD]/40 hover:bg-[#f4f5fb] hover:text-[#091DBD]"
            >
              <Settings className="h-4.5 w-4.5" />
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <section className="flex-1 bg-[linear-gradient(155deg,#f0f2ff_0%,#FFFFFF_48%)]">
        <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-9 lg:py-11">
          {/* Hero + Start Customer Session */}
          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12 lg:gap-10">
            {/* Left Intro */}
            <div className="flex flex-col items-center text-center lg:col-span-6 lg:items-start lg:text-left">
              <h1 className="text-[23px] font-bold tracking-tight text-[#141413] sm:text-3xl lg:text-[33px] lg:whitespace-nowrap">
                Scan, <span className="text-[#091DBD]">Resize &amp; Print</span> Docs
              </h1>
              <p className="mt-2.5 max-w-[34rem] text-pretty text-sm leading-relaxed text-[#5a5a6a] sm:text-[15px]">
                {t.homeSubtitle}
              </p>
            </div>

            {/* Right Clean Folder-Tabbed Hero Start Card */}
            <div className="mx-auto w-full max-w-md lg:col-span-6 lg:max-w-none">
              <div className="flex flex-col">
                <FolderTabHeader
                  label="New Customer"
                  colorHex="#091DBD"
                  rightSlot={
                    <span className="text-[11px] font-semibold text-[#016b50]">
                      100% Offline
                    </span>
                  }
                />
                <div className="relative z-[3] -mt-3 rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_8px_30px_rgba(9,29,189,0.08)] sm:p-7">
                  <form
                    className="flex flex-col gap-4"
                    onSubmit={(e) => {
                      e.preventDefault()
                      submit()
                    }}
                  >
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="customer-name" className="sr-only">
                        {t.customerName}
                      </Label>
                      <p className="px-1 text-xs font-medium text-[#5a5a6a]">
                        {t.customerNameHint}
                      </p>
                      <Input
                        id="customer-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={t.customerName}
                        autoComplete="off"
                        autoFocus
                        className="h-12 rounded-full border-[#e0e4f8] bg-[#f4f5fb] px-5 text-base text-[#141413] placeholder:text-[#5a5a6a]/70 focus-visible:border-[#091DBD] focus-visible:bg-white"
                      />
                    </div>

                    <div className="border-t border-dashed border-[#dde2f5] pt-3.5">
                      <Button
                        type="submit"
                        disabled={!canStart}
                        className="h-12 w-full rounded-full text-base font-semibold shadow-sm"
                      >
                        {t.startSession}
                        <ArrowRight className="ml-1 h-5 w-5" aria-hidden="true" />
                      </Button>
                    </div>
                  </form>
                </div>
              </div>

              {/* Direct Shortcut Pills (Option 2: No customer session required) */}
              <div className="mt-3.5 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => onQuickScan('image-tools')}
                  className="group flex items-center justify-center gap-2 rounded-full border border-[#DB7532]/45 bg-white px-3 py-2.5 text-left shadow-[0_4px_16px_rgba(219,117,50,0.08)] transition-all hover:border-[#DB7532] hover:bg-[#DB7532]/5 hover:shadow-[0_6px_20px_rgba(219,117,50,0.14)] active:scale-[0.98] sm:gap-2.5 sm:px-4"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#DB7532]/15 text-[#DB7532] transition-transform group-hover:scale-105">
                    <UserSquare2 className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="truncate text-xs font-bold text-[#141413] sm:text-sm">
                    Passport Photo
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onQuickScan('others')}
                  className="group flex items-center justify-center gap-2 rounded-full border border-[#029E76]/45 bg-white px-3 py-2.5 text-left shadow-[0_4px_16px_rgba(2,158,118,0.08)] transition-all hover:border-[#029E76] hover:bg-[#029E76]/5 hover:shadow-[0_6px_20px_rgba(2,158,118,0.14)] active:scale-[0.98] sm:gap-2.5 sm:px-4"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#029E76]/15 text-[#029E76] transition-transform group-hover:scale-105">
                    <Scan className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="truncate text-xs font-bold text-[#141413] sm:text-sm">
                    Quick Doc Scan
                  </span>
                </button>
              </div>

              {/* Flagship Print Studio Button — Full-Width Blue Outline */}
              <button
                type="button"
                onClick={() => onOpenTool('id-print-studio')}
                onMouseEnter={() => {
                  prefetchToolsWorkspace()
                  prefetchTool('id-print-studio')
                }}
                onFocus={() => {
                  prefetchToolsWorkspace()
                  prefetchTool('id-print-studio')
                }}
                className="group relative mt-2.5 flex w-full items-center justify-between gap-3 overflow-hidden rounded-full border-[1.5px] border-[#091DBD] bg-[linear-gradient(95deg,#f3f6ff_0%,#FFFFFF_52%,#edf1ff_100%)] px-3.5 py-2.5 text-left shadow-[0_6px_22px_rgba(9,29,189,0.11)] ring-1 ring-inset ring-[#091DBD]/10 transition-all duration-200 hover:bg-[linear-gradient(95deg,#eaf0ff_0%,#FFFFFF_50%,#e3eaff_100%)] hover:shadow-[0_10px_28px_rgba(9,29,189,0.18)] active:scale-[0.99] sm:px-4 sm:py-3"
              >
                {/* Subtle precision ruler ticks accent on right edge */}
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute right-10 top-1/2 h-14 w-28 -translate-y-1/2 text-[#091DBD] opacity-[0.07] transition-opacity duration-200 group-hover:opacity-[0.12]"
                  viewBox="0 0 112 56"
                  fill="none"
                >
                  <path
                    d="M8 10H104M8 46H104M16 10V18M28 10V15M40 10V18M52 10V15M64 10V18M76 10V15M88 10V18M100 10V15M16 46V38M28 46V41M40 46V38M52 46V41M64 46V38M76 46V41M88 46V38M100 46V41"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                  <rect
                    x="24"
                    y="21"
                    width="28"
                    height="14"
                    rx="2"
                    stroke="currentColor"
                    strokeWidth="1.25"
                    strokeDasharray="3 2"
                  />
                  <rect
                    x="58"
                    y="21"
                    width="28"
                    height="14"
                    rx="2"
                    stroke="currentColor"
                    strokeWidth="1.25"
                    strokeDasharray="3 2"
                  />
                </svg>

                <div className="relative flex min-w-0 items-center gap-3">
                  {/* Dashed precision cut-mark halo around Printer icon */}
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-dashed border-[#091DBD]/45 p-0.5 transition-transform duration-200 group-hover:scale-105 group-hover:border-[#091DBD]">
                    <span className="flex h-full w-full items-center justify-center rounded-full bg-[#091DBD]/12 text-[#091DBD]">
                      <Printer className="h-4.5 w-4.5" aria-hidden="true" />
                    </span>
                  </span>

                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold tracking-tight text-[#091DBD] sm:text-[15px]">
                      Print Studio
                    </p>
                    <p className="truncate text-[11px] font-medium text-[#5a5a6a] sm:text-xs">
                      ID · Big Aadhaar · Admit · A4 &amp; 4×6
                    </p>
                  </div>
                </div>

                <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#091DBD]/30 bg-white text-[#091DBD] transition-all duration-200 group-hover:translate-x-0.5 group-hover:border-[#091DBD] group-hover:bg-[#091DBD] group-hover:text-white">
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </span>
              </button>
            </div>
          </div>

          {/* Quick Tools — Direct Flat Tiles (No Heavy Outer Box Nesting) */}
          <div className="mt-8 sm:mt-10">
            <div className="mb-3.5 flex items-baseline justify-between gap-2">
              <h2 className="text-base font-bold text-[#141413]">Quick Tools</h2>
              <span className="text-xs text-[#5a5a6a]">Direct access · No setup</span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {QUICK_TOOLS.filter((tool) => tool.id !== 'id-print-studio').map((tool) => {
                const Icon = tool.icon
                const stripClass =
                  tool.accent === 'green'
                    ? 'bg-[#029E76]'
                    : tool.accent === 'orange'
                      ? 'bg-[#DB7532]'
                      : 'bg-[#091DBD]'
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => onOpenTool(tool.id)}
                    onMouseEnter={() => {
                      prefetchToolsWorkspace()
                      prefetchTool(tool.id)
                    }}
                    onFocus={() => {
                      prefetchToolsWorkspace()
                      prefetchTool(tool.id)
                    }}
                    className="group relative flex items-center gap-3 overflow-hidden rounded-2xl border border-[#e0e4f8] bg-white p-3.5 text-left shadow-[0_4px_18px_rgba(9,29,189,0.05)] transition-all hover:border-[#091DBD]/35 hover:shadow-[0_8px_24px_rgba(9,29,189,0.1)] active:scale-[0.985] sm:flex-col sm:items-start sm:pt-4"
                  >
                    <span
                      className={cn(
                        'absolute inset-y-0 left-0 w-1.5 sm:inset-x-0 sm:inset-y-auto sm:top-0 sm:h-1 sm:w-auto',
                        stripClass,
                      )}
                      aria-hidden="true"
                    />
                    <div
                      className={cn(
                        'ml-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-105 sm:ml-0',
                        tool.accent === 'green'
                          ? 'bg-[#029E76]/15 text-[#029E76]'
                          : tool.accent === 'orange'
                            ? 'bg-[#DB7532]/15 text-[#DB7532]'
                            : 'bg-[#091DBD]/12 text-[#091DBD]',
                      )}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1 sm:w-full">
                      <p className="truncate text-sm font-bold text-[#141413] group-hover:text-[#091DBD]">
                        {tool.title}
                      </p>
                      <p className="mt-0.5 line-clamp-1 text-xs text-[#5a5a6a]">
                        {tool.desc}
                      </p>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#5a5a6a] transition-transform group-hover:translate-x-0.5 group-hover:text-[#091DBD] sm:hidden" />
                  </button>
                )
              })}
            </div>
          </div>

          {/* Recent Sessions — Option 4 High-Speed Horizontal Split Cards */}
          {recentSessions.length > 0 && (
            <div className="mt-8 sm:mt-10">
              <div className="mb-3.5 flex items-center justify-between">
                <h2 className="text-base font-bold text-[#141413]">
                  {t.recentCustomers}
                </h2>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-[#5a5a6a] ring-1 ring-[#e0e4f8]">
                  {recentSessions.length} saved
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {recentSessions.map((session) => {
                  const doneCount = countCompletedDocs(session)
                  const initial = (session.customerName.trim()[0] ?? 'C').toUpperCase()
                  return (
                    <div
                      key={session.id}
                      className="relative flex items-center justify-between gap-2 overflow-hidden rounded-2xl border border-[#e0e4f8] bg-white px-3.5 py-3 shadow-[0_4px_18px_rgba(9,29,189,0.05)] transition-all hover:border-[#091DBD]/30 hover:shadow-[0_8px_24px_rgba(9,29,189,0.09)]"
                    >
                      <span
                        className={cn(
                          'absolute inset-y-0 left-0 w-1.5',
                          doneCount > 0 ? 'bg-[#029E76]' : 'bg-[#091DBD]',
                        )}
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        onClick={() => resumeSession(session.id)}
                        className="group ml-1 flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#DB7532] text-sm font-bold text-white shadow-2xs">
                          {initial}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[#141413] group-hover:text-[#091DBD]">
                            {session.customerName}
                          </p>
                          <p className="mt-0.5 flex items-center gap-2 text-xs text-[#5a5a6a]">
                            <span className="inline-flex items-center gap-1 font-semibold text-[#016b50]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#029E76]" />
                              {t.docsDone(doneCount, DOC_CONFIGS.length)}
                            </span>
                            <span className="text-[#c8cde0]">·</span>
                            <span className="inline-flex items-center gap-1 truncate">
                              <Clock className="h-3 w-3 shrink-0" />
                              {formatSessionTime(session.updatedAt)}
                            </span>
                          </p>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-[#5a5a6a] transition-transform group-hover:translate-x-0.5 group-hover:text-[#091DBD]" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setDeleteTarget(session)}
                        aria-label={`${t.deleteCustomer} ${session.customerName}`}
                        title={t.deleteCustomer}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600 transition-colors hover:bg-red-600 hover:text-white"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Clean Minimal Footer */}
      <footer className="border-t border-[#e8eaf6] bg-white">
        <div className="mx-auto flex w-full max-w-5xl flex-col items-center justify-between gap-2 px-4 py-4 text-center sm:flex-row sm:px-6">
          <BrandWordmark className="text-xs" />
          <p className="text-xs text-[#5a5a6a]">{t.footerPrivacy}</p>
        </div>
      </footer>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={
          deleteTarget
            ? `${t.deleteCustomer}: ${deleteTarget.customerName}?`
            : t.deleteCustomer
        }
        description={t.deleteCustomerDesc}
        confirmLabel="Delete"
        cancelLabel={t.cancel}
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteSession(deleteTarget.id)
            toast.message(`${deleteTarget.customerName} deleted.`)
          }
          setDeleteTarget(null)
        }}
      />
    </main>
  )
}
