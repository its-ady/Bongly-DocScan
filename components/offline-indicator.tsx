'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { Wifi, WifiOff, X } from 'lucide-react'

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}

function getOnlineSnapshot() {
  return navigator.onLine
}

function getServerSnapshot() {
  return true
}

export function OfflineIndicator() {
  const online = useSyncExternalStore(subscribeOnline, getOnlineSnapshot, getServerSnapshot)
  const [showBackOnline, setShowBackOnline] = useState(false)
  const [dismissedOffline, setDismissedOffline] = useState(false)

  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | null = null
    let wentOffline = !navigator.onLine

    const onOffline = () => {
      wentOffline = true
      if (hideTimer) clearTimeout(hideTimer)
      setShowBackOnline(false)
      setDismissedOffline(false)
    }

    const onOnline = () => {
      if (!wentOffline) return
      wentOffline = false
      setDismissedOffline(false)
      setShowBackOnline(true)
      hideTimer = setTimeout(() => setShowBackOnline(false), 2600)
    }

    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
      if (hideTimer) clearTimeout(hideTimer)
    }
  }, [])

  if (online && !showBackOnline) return null
  if (!online && dismissedOffline) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className={`relative z-40 flex w-full items-center justify-center px-3 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] text-[11px] font-semibold leading-none tracking-[0.02em] text-white transition-colors ${
        online ? 'bg-[#029E76]' : 'bg-[#DB7532]'
      }`}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {online ? (
          <>
            <Wifi className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Back online</span>
          </>
        ) : (
          <>
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Offline mode — all tools work</span>
          </>
        )}
      </div>

      {!online && (
        <button
          type="button"
          onClick={() => setDismissedOffline(true)}
          aria-label="Dismiss offline banner"
          className="absolute right-2.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/20 hover:text-white"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  )
}
