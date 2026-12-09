'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  Check,
  Download,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { FolderTabHeader } from '@/components/ui/folder-tab'
import { Progress } from '@/components/ui/progress'
import { useSession, type CustomerSession } from '@/lib/session-store'
import { useBackButton } from '@/lib/use-back-button'
import { formatBytes } from '@/lib/i18n'
import { EXPORT_SIZE_OPTIONS } from '@/lib/types'
import { cn } from '@/lib/utils'

function estimateSessionsBytes(sessions: CustomerSession[]): number {
  let total = 0
  for (const s of sessions) {
    for (const doc of Object.values(s.docs)) {
      if (doc.front) total += Math.round((doc.front.length * 3) / 4)
      if (doc.back) total += Math.round((doc.back.length * 3) / 4)
      if (doc.images) {
        for (const img of doc.images) {
          total += Math.round((img.src.length * 3) / 4)
        }
      }
    }
  }
  return total
}

export function SettingsScreen({ onBack }: { onBack: () => void }) {
  const {
    exportSize,
    setExportSize,
    t,
    autoEnhanceDefault,
    setAutoEnhanceDefault,
    recentSessions,
    clearAllSessions,
    canInstallPwa,
    installPwa,
  } = useSession()
  const [confirmClearAll, setConfirmClearAll] = useState(false)
  const [deviceQuota, setDeviceQuota] = useState<{ usage: number; quota: number } | null>(null)

  useBackButton(confirmClearAll, () => setConfirmClearAll(false))

  const savedScansBytes = useMemo(
    () => estimateSessionsBytes(recentSessions),
    [recentSessions],
  )

  useEffect(() => {
    let cancelled = false
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      navigator.storage
        .estimate()
        .then((est) => {
          if (cancelled) return
          if (typeof est.usage === 'number' && typeof est.quota === 'number' && est.quota > 0) {
            setDeviceQuota({ usage: est.usage, quota: est.quota })
          }
        })
        .catch(() => {})
    }
    return () => {
      cancelled = true
    }
  }, [recentSessions.length])

  // Visual progress against a comfortable 100 MB offline scan budget (or device quota if smaller)
  const budgetBytes = deviceQuota?.quota
    ? Math.min(deviceQuota.quota, 150 * 1024 * 1024)
    : 150 * 1024 * 1024
  const usedDisplayBytes = Math.max(savedScansBytes, deviceQuota?.usage ?? 0)
  const storagePct = Math.min(100, Math.round((usedDisplayBytes / Math.max(1, budgetBytes)) * 100))

  return (
    <main className="flex min-h-[100dvh] flex-col bg-[#f4f5fb]/50 text-[#141413]">
      <header className="sticky top-0 z-30 border-b border-[#e8eaf6] bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-4xl items-center gap-2 px-4 py-3 sm:px-6">
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label={t.back}
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <h1 className="text-lg font-bold text-[#141413]">{t.settings}</h1>
        </div>
      </header>

      <div className="mx-auto w-full max-w-4xl flex-1 px-4 py-5 sm:px-6 lg:py-8">
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {/* Left Column: Auto-Enhance + Install + Storage Meter */}
          <div className="space-y-5">
            {/* Auto-Enhance Default (Color-Only) */}
            <section className="flex flex-col">
              <FolderTabHeader label={t.autoEnhanceTitle} colorHex="#029E76" />
              <div className="relative z-[3] -mt-3 rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_6px_22px_rgba(9,29,189,0.05)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#029E76]/15 text-[#029E76]">
                    <Sparkles className="h-5 w-5" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-[#141413]">
                      {t.autoEnhanceTitle}
                    </h2>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#5a5a6a]">
                      {t.autoEnhanceDesc}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoEnhanceDefault}
                  onClick={() => setAutoEnhanceDefault(!autoEnhanceDefault)}
                  className={cn(
                    'relative mt-1 inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors',
                    autoEnhanceDefault ? 'bg-[#029E76]' : 'bg-[#d8dcf0]',
                  )}
                >
                  <span
                    className={cn(
                      'inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform',
                      autoEnhanceDefault ? 'translate-x-6' : 'translate-x-1',
                    )}
                  />
                </button>
              </div>
              </div>
            </section>

            {/* Install App Card (if supported) */}
            {canInstallPwa && (
              <section className="rounded-2xl border border-[#029E76]/30 bg-white p-5 shadow-[0_4px_24px_rgba(2,158,118,0.08)]">
                <h2 className="text-sm font-bold text-[#141413]">{t.installApp}</h2>
                <p className="mt-0.5 text-xs text-[#5a5a6a]">{t.installAppDesc}</p>
                <Button
                  type="button"
                  onClick={async () => {
                    const ok = await installPwa()
                    if (ok) toast.success('Bongly DocScan installed!')
                  }}
                  className="mt-3.5 h-10 rounded-full bg-[#029E76] px-5 text-xs font-semibold text-white hover:bg-[#028765]"
                >
                  <Download className="h-4 w-4" />
                  {t.installApp}
                </Button>
              </section>
            )}

            {/* Saved Customer Sessions & Live Storage Meter */}
            <section className="flex flex-col">
              <FolderTabHeader
                label={t.storageTitle}
                colorHex="#5b708b"
                rightSlot={
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#091DBD] ring-1 ring-[#e0e4f8]">
                    {recentSessions.length} saved
                  </span>
                }
              />
              <div className="relative z-[3] -mt-3 rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_6px_22px_rgba(9,29,189,0.05)]">
                <p className="text-xs text-[#5a5a6a]">{t.storageDesc}</p>

                {/* Storage Usage Meter */}
                <div className="mt-3.5 rounded-xl bg-[#f4f5fb] p-3.5">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#141413]">Device storage used</span>
                    <span className="font-bold tabular-nums text-[#091DBD]">
                      {formatBytes(savedScansBytes)}
                      {deviceQuota?.usage && deviceQuota.usage > savedScansBytes + 512 * 1024
                        ? ` (${formatBytes(deviceQuota.usage)} total)`
                        : ''}
                    </span>
                  </div>
                  <Progress value={storagePct} className="h-2" />
                  <p className="mt-1.5 text-[11px] text-[#5a5a6a]">
                    {recentSessions.length === 0
                      ? 'No saved customer scans on device.'
                      : `${recentSessions.length} saved ${recentSessions.length === 1 ? 'customer' : 'customers'} stored offline.`}
                  </p>
                </div>

                <div className="mt-4 border-t border-dashed border-[#dde2f5] pt-3.5">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={recentSessions.length === 0}
                    onClick={() => setConfirmClearAll(true)}
                    className="h-10 w-full rounded-full border-red-600/40 text-xs font-semibold text-red-600 hover:bg-red-600 hover:text-white"
                  >
                    <Trash2 className="h-4 w-4" />
                    {t.clearAllHistory}
                  </Button>
                </div>
              </div>
            </section>
          </div>

          {/* Right Column: Default Export Size */}
          <section className="flex flex-col">
            <FolderTabHeader label={t.defaultExportSize} colorHex="#091DBD" />
            <div className="relative z-[3] -mt-3 rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_6px_22px_rgba(9,29,189,0.05)]">
              <p className="mb-4 text-xs leading-relaxed text-[#5a5a6a]">
                {t.defaultExportSizeDesc}
              </p>

              <div className="flex flex-col gap-2.5">
                {EXPORT_SIZE_OPTIONS.map((option) => {
                  const active = option.value === exportSize
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setExportSize(option.value)}
                      className={cn(
                        'flex items-center justify-between rounded-2xl border p-3.5 text-left transition-colors',
                        active
                          ? 'border-[#091DBD] bg-[#091DBD]/5 shadow-[0_4px_16px_rgba(9,29,189,0.08)]'
                          : 'border-[#e0e4f8] bg-[#f4f5fb]/40 hover:border-[#091DBD]/40',
                      )}
                    >
                      <span
                        className={cn(
                          'text-sm font-semibold',
                          active ? 'text-[#091DBD]' : 'text-[#141413]',
                        )}
                      >
                        {t.exportSizeLabels[option.value]}
                      </span>
                      {active && <Check className="h-5 w-5 text-[#091DBD]" />}
                    </button>
                  )
                })}
              </div>
            </div>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClearAll}
        title={`${t.clearAllHistory}?`}
        description={t.clearAllHistoryDesc}
        confirmLabel="Clear All"
        cancelLabel={t.cancel}
        destructive
        onCancel={() => setConfirmClearAll(false)}
        onConfirm={() => {
          clearAllSessions()
          setConfirmClearAll(false)
          toast.message('All saved customer sessions cleared.')
          onBack()
        }}
      />
    </main>
  )
}
