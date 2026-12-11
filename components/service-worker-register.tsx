'use client'

import { useEffect } from 'react'

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (!('serviceWorker' in navigator)) return

    // Never run the offline service worker in development — it caches dev chunks
    // and can leave preview iframes stuck on a blank page after rebuilds.
    if (process.env.NODE_ENV !== 'production') {
      void navigator.serviceWorker
        .getRegistrations()
        .then((registrations) =>
          Promise.all(registrations.map((reg) => reg.unregister())),
        )
        .catch(() => {})
      if ('caches' in window) {
        void caches
          .keys()
          .then((keys) =>
            Promise.all(
              keys
                .filter((key) => key.startsWith('next-docscan-') || key.startsWith('bongly-docscan-'))
                .map((key) => caches.delete(key)),
            ),
          )
          .catch(() => {})
      }
      return
    }

    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost') return

    let reloaded = false
    const hadController = Boolean(navigator.serviceWorker.controller)
    const onControllerChange = () => {
      if (!hadController || reloaded) return
      reloaded = true
      window.location.reload()
    }
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange)

    const register = async () => {
      try {
        const registration = await navigator.serviceWorker.register('/sw.js', {
          scope: '/',
          updateViaCache: 'none',
        })
        await registration.update()
      } catch {
        // Registration failure is non-fatal; the app remains usable online.
      }
    }

    if (document.readyState === 'complete') {
      void register()
    } else {
      window.addEventListener('load', register, { once: true })
    }

    return () => {
      window.removeEventListener('load', register)
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange)
    }
  }, [])

  return null
}
