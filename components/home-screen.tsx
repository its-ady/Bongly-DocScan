'use client'

import { useState } from 'react'
import Image from 'next/image'
import {
  ArrowRight,
  Clock,
  Download,
  FolderOpen,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { QUICK_TOOLS, type ToolId } from '@/components/tools/tool-shared'
import { useSession, type CustomerSession } from '@/lib/session-store'
import { useBackButton } from '@/lib/use-back-button'
import { DOC_CONFIGS, isDocComplete } from '@/lib/types'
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
}: {
  onOpenTool: (tool: ToolId) => void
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

  const canStart = name.trim().length > 0

  const submit = () => {
    if (canStart) startSession(name)
  }

  return (
    <main className="flex min-h-[100dvh] flex-col bg-white text-[#141413]">
      {/* Responsive Navbar */}
      <header className="sticky top-0 z-10 border-b border-[#e8eaf6] bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <Image
              src="/logo.png"
              alt="Bongly DocScan logo"
              width={40}
              height={40}
              priority
              className="h-9 w-9 rounded-xl shadow-xs"
            />
            <span className="text-base font-bold tracking-tight sm:text-lg">
              <span className="text-[#091DBD]">Bongly</span>{' '}
              <span className="text-[#DB7532]">DocScan</span>
            </span>
          </div>

          {canInstallPwa && (
            <button
              type="button"
              onClick={async () => {
                const ok = await installPwa()
                if (ok) toast.success('Bongly DocScan installed!')
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#029E76]/30 bg-[#029E76]/10 px-3.5 py-1.5 text-xs font-semibold text-[#016b50] transition-colors hover:bg-[#029E76] hover:text-white"
            >
              <Download className="h-3.5 w-3.5" />
              {t.installApp}
            </button>
          )}
        </div>
      </header>

      {/* Hero + Customer Session Start (Responsive 1-col Mobile / 2-col Tablet & PC) */}
      <section className="flex-1 bg-[linear-gradient(135deg,#f0f2ff_0%,#FFFFFF_62%)]">
        <div className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-6 sm:py-8 lg:py-10">
          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12 lg:gap-10">
            {/* Left: Clean Hero Intro */}
            <div className="flex flex-col items-center text-center lg:col-span-6 lg:items-start lg:text-left">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#091DBD]/10 px-3 py-1 text-[11px] font-semibold tracking-wider text-[#091DBD]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#029E76]" />
                {t.tagline}
              </span>

              <h1 className="mt-3 text-balance text-2xl font-bold tracking-tight text-[#141413] sm:text-3xl lg:text-4xl">
                Fast <span className="text-[#091DBD]">ID & Passport</span> Scanner
              </h1>

              <p className="mt-2.5 max-w-md text-pretty text-sm leading-relaxed text-[#5a5a6a] sm:text-[15px]">
                {t.homeSubtitle}
              </p>
            </div>

            {/* Right: Start New Customer Session Card */}
            <div className="mx-auto w-full max-w-md lg:col-span-6 lg:max-w-none">
              <div className="rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_4px_24px_rgba(9,29,189,0.09)] sm:p-7">
                <div className="mb-5 flex items-center gap-3.5">
                  <Image
                    src="/logo.png"
                    alt="Bongly DocScan"
                    width={56}
                    height={56}
                    className="h-12 w-12 rounded-xl shadow-xs"
                  />
                  <div>
                    <h2 className="text-base font-bold text-[#141413] sm:text-lg">
                      {t.startSession}
                    </h2>
                    <p className="text-xs text-[#5a5a6a]">{t.customerNameHint}</p>
                  </div>
                </div>

                <form
                  className="flex flex-col gap-4"
                  onSubmit={(e) => {
                    e.preventDefault()
                    submit()
                  }}
                >
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="customer-name" className="text-sm font-semibold text-[#141413]">
                      {t.customerName}
                    </Label>
                    <Input
                      id="customer-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t.customerNamePlaceholder}
                      autoComplete="off"
                      autoFocus
                      className="h-12 rounded-xl border-[#e0e4f8] bg-[#f4f5fb]/70 text-base text-[#141413]"
                    />
                  </div>

                  <Button
                    type="submit"
                    disabled={!canStart}
                    className="h-12 w-full rounded-full text-base font-semibold"
                  >
                    {t.startSession}
                    <ArrowRight className="ml-1 h-5 w-5" aria-hidden="true" />
                  </Button>
                </form>
              </div>
            </div>
          </div>

          {/* Quick PDF & Image Tools — 1-tap instant access without needing customer session */}
          <div className="mt-6 rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_24px_rgba(9,29,189,0.06)] sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#141413] sm:text-base">
                  Quick PDF & Image Tools
                </h2>
                <p className="text-xs text-[#5a5a6a]">
                  Resize, build PDFs & sign directly — no setup
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {QUICK_TOOLS.map((tool) => {
                const Icon = tool.icon
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => onOpenTool(tool.id)}
                    className="group flex flex-col items-start gap-2.5 rounded-2xl border border-transparent bg-[#f4f5fb] p-3.5 text-left transition-all hover:border-[#091DBD]/25 hover:bg-[#eef0fc] active:scale-[0.98] sm:p-4"
                  >
                    <div
                      className={cn(
                        'flex h-10 w-10 items-center justify-center rounded-xl transition-transform group-hover:scale-105',
                        tool.accent === 'green'
                          ? 'bg-[#029E76]/15 text-[#029E76]'
                          : tool.accent === 'orange'
                            ? 'bg-[#DB7532]/15 text-[#DB7532]'
                            : 'bg-[#091DBD]/12 text-[#091DBD]',
                      )}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 w-full">
                      <p className="truncate text-sm font-bold text-[#141413] group-hover:text-[#091DBD]">
                        {tool.title}
                      </p>
                      <p className="mt-0.5 line-clamp-1 text-xs text-[#5a5a6a]">
                        {tool.desc}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Recent Customers Responsive Grid (1 col Mobile, 2 col Tablet, 3 col PC) */}
          {recentSessions.length > 0 && (
            <div className="mt-6 rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_24px_rgba(9,29,189,0.06)] sm:p-6">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#5a5a6a]">
                  {t.recentCustomers}
                </h2>
                <span className="rounded-full bg-[#f4f5fb] px-2.5 py-0.5 text-xs font-semibold text-[#091DBD]">
                  {recentSessions.length}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {recentSessions.map((session) => {
                  const doneCount = countCompletedDocs(session)
                  const initial = (session.customerName.trim()[0] ?? 'C').toUpperCase()
                  return (
                    <div
                      key={session.id}
                      className="flex items-center justify-between gap-2.5 rounded-xl bg-[#f4f5fb] p-3 transition-colors hover:bg-[#eceffb]"
                    >
                      <button
                        type="button"
                        onClick={() => resumeSession(session.id)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#DB7532] text-sm font-bold text-white">
                          {initial}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[#141413]">
                            {session.customerName}
                          </p>
                          <p className="flex items-center gap-1.5 text-[11px] text-[#5a5a6a]">
                            <span className="font-semibold text-[#016b50]">
                              {t.docsDone(doneCount, DOC_CONFIGS.length)}
                            </span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-0.5 truncate">
                              <Clock className="h-3 w-3 shrink-0" />
                              {formatSessionTime(session.updatedAt)}
                            </span>
                          </p>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => resumeSession(session.id)}
                          className="inline-flex h-8 items-center gap-1 rounded-full border border-[#091DBD]/20 bg-white px-3 text-xs font-semibold text-[#091DBD] transition-colors hover:bg-[#091DBD] hover:text-white"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          {t.resume}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(session)}
                          aria-label={`${t.deleteCustomer} ${session.customerName}`}
                          className="flex h-8 w-8 items-center justify-center rounded-full text-[#5a5a6a] transition-colors hover:bg-white hover:text-[#DB7532]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Responsive Footer */}
      <footer className="border-t border-[#e8eaf6] bg-white">
        <div className="mx-auto flex w-full max-w-5xl flex-col items-center justify-between gap-2 px-4 py-4 text-center sm:flex-row sm:px-6">
          <span className="text-xs font-bold">
            <span className="text-[#091DBD]">Bongly</span>{' '}
            <span className="text-[#DB7532]">DocScan</span>
          </span>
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
