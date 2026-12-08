'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { Wifi, WifiOff } from 'lucide-react'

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

  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | null = null
    let wentOffline = !navigator.onLine

    const onOffline = () => {
      wentOffline = true
      if (hideTimer) clearTimeout(hideTimer)
      setShowBackOnline(false)
    }

    const onOnline = () => {
      if (!wentOffline) return
      wentOffline = false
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

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold shadow-lg transition-all ${
        online ? 'bg-[#029E76] text-white' : 'bg-[#DB7532] text-white'
      }`}
    >
      {online ? (
        <>
          <Wifi className="h-3.5 w-3.5 shrink-0" />
          <span className="whitespace-nowrap">Back online</span>
        </>
      ) : (
        <>
          <WifiOff className="h-3.5 w-3.5 shrink-0" />
          <span className="whitespace-nowrap">Offline mode — all tools work</span>
        </>
      )}
    </div>
  )
}
