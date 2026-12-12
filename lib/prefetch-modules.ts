import type { ToolId } from '@/components/tools/tool-shared'

const prefetchedKeys = new Set<string>()

/**
 * Schedules a low-priority background task once the browser finishes painting
 * and enters an idle window, so initial page render is never blocked.
 */
export function scheduleIdle(task: () => void, fallbackDelayMs = 900): () => void {
  if (typeof window === 'undefined') return () => {}
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
    cancelIdleCallback?: (id: number) => void
  }

  if (typeof win.requestIdleCallback === 'function') {
    const id = win.requestIdleCallback(task, { timeout: Math.max(1500, fallbackDelayMs) })
    return () => win.cancelIdleCallback?.(id)
  }

  const timer = window.setTimeout(task, fallbackDelayMs)
  return () => window.clearTimeout(timer)
}

function prefetchOnce(key: string, loader: () => Promise<unknown>) {
  if (typeof window === 'undefined' || prefetchedKeys.has(key)) return
  prefetchedKeys.add(key)
  void loader().catch(() => {
    // Allow retry later if offline or transiently interrupted
    prefetchedKeys.delete(key)
  })
}

export function prefetchToolsWorkspace() {
  prefetchOnce('tools-workspace', () => import('@/components/tools/tools-workspace'))
}

export function prefetchTool(toolId: ToolId) {
  switch (toolId) {
    case 'id-print-studio':
      prefetchOnce('tool:id-print-studio', () => import('@/components/tools/id-print-studio-tool'))
      break
    case 'pdf-verify':
      prefetchOnce('tool:pdf-verify', () => import('@/components/tools/pdf-verify-tool'))
      break
    case 'pdf-resizer':
      prefetchOnce('tool:pdf-resizer', () => import('@/components/tools/pdf-resizer-tool'))
      break
    case 'image-resizer':
      prefetchOnce('tool:image-resizer', () => import('@/components/tools/image-resizer-tool'))
      break
    case 'image-to-pdf':
      prefetchOnce('tool:image-to-pdf', () => import('@/components/tools/image-to-pdf-tool'))
      break
    case 'pdf-signer':
      prefetchOnce('tool:pdf-signer', () => import('@/components/tools/pdf-signer-tool'))
      break
  }
}

export function prefetchSignatureEngine() {
  prefetchOnce('engine:pdf-verify', () => import('@/lib/pdf-signature-verify'))
}

export function prefetchPdfLib() {
  prefetchOnce('engine:pdf-lib', () => import('pdf-lib'))
}

export function prefetchPdfJs() {
  prefetchOnce('engine:pdfjs', () => import('@/lib/pdfjs'))
}
