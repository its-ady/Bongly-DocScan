'use client'

import { useEffect, useRef } from 'react'

interface BackEntry {
  id: number
  onBack: () => void
}

let nextBackId = 1
const stack: BackEntry[] = []
let ignorePopCount = 0
let listenerAttached = false

function handlePopState() {
  if (ignorePopCount > 0) {
    ignorePopCount -= 1
    return
  }
  const top = stack.pop()
  if (top) {
    top.onBack()
  }
}

function ensureListener() {
  if (typeof window === 'undefined' || listenerAttached) return
  window.addEventListener('popstate', handlePopState)
  listenerAttached = true
}

/**
 * Registers a LIFO Android/browser Back-button handler while `active` is true.
 * Preserves Next.js App Router history state and automatically cleans up when
 * dismissed via UI controls so history depth stays strictly synchronized.
 */
export function useBackButton(active: boolean, onBack: () => void) {
  const onBackRef = useRef(onBack)

  useEffect(() => {
    onBackRef.current = onBack
  }, [onBack])

  useEffect(() => {
    if (!active || typeof window === 'undefined') return
    ensureListener()

    const id = nextBackId++
    const entry: BackEntry = {
      id,
      onBack: () => onBackRef.current(),
    }
    stack.push(entry)

    try {
      const prevState =
        window.history.state && typeof window.history.state === 'object'
          ? window.history.state
          : {}
      window.history.pushState({ ...prevState, __bonglyBackId: id }, '')
    } catch {
      // Ignore restricted history environments
    }

    return () => {
      const idx = stack.findIndex((item) => item.id === id)
      if (idx !== -1) {
        stack.splice(idx, 1)
        ignorePopCount += 1
        try {
          window.history.back()
        } catch {
          ignorePopCount = Math.max(0, ignorePopCount - 1)
        }
      }
    }
  }, [active])
}
