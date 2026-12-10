'use client'

import { useEffect } from 'react'
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react'

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('[Bongly DocScan] Unexpected runtime error:', error)
  }, [error])

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#f4f5fb] px-4 py-10">
      <section
        role="alert"
        className="w-full max-w-md rounded-2xl border border-[#e0e4f8] bg-white p-6 text-center shadow-[0_4px_24px_rgba(9,29,189,0.08)] sm:p-8"
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#DB7532]/15 text-[#DB7532]">
          <AlertTriangle className="h-6 w-6" />
        </div>

        <h1 className="mt-4 text-xl font-bold text-[#141413]">
          Something went wrong
        </h1>

        <p className="mt-2 text-sm leading-relaxed text-[#5a5a6a]">
          Your saved documents stay safely stored on this device. Try recovering this screen or reloading the app.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border-[1.5px] border-[#091DBD] bg-white px-5 text-sm font-semibold text-[#091DBD] transition-colors hover:bg-[#091DBD]/6"
          >
            <RefreshCw className="h-4 w-4" />
            Reload App
          </button>

          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#091DBD] px-6 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#091DBD]/90"
          >
            <RotateCcw className="h-4 w-4" />
            Try Again
          </button>
        </div>
      </section>
    </main>
  )
}
