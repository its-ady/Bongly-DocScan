import type { PDFDocumentProxy } from 'pdfjs-dist'

type PdfJsModule = typeof import('pdfjs-dist')

let pdfJsPromise: Promise<PdfJsModule> | null = null

export async function getPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      // Legacy build ensures smooth support across older Android WebViews & browsers.
      const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsModule
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'
      return pdfjs
    })()
  }
  return pdfJsPromise
}

const destroyMap = new WeakMap<PDFDocumentProxy, () => Promise<void>>()

export async function openPdf(data: ArrayBuffer, password?: string): Promise<PDFDocumentProxy> {
  const pdfjs = await getPdfJs()
  // Clone bytes so pdf.js transferring the buffer to its worker never detaches the caller's copy.
  const copy = new Uint8Array(data.slice(0))
  const loadingTask = pdfjs.getDocument({
    data: copy,
    password,
    useWorkerFetch: false,
  })
  const doc = await loadingTask.promise
  destroyMap.set(doc, () => loadingTask.destroy())
  return doc
}

export async function closePdf(doc: PDFDocumentProxy | null | undefined): Promise<void> {
  if (!doc) return
  try {
    const destroyTask = destroyMap.get(doc)
    if (destroyTask) {
      destroyMap.delete(doc)
      await destroyTask()
    } else {
      await doc.cleanup()
    }
  } catch {
    // Ignore cleanup failures
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string; message?: string }
  return e.name === 'AbortError' || e.message === 'Aborted'
}

export function isPasswordPdfError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string; code?: number; message?: string }
  return (
    e.name === 'PasswordException' ||
    /password|encrypted/i.test(e.message ?? '')
  )
}

export function friendlyPdfError(err: unknown): string {
  if (isPasswordPdfError(err)) {
    return 'This PDF is password-protected. Enter the password to open.'
  }

  const msg = err instanceof Error ? err.message : String(err ?? '')
  if (/invalid pdf|missing pdf|corrupt/i.test(msg)) {
    return 'This PDF appears damaged or unsupported. Try another file.'
  }
  if (/memory|allocation|oom/i.test(msg)) {
    return 'File is too large for device memory. Try a smaller PDF.'
  }
  return msg || 'Could not process this PDF. Please try again.'
}
