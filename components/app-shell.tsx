'use client'

import { useCallback, useState } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { SessionProvider, useSession } from '@/lib/session-store'
import { useBackButton } from '@/lib/use-back-button'
import type { DocId } from '@/lib/types'
import { HomeScreen } from '@/components/home-screen'
import { DashboardScreen } from '@/components/dashboard-screen'
import { SettingsScreen } from '@/components/settings-screen'
import { Scanner } from '@/components/scanner'
import { OfflineIndicator } from '@/components/offline-indicator'
import { ToolsWorkspace } from '@/components/tools/tools-workspace'
import type { ToolId } from '@/components/tools/tool-shared'

type View =
  | { name: 'dashboard' }
  | { name: 'settings' }
  | {
      name: 'scan'
      docId: DocId
      initialSide?: 'front' | 'back'
      initialRecrop?: { src: string; specId?: string; returnToSheet?: boolean }
    }
  | { name: 'tool'; toolId: ToolId; initialPdf?: File }

function ActiveSessionShell() {
  const { customerName, switchCustomer } = useSession()
  const [view, setView] = useState<View>({ name: 'dashboard' })

  const backToDashboard = useCallback(() => setView({ name: 'dashboard' }), [])
  const openSignWithPdf = useCallback((pdfFile: File) => {
    setView({ name: 'tool', toolId: 'pdf-signer', initialPdf: pdfFile })
  }, [])

  // Hardware/browser Back from Dashboard returns safely to Home (keeping session saved)
  useBackButton(true, switchCustomer)
  // Hardware/browser Back from Settings, Scanner, or Tool returns to Dashboard
  useBackButton(view.name !== 'dashboard', backToDashboard)

  if (view.name === 'settings') {
    return <SettingsScreen onBack={backToDashboard} />
  }

  if (view.name === 'scan') {
    return (
      <Scanner
        key={`${view.docId}:${view.initialSide ?? 'auto'}:${view.initialRecrop ? 'recrop' : 'live'}`}
        docId={view.docId}
        initialSide={view.initialSide}
        initialRecrop={view.initialRecrop}
        onExit={backToDashboard}
        onScanDoc={(docId) => setView({ name: 'scan', docId })}
        onSignPdf={openSignWithPdf}
      />
    )
  }

  if (view.name === 'tool') {
    return (
      <ToolsWorkspace
        activeTool={view.toolId}
        initialPdf={view.initialPdf}
        customerName={customerName}
        onChangeTool={(toolId) => setView({ name: 'tool', toolId })}
        onSignPdf={openSignWithPdf}
        onBack={backToDashboard}
      />
    )
  }

  return (
    <DashboardScreen
      onScan={(docId, initialSide) => setView({ name: 'scan', docId, initialSide })}
      onRecropPassport={(src, specId) =>
        setView({
          name: 'scan',
          docId: 'image-tools',
          initialRecrop: { src, specId, returnToSheet: true },
        })
      }
      onOpenSettings={() => setView({ name: 'settings' })}
      onOpenTool={(toolId) => setView({ name: 'tool', toolId })}
      onSignPdf={openSignWithPdf}
    />
  )
}

function Shell() {
  const { hasSession, hydrated } = useSession()
  const [homeTool, setHomeTool] = useState<{ toolId: ToolId; initialPdf?: File } | null>(null)

  const closeHomeTool = useCallback(() => setHomeTool(null), [])
  useBackButton(!hasSession && homeTool !== null, closeHomeTool)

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
    if (homeTool) {
      return (
        <ToolsWorkspace
          activeTool={homeTool.toolId}
          initialPdf={homeTool.initialPdf}
          onChangeTool={(toolId) => setHomeTool({ toolId })}
          onSignPdf={(pdfFile) => setHomeTool({ toolId: 'pdf-signer', initialPdf: pdfFile })}
          onBack={closeHomeTool}
        />
      )
    }
    return <HomeScreen onOpenTool={(toolId) => setHomeTool({ toolId })} />
  }

  return <ActiveSessionShell />
}

export function App() {
  return (
    <SessionProvider>
      <Shell />
      <OfflineIndicator />
      <Toaster position="top-center" richColors />
    </SessionProvider>
  )
}
