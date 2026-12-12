'use client'

import dynamic from 'next/dynamic'
import { useCallback, useState } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { SessionProvider, useSession } from '@/lib/session-store'
import { useBackButton } from '@/lib/use-back-button'
import type { DocId } from '@/lib/types'
import { HomeScreen } from '@/components/home-screen'
import { OfflineIndicator } from '@/components/offline-indicator'
import type { ToolId } from '@/components/tools/tool-shared'
import type { DocPresetId } from '@/lib/id-print-layout'

export interface PrintImportPayload {
  file: File
  presetId?: DocPresetId
  token: number
}

function ScreenSkeleton() {
  return (
    <main className="flex min-h-[100dvh] flex-col bg-[#f4f5fb]/60 px-4 py-6">
      <div className="mx-auto w-full max-w-5xl animate-pulse space-y-5">
        <div className="h-12 w-full rounded-2xl bg-white" />
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3">
          <div className="h-36 rounded-2xl bg-white" />
          <div className="h-36 rounded-2xl bg-white" />
          <div className="h-36 rounded-2xl bg-white" />
          <div className="h-36 rounded-2xl bg-white" />
        </div>
      </div>
    </main>
  )
}

function ScannerSkeleton() {
  return (
    <main className="fixed inset-0 z-50 flex flex-col bg-[#0e1018] p-5">
      <div className="mx-auto flex w-full max-w-md flex-1 animate-pulse flex-col justify-between">
        <div className="h-10 w-full rounded-full bg-white/10" />
        <div className="h-64 w-full rounded-2xl bg-white/10" />
        <div className="h-12 w-full rounded-full bg-white/10" />
      </div>
    </main>
  )
}

const DashboardScreen = dynamic(
  () => import('@/components/dashboard-screen').then((m) => m.DashboardScreen),
  { loading: () => <ScreenSkeleton /> },
)

const SettingsScreen = dynamic(
  () => import('@/components/settings-screen').then((m) => m.SettingsScreen),
  { loading: () => <ScreenSkeleton /> },
)

const Scanner = dynamic(
  () => import('@/components/scanner').then((m) => m.Scanner),
  { loading: () => <ScannerSkeleton /> },
)

const ToolsWorkspace = dynamic(
  () => import('@/components/tools/tools-workspace').then((m) => m.ToolsWorkspace),
  { loading: () => <ScreenSkeleton /> },
)

type View =
  | { name: 'dashboard' }
  | { name: 'settings' }
  | {
      name: 'scan'
      docId: DocId
      initialSide?: 'front' | 'back'
      initialRecrop?: { src: string; specId?: string; returnToSheet?: boolean }
    }
  | { name: 'tool'; toolId: ToolId; initialPdf?: File; initialPrintImport?: PrintImportPayload }

function ActiveSessionShell() {
  const { customerName, switchCustomer } = useSession()
  const [view, setView] = useState<View>({ name: 'dashboard' })

  const backToDashboard = useCallback(() => setView({ name: 'dashboard' }), [])
  const openSignWithPdf = useCallback((pdfFile: File) => {
    setView({ name: 'tool', toolId: 'pdf-signer', initialPdf: pdfFile })
  }, [])
  const openPrintStudioWithPdf = useCallback((file: File, presetId?: DocPresetId) => {
    setView({
      name: 'tool',
      toolId: 'id-print-studio',
      initialPrintImport: { file, presetId, token: Date.now() },
    })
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
        initialPrintImport={view.initialPrintImport}
        customerName={customerName}
        onChangeTool={(toolId) => setView({ name: 'tool', toolId })}
        onSignPdf={openSignWithPdf}
        onOpenInPrintStudio={openPrintStudioWithPdf}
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

type HomeView =
  | { name: 'home' }
  | { name: 'settings' }
  | { name: 'tool'; toolId: ToolId; initialPdf?: File; initialPrintImport?: PrintImportPayload }
  | { name: 'scan'; docId: 'image-tools' | 'others' }

function Shell() {
  const { hasSession, hydrated } = useSession()
  const [homeView, setHomeView] = useState<HomeView>({ name: 'home' })

  const closeHomeSubView = useCallback(() => setHomeView({ name: 'home' }), [])
  useBackButton(!hasSession && homeView.name !== 'home', closeHomeSubView)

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
          <div className="mt-2 h-12 w-full rounded-full bg-muted" />
          <div className="h-12 w-full rounded-full bg-muted" />
        </div>
      </main>
    )
  }

  if (!hasSession) {
    if (homeView.name === 'settings') {
      return <SettingsScreen onBack={closeHomeSubView} />
    }
    if (homeView.name === 'scan') {
      return (
        <Scanner
          key={`standalone:${homeView.docId}`}
          docId={homeView.docId}
          standalone
          onExit={closeHomeSubView}
          onScanDoc={(docId) => {
            if (docId === 'image-tools' || docId === 'others') {
              setHomeView({ name: 'scan', docId })
            } else {
              closeHomeSubView()
            }
          }}
          onSignPdf={(pdfFile) =>
            setHomeView({ name: 'tool', toolId: 'pdf-signer', initialPdf: pdfFile })
          }
        />
      )
    }
    if (homeView.name === 'tool') {
      return (
        <ToolsWorkspace
          activeTool={homeView.toolId}
          initialPdf={homeView.initialPdf}
          initialPrintImport={homeView.initialPrintImport}
          onChangeTool={(toolId) => setHomeView({ name: 'tool', toolId })}
          onSignPdf={(pdfFile) =>
            setHomeView({ name: 'tool', toolId: 'pdf-signer', initialPdf: pdfFile })
          }
          onOpenInPrintStudio={(file, presetId) =>
            setHomeView({
              name: 'tool',
              toolId: 'id-print-studio',
              initialPrintImport: { file, presetId, token: Date.now() },
            })
          }
          onBack={closeHomeSubView}
        />
      )
    }
    return (
      <HomeScreen
        onOpenTool={(toolId) => setHomeView({ name: 'tool', toolId })}
        onOpenSettings={() => setHomeView({ name: 'settings' })}
        onQuickScan={(docId) => setHomeView({ name: 'scan', docId })}
      />
    )
  }

  return <ActiveSessionShell />
}

export function App() {
  return (
    <SessionProvider>
      <OfflineIndicator />
      <Shell />
      <Toaster position="top-center" richColors />
    </SessionProvider>
  )
}
