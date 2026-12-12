'use client'

import dynamic from 'next/dynamic'
import { ArrowLeft, User } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  QUICK_TOOLS,
  getToolMeta,
  type ToolId,
} from '@/components/tools/tool-shared'
import { useSession } from '@/lib/session-store'
import { prefetchTool } from '@/lib/prefetch-modules'
import type { DocPresetId } from '@/lib/id-print-layout'
import type { PrintImportPayload } from '@/components/app-shell'
import { cn } from '@/lib/utils'

function ToolSkeleton() {
  return (
    <div className="mx-auto w-full max-w-5xl animate-pulse space-y-4">
      <div className="h-44 w-full rounded-2xl bg-white" />
      <div className="h-28 w-full rounded-2xl bg-white" />
      <div className="h-12 w-full rounded-full bg-white" />
    </div>
  )
}

const ImageResizerTool = dynamic(
  () => import('@/components/tools/image-resizer-tool').then((m) => m.ImageResizerTool),
  { loading: () => <ToolSkeleton /> },
)

const PdfResizerTool = dynamic(
  () => import('@/components/tools/pdf-resizer-tool').then((m) => m.PdfResizerTool),
  { loading: () => <ToolSkeleton /> },
)

const ImageToPdfTool = dynamic(
  () => import('@/components/tools/image-to-pdf-tool').then((m) => m.ImageToPdfTool),
  { loading: () => <ToolSkeleton /> },
)

const PdfSignerTool = dynamic(
  () => import('@/components/tools/pdf-signer-tool').then((m) => m.PdfSignerTool),
  { loading: () => <ToolSkeleton /> },
)

const PdfVerifyTool = dynamic(
  () => import('@/components/tools/pdf-verify-tool').then((m) => m.PdfVerifyTool),
  { loading: () => <ToolSkeleton /> },
)

const IdPrintStudioTool = dynamic(
  () => import('@/components/tools/id-print-studio-tool').then((m) => m.IdPrintStudioTool),
  { loading: () => <ToolSkeleton /> },
)

interface ToolsWorkspaceProps {
  activeTool: ToolId
  initialPdf?: File
  initialPrintImport?: PrintImportPayload
  onChangeTool: (tool: ToolId) => void
  onSignPdf: (file: File) => void
  onOpenInPrintStudio?: (file: File, presetId?: DocPresetId) => void
  onBack: () => void
  customerName?: string
}

export function ToolsWorkspace({
  activeTool,
  initialPdf,
  initialPrintImport,
  onChangeTool,
  onSignPdf,
  onOpenInPrintStudio,
  onBack,
  customerName,
}: ToolsWorkspaceProps) {
  const { t } = useSession()
  const meta = getToolMeta(activeTool)
  const ActiveIcon = meta.icon

  return (
    <main className="flex min-h-[100dvh] flex-col bg-[#f4f5fb]/60 text-[#141413]">
      {/* Sticky Compact Header */}
      <header className="sticky top-0 z-30 border-b border-[#e8eaf6] bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-3.5 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label={t.back}
              className="h-9 w-9 shrink-0 rounded-full"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>

            <div className="flex min-w-0 items-center gap-2.5">
              <div
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                  meta.accent === 'green'
                    ? 'bg-[#029E76]/12 text-[#029E76]'
                    : meta.accent === 'orange'
                      ? 'bg-[#DB7532]/12 text-[#DB7532]'
                      : 'bg-[#091DBD]/12 text-[#091DBD]',
                )}
              >
                <ActiveIcon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-bold leading-tight text-[#141413] sm:text-base">
                  {meta.title}
                </h1>
                <p className="truncate text-[11px] text-[#5a5a6a]">
                  {meta.desc}
                </p>
              </div>
            </div>
          </div>

          {customerName && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#091DBD]/10 px-3 py-1 text-xs font-semibold text-[#091DBD]">
              <User className="h-3.5 w-3.5" />
              <span className="max-w-[110px] truncate">{customerName}</span>
            </span>
          )}
        </div>

        {/* Fast Horizontal Pill Tool Switcher */}
        <div className="border-t border-[#f0f2fb] bg-white">
          <div className="mx-auto flex w-full max-w-6xl items-center gap-1.5 overflow-x-auto px-3.5 py-2 sm:px-6">
            {QUICK_TOOLS.map((tool) => {
              const Icon = tool.icon
              const active = tool.id === activeTool
              const activeAccentClass =
                tool.accent === 'green'
                  ? 'border-[#029E76] bg-[#029E76]/10 text-[#016b50]'
                  : tool.accent === 'orange'
                    ? 'border-[#DB7532] bg-[#DB7532]/10 text-[#DB7532]'
                    : 'border-[#091DBD] bg-[#091DBD]/10 text-[#091DBD]'
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onChangeTool(tool.id)}
                  onMouseEnter={() => prefetchTool(tool.id)}
                  onFocus={() => prefetchTool(tool.id)}
                  className={cn(
                    'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold whitespace-nowrap transition-all',
                    active
                      ? activeAccentClass
                      : 'border-transparent bg-[#f4f5fb] text-[#5a5a6a] hover:border-[#d8dff5] hover:bg-white hover:text-[#141413]',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tool.shortTitle}
                </button>
              )
            })}
          </div>
        </div>
      </header>

      {/* Active Tool Body */}
      <div className="mx-auto w-full max-w-6xl flex-1 px-3.5 py-4 sm:px-6 sm:py-6">
        {activeTool === 'image-resizer' && (
          <ImageResizerTool customerName={customerName} />
        )}
        {activeTool === 'pdf-resizer' && (
          <PdfResizerTool customerName={customerName} />
        )}
        {activeTool === 'image-to-pdf' && (
          <ImageToPdfTool customerName={customerName} onSignPdf={onSignPdf} />
        )}
        {activeTool === 'pdf-signer' && (
          <PdfSignerTool customerName={customerName} initialPdf={initialPdf} />
        )}
        {activeTool === 'pdf-verify' && (
          <PdfVerifyTool
            customerName={customerName}
            onOpenInPrintStudio={onOpenInPrintStudio}
          />
        )}
        {activeTool === 'id-print-studio' && (
          <IdPrintStudioTool
            customerName={customerName}
            initialImport={initialPrintImport}
          />
        )}
      </div>
    </main>
  )
}
