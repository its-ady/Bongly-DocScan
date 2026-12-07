'use client'

import { useState } from 'react'
import {
  ArrowLeft,
  Check,
  Download,
  Languages,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useSession } from '@/lib/session-store'
import { EXPORT_SIZE_OPTIONS } from '@/lib/types'
import { cn } from '@/lib/utils'

export function SettingsScreen({ onBack }: { onBack: () => void }) {
  const {
    exportSize,
    setExportSize,
    language,
    setLanguage,
    t,
    autoEnhanceDefault,
    setAutoEnhanceDefault,
    recentSessions,
    clearAllSessions,
    canInstallPwa,
    installPwa,
  } = useSession()
  const [confirmClearAll, setConfirmClearAll] = useState(false)

  return (
    <main className="flex min-h-[100dvh] flex-col bg-[#f4f5fb]/50 text-[#141413]">
      <header className="sticky top-0 z-10 border-b border-[#e8eaf6] bg-white/95 backdrop-blur">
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
          {/* Left Column: Language + Auto-Enhance + Storage */}
          <div className="space-y-5">
            {/* Language Selector */}
            <section className="rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_4px_24px_rgba(9,29,189,0.05)]">
              <div className="mb-3.5 flex items-center gap-2.5">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#091DBD]/10 text-[#091DBD]">
                  <Languages className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-[#141413]">{t.languageLabel}</h2>
                  <p className="text-xs text-[#5a5a6a]">{t.languageDesc}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5 rounded-full bg-[#f4f5fb] p-1">
                <button
                  type="button"
                  onClick={() => setLanguage('en')}
                  className={cn(
                    'rounded-full py-2 text-xs font-semibold transition-all',
                    language === 'en'
                      ? 'bg-[#091DBD] text-white shadow-xs'
                      : 'text-[#5a5a6a] hover:text-[#141413]',
                  )}
                >
                  English
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage('bn')}
                  className={cn(
                    'rounded-full py-2 text-xs font-semibold transition-all',
                    language === 'bn'
                      ? 'bg-[#091DBD] text-white shadow-xs'
                      : 'text-[#5a5a6a] hover:text-[#141413]',
                  )}
                >
                  বাংলা (Bengali)
                </button>
              </div>
            </section>

            {/* Auto-Enhance Default (Color-Only) */}
            <section className="rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_4px_24px_rgba(9,29,189,0.05)]">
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

            {/* Saved Customer Sessions / Storage Cleanup */}
            <section className="rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_4px_24px_rgba(9,29,189,0.05)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#141413]">{t.storageTitle}</h2>
                <span className="rounded-full bg-[#f4f5fb] px-2.5 py-0.5 text-xs font-semibold text-[#091DBD]">
                  {recentSessions.length}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#5a5a6a]">
                {t.storageDesc}
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={recentSessions.length === 0}
                onClick={() => setConfirmClearAll(true)}
                className="mt-3.5 h-10 w-full rounded-full border-[#DB7532]/40 text-xs font-semibold text-[#DB7532] hover:bg-[#DB7532] hover:text-white"
              >
                <Trash2 className="h-4 w-4" />
                {t.clearAllHistory}
              </Button>
            </section>
          </div>

          {/* Right Column: Default Export Size */}
          <section className="rounded-2xl border border-[#e0e4f8] bg-white p-5 shadow-[0_4px_24px_rgba(9,29,189,0.05)]">
            <h2 className="mb-1 text-sm font-bold text-[#141413]">
              {t.defaultExportSize}
            </h2>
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
