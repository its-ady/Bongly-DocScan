'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'
import type { DocData, DocId, DocStore, ExportSize } from '@/lib/types'
import { STRINGS, type Translations } from '@/lib/i18n'
import { idbGet, idbSet } from '@/lib/idb'
import { createSafeId } from '@/lib/utils'

const VALID_EXPORT_SIZES: ReadonlySet<ExportSize> = new Set<ExportSize>([
  'original',
  'under300',
  'under200',
  'under100',
  'under50',
])

const SETTINGS_KEY = 'qds:exportSize'
const ENHANCE_KEY = 'qds:autoEnhance'
const LEGACY_SESSION_KEY = 'session'
const SESSIONS_KEY = 'sessions:v2'
const MAX_RECENT_SESSIONS = 12

export interface CustomerSession {
  id: string
  customerName: string
  docs: DocStore
  updatedAt: number
}

interface PersistedLegacySession {
  customerName: string
  hasSession: boolean
  docs: DocStore
}

interface PersistedV2 {
  activeSessionId: string | null
  sessions: CustomerSession[]
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface SessionContextValue {
  hydrated: boolean
  activeSessionId: string | null
  customerName: string
  hasSession: boolean
  docs: DocStore
  recentSessions: CustomerSession[]
  startSession: (name: string) => void
  resumeSession: (sessionId: string) => void
  renameCustomer: (name: string) => void
  switchCustomer: () => void
  endSession: () => void
  deleteSession: (sessionId: string) => void
  clearAllSessions: () => void
  setDocSide: (
    id: DocId,
    side: 'front' | 'back',
    dataUrl: string,
    meta?: { passportSpecId?: string; passportOriginalSrc?: string },
  ) => void
  setOtherImages: (images: DocData['images']) => void
  clearDoc: (id: DocId) => void
  clearDocSide: (id: DocId, side: 'front' | 'back') => void
  exportSize: ExportSize
  setExportSize: (size: ExportSize) => void
  t: Translations
  autoEnhanceDefault: boolean
  setAutoEnhanceDefault: (enabled: boolean) => void
  canInstallPwa: boolean
  installPwa: () => Promise<boolean>
}

const emptyDocs = (): DocStore => ({
  aadhaar: {},
  voter: {},
  pan: {},
  ration: {},
  others: {},
  'image-tools': {},
})

function normalizeDocs(docs?: Partial<DocStore>): DocStore {
  return {
    ...emptyDocs(),
    ...docs,
  }
}

function makeSessionId(): string {
  return createSafeId('sess')
}

const SessionContext = createContext<SessionContextValue | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [sessions, setSessions] = useState<CustomerSession[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [exportSize, setExportSizeState] = useState<ExportSize>('original')
  const [autoEnhanceDefault, setAutoEnhanceDefaultState] = useState<boolean>(true)
  const [hydrated, setHydrated] = useState(false)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const quotaWarnedRef = useRef(false)

  // Capture PWA install prompt if the browser offers it.
  useEffect(() => {
    const handleBeforeInstall = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as BeforeInstallPromptEvent)
    }
    const handleInstalled = () => {
      setInstallPrompt(null)
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstall)
    window.addEventListener('appinstalled', handleInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall)
      window.removeEventListener('appinstalled', handleInstalled)
    }
  }, [])

  // Load saved preferences and sessions (with legacy migration) once on mount.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const savedSize = localStorage.getItem(SETTINGS_KEY) as ExportSize | null
        if (savedSize && VALID_EXPORT_SIZES.has(savedSize) && !cancelled) {
          setExportSizeState(savedSize)
        }

        const savedEnhance = localStorage.getItem(ENHANCE_KEY)
        if (savedEnhance !== null && !cancelled) {
          setAutoEnhanceDefaultState(savedEnhance === 'true')
        }
      } catch {
        // ignore localStorage access failures
      }

      const v2 = await idbGet<PersistedV2>(SESSIONS_KEY)
      if (!cancelled && v2 && Array.isArray(v2.sessions)) {
        const normalized = v2.sessions.map((s) => ({
          ...s,
          docs: normalizeDocs(s.docs),
        }))
        setSessions(normalized)
        const hasActive =
          v2.activeSessionId && normalized.some((s) => s.id === v2.activeSessionId)
        setActiveSessionId(hasActive ? v2.activeSessionId : null)
      } else {
        // Backwards-compatible migration from single-session storage.
        const legacy = await idbGet<PersistedLegacySession>(LEGACY_SESSION_KEY)
        if (!cancelled && legacy && legacy.hasSession && legacy.customerName) {
          const migrated: CustomerSession = {
            id: makeSessionId(),
            customerName: legacy.customerName,
            docs: normalizeDocs(legacy.docs),
            updatedAt: Date.now(),
          }
          setSessions([migrated])
          setActiveSessionId(migrated.id)
        }
      }

      if (!cancelled) setHydrated(true)
    })()

    return () => {
      cancelled = true
    }
  }, [])

  // Debounce persistence to IndexedDB, flush immediately on pagehide/tab hide,
  // and warn if device storage is full.
  const latestPayloadRef = useRef<PersistedV2>({ activeSessionId: null, sessions: [] })
  const dirtyRef = useRef(false)

  useEffect(() => {
    if (!hydrated) return
    const payload: PersistedV2 = { activeSessionId, sessions }
    latestPayloadRef.current = payload
    dirtyRef.current = true

    const persistNow = () => {
      if (!dirtyRef.current) return
      dirtyRef.current = false
      void idbSet<PersistedV2>(SESSIONS_KEY, latestPayloadRef.current).then((res) => {
        if (res.quotaExceeded && !quotaWarnedRef.current) {
          quotaWarnedRef.current = true
          toast.error(
            'Device storage is full. Please delete older customer sessions in Settings so new scans can be saved.',
            { duration: 6000 },
          )
        } else if (res.ok) {
          quotaWarnedRef.current = false
        }
      })
    }

    const timer = setTimeout(persistNow, 250)
    const onHide = () => {
      if (document.visibilityState === 'hidden') persistNow()
    }
    window.addEventListener('pagehide', persistNow)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', persistNow)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [hydrated, activeSessionId, sessions])

  const activeSession = useMemo(
    () => (activeSessionId ? sessions.find((s) => s.id === activeSessionId) ?? null : null),
    [sessions, activeSessionId],
  )

  const customerName = activeSession?.customerName ?? ''
  const hasSession = activeSession !== null
  const docs = useMemo(() => activeSession?.docs ?? emptyDocs(), [activeSession])

  const updateActiveSession = useCallback(
    (updater: (session: CustomerSession) => CustomerSession) => {
      if (!activeSessionId) return
      setSessions((prev) =>
        prev
          .map((s) => (s.id === activeSessionId ? updater(s) : s))
          .sort((a, b) => b.updatedAt - a.updatedAt),
      )
    },
    [activeSessionId],
  )

  const setExportSize = useCallback((size: ExportSize) => {
    setExportSizeState(size)
    try {
      localStorage.setItem(SETTINGS_KEY, size)
    } catch {
      // ignore
    }
  }, [])

  const setAutoEnhanceDefault = useCallback((enabled: boolean) => {
    setAutoEnhanceDefaultState(enabled)
    try {
      localStorage.setItem(ENHANCE_KEY, String(enabled))
    } catch {
      // ignore
    }
  }, [])

  const startSession = useCallback((name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const next: CustomerSession = {
      id: makeSessionId(),
      customerName: trimmed,
      docs: emptyDocs(),
      updatedAt: Date.now(),
    }
    setSessions((prev) => [next, ...prev].slice(0, MAX_RECENT_SESSIONS))
    setActiveSessionId(next.id)
  }, [])

  const resumeSession = useCallback((sessionId: string) => {
    setSessions((prev) =>
      prev
        .map((s) => (s.id === sessionId ? { ...s, updatedAt: Date.now() } : s))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    )
    setActiveSessionId(sessionId)
  }, [])

  const renameCustomer = useCallback(
    (name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return
      updateActiveSession((s) => ({
        ...s,
        customerName: trimmed,
        updatedAt: Date.now(),
      }))
    },
    [updateActiveSession],
  )

  const switchCustomer = useCallback(() => {
    setActiveSessionId(null)
  }, [])

  const endSession = useCallback(() => {
    if (activeSessionId) {
      setSessions((prev) => prev.filter((s) => s.id !== activeSessionId))
    }
    setActiveSessionId(null)
  }, [activeSessionId])

  const deleteSession = useCallback(
    (sessionId: string) => {
      setSessions((prev) => prev.filter((s) => s.id !== sessionId))
      if (activeSessionId === sessionId) {
        setActiveSessionId(null)
      }
    },
    [activeSessionId],
  )

  const clearAllSessions = useCallback(() => {
    setSessions([])
    setActiveSessionId(null)
  }, [])

  const setDocSide = useCallback(
    (
      id: DocId,
      side: 'front' | 'back',
      dataUrl: string,
      meta?: { passportSpecId?: string; passportOriginalSrc?: string },
    ) => {
      updateActiveSession((s) => ({
        ...s,
        updatedAt: Date.now(),
        docs: {
          ...s.docs,
          [id]: {
            ...s.docs[id],
            [side]: dataUrl,
            ...(meta?.passportSpecId !== undefined ? { passportSpecId: meta.passportSpecId } : {}),
            ...(meta?.passportOriginalSrc !== undefined
              ? { passportOriginalSrc: meta.passportOriginalSrc }
              : {}),
          } as DocData,
        },
      }))
    },
    [updateActiveSession],
  )

  const setOtherImages = useCallback(
    (images: DocData['images']) => {
      updateActiveSession((s) => ({
        ...s,
        updatedAt: Date.now(),
        docs: {
          ...s.docs,
          others: { ...s.docs.others, images: images ?? [] },
        },
      }))
    },
    [updateActiveSession],
  )

  const clearDoc = useCallback(
    (id: DocId) => {
      updateActiveSession((s) => ({
        ...s,
        updatedAt: Date.now(),
        docs: { ...s.docs, [id]: {} },
      }))
    },
    [updateActiveSession],
  )

  const clearDocSide = useCallback(
    (id: DocId, side: 'front' | 'back') => {
      updateActiveSession((s) => {
        const next = { ...s.docs[id] } as DocData
        delete next[side]
        return {
          ...s,
          updatedAt: Date.now(),
          docs: { ...s.docs, [id]: next },
        }
      })
    },
    [updateActiveSession],
  )

  const installPwa = useCallback(async () => {
    if (!installPrompt) return false
    try {
      await installPrompt.prompt()
      const choice = await installPrompt.userChoice
      setInstallPrompt(null)
      return choice.outcome === 'accepted'
    } catch {
      return false
    }
  }, [installPrompt])

  const value = useMemo(
    () => ({
      hydrated,
      activeSessionId,
      customerName,
      hasSession,
      docs,
      recentSessions: sessions,
      startSession,
      resumeSession,
      renameCustomer,
      switchCustomer,
      endSession,
      deleteSession,
      clearAllSessions,
      setDocSide,
      setOtherImages,
      clearDoc,
      clearDocSide,
      exportSize,
      setExportSize,
      t: STRINGS,
      autoEnhanceDefault,
      setAutoEnhanceDefault,
      canInstallPwa: installPrompt !== null,
      installPwa,
    }),
    [
      hydrated,
      activeSessionId,
      customerName,
      hasSession,
      docs,
      sessions,
      startSession,
      resumeSession,
      renameCustomer,
      switchCustomer,
      endSession,
      deleteSession,
      clearAllSessions,
      setDocSide,
      setOtherImages,
      clearDoc,
      clearDocSide,
      exportSize,
      setExportSize,
      autoEnhanceDefault,
      setAutoEnhanceDefault,
      installPrompt,
      installPwa,
    ],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession() {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error('useSession must be used within SessionProvider')
  return ctx
}
