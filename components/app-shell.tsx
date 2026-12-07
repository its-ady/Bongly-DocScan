'use client'

import { useState } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { SessionProvider, useSession } from '@/lib/session-store'
import type { DocId } from '@/lib/types'
import { HomeScreen } from '@/components/home-screen'
import { DashboardScreen } from '@/components/dashboard-screen'
import { SettingsScreen } from '@/components/settings-screen'
import { Scanner } from '@/components/scanner'

type View =
  | { name: 'dashboard' }
  | { name: 'settings' }
  | { name: 'scan'; docId: DocId; initialSide?: 'front' | 'back' }

function ActiveSessionShell() {
  const [view, setView] = useState<View>({ name: 'dashboard' })

  if (view.name === 'settings') {
    return <SettingsScreen onBack={() => setView({ name: 'dashboard' })} />
  }

  if (view.name === 'scan') {
    return (
      <Scanner
        key={`${view.docId}:${view.initialSide ?? 'auto'}`}
        docId={view.docId}
        initialSide={view.initialSide}
        onExit={() => setView({ name: 'dashboard' })}
        onScanDoc={(docId) => setView({ name: 'scan', docId })}
      />
    )
  }

  return (
    <DashboardScreen
      onScan={(docId, initialSide) => setView({ name: 'scan', docId, initialSide })}
      onOpenSettings={() => setView({ name: 'settings' })}
    />
  )
}

function Shell() {
  const { hasSession, hydrated } = useSession()

  // Show a lightweight loading skeleton while restoring a saved session.
  if (!hydrated) {
    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-background px-6">
        <div className="flex w-full max-w-sm flex-col items-center gap-6 animate-pulse">
          <div className="h-28 w-28 rounded-2xl bg-muted" />
          <div className="flex w-full flex-col items-center gap-2">
            <div className="h-6 w-40 rounded-full bg-muted" />
            <div className="h-4 w-60 rounded-full bg-muted" />
          </div>
          <div className="mt-2 h-12 w-full rounded-xl bg-muted" />
          <div className="h-12 w-full rounded-full bg-muted" />
        </div>
      </main>
    )
  }

  if (!hasSession) {
    return <HomeScreen />
  }

  return <ActiveSessionShell />
}

export function App() {
  return (
    <SessionProvider>
      <Shell />
      <Toaster position="top-center" richColors />
    </SessionProvider>
  )
}
