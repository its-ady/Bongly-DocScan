'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  Crop,
  Download,
  ImageDown,
  Info,
  Loader2,
  Plus,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import {
  FileDropZone,
  IMAGE_SIZE_PRESETS,
  TargetSizePicker,
  ToolErrorBanner,
  prefixedToolFilename,
} from '@/components/tools/tool-shared'
import { ToolCropModal } from '@/components/tools/tool-crop-modal'
import { formatBytes } from '@/lib/i18n'
import { enhanceImage, limitImageSize } from '@/lib/image-utils'
import { safeFileName, shareFileBlob, triggerDownload } from '@/lib/pdf-utils'
import { useSession } from '@/lib/session-store'
import { maxKBForExportSize, safeByteCeiling } from '@/lib/types'
import {
  baseName,
  compressImageToTarget,
  isImageFile,
  loadImageFile,
  type LoadedImage,
} from '@/lib/tool-image-engine'
import { cn, createSafeId } from '@/lib/utils'

interface GovtPreset {
  id: string
  label: string
  sub: string
  width: number
  height: number
  targetBytes: number
  fitMode: 'cover' | 'contain'
}

const GOVT_FORM_PRESETS: GovtPreset[] = [
  {
    id: 'pan-photo',
    label: 'PAN Photo',
    sub: '213×213 · 30KB',
    width: 213,
    height: 213,
    targetBytes: 30 * 1024,
    fitMode: 'cover',
  },
  {
    id: 'pan-sign',
    label: 'PAN Sign',
    sub: '400×200 · 30KB',
    width: 400,
    height: 200,
    targetBytes: 30 * 1024,
    fitMode: 'contain',
  },
  {
    id: 'passport',
    label: 'Passport',
    sub: '413×531 · 50KB',
    width: 413,
    height: 531,
    targetBytes: 50 * 1024,
    fitMode: 'cover',
  },
  {
    id: 'exam-sign',
    label: 'Exam Sign',
    sub: '300×120 · 20KB',
    width: 300,
    height: 120,
    targetBytes: 20 * 1024,
    fitMode: 'contain',
  },
]

interface CompressResult {
  blob: Blob
  url: string
  filename: string
  kind: 'compressed' | 'original'
  reachedTarget: boolean
  width?: number
  height?: number
}

interface ImageItem {
  id: string
  file: File
  previewUrl: string
  enhancedPreviewUrl: string | null
  origDims: { w: number; h: number } | null
  result: CompressResult | null
  error: string | null
}

export function ImageResizerTool({ customerName }: { customerName?: string }) {
  const { exportSize } = useSession()
  const [items, setItems] = useState<ImageItem[]>([])
  const [activePresetId, setActivePresetId] = useState<string | null>(null)
  const [targetBytes, setTargetBytes] = useState<number | null>(() => {
    const kb = maxKBForExportSize(exportSize)
    return kb ? kb * 1024 : 100 * 1024
  })
  const [exactW, setExactW] = useState('')
  const [exactH, setExactH] = useState('')
  const [fitMode, setFitMode] = useState<'cover' | 'contain'>('cover')
  const [format, setFormat] = useState<'image/jpeg' | 'image/webp'>('image/jpeg')
  const [autoColor, setAutoColor] = useState(false)
  const [enhancingPreview, setEnhancingPreview] = useState(false)
  const [showOriginalPreview, setShowOriginalPreview] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [compressing, setCompressing] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [cropItemId, setCropItemId] = useState<string | null>(null)
  const handleCloseCrop = useCallback(() => setCropItemId(null), [])

  const addMoreInputRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const itemsRef = useRef<ImageItem[]>([])

  useEffect(() => {
    itemsRef.current = items
  }, [items])

  // Generate live Color Enhance previews whenever Color Enhance is ON
  const pendingEnhanceKey = autoColor
    ? items
        .filter((i) => !i.enhancedPreviewUrl)
        .map((i) => i.id)
        .join(',')
    : ''

  useEffect(() => {
    if (!autoColor || !pendingEnhanceKey) return
    let cancelled = false
    const pendingIds = pendingEnhanceKey.split(',')

    void (async () => {
      await Promise.resolve()
      if (cancelled) return
      setEnhancingPreview(true)
      try {
        for (const id of pendingIds) {
          if (cancelled) break
          const item = itemsRef.current.find((curr) => curr.id === id)
          if (!item || item.enhancedPreviewUrl) continue
          try {
            const safePreview = await limitImageSize(item.previewUrl, 1600)
            const enhancedDataUrl = await enhanceImage(safePreview)
            if (cancelled) break
            setItems((prev) =>
              prev.map((curr) =>
                curr.id === id ? { ...curr, enhancedPreviewUrl: enhancedDataUrl } : curr,
              ),
            )
          } catch {
            // Keep original preview if enhancement fails on an image
          }
        }
      } finally {
        if (!cancelled) setEnhancingPreview(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [autoColor, pendingEnhanceKey])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      for (const item of itemsRef.current) {
        URL.revokeObjectURL(item.previewUrl)
        if (item.result?.url) URL.revokeObjectURL(item.result.url)
      }
    }
  }, [])

  const applyGovtPreset = (preset: GovtPreset) => {
    if (activePresetId === preset.id) {
      setActivePresetId(null)
      setExactW('')
      setExactH('')
      setFitMode('cover')
      return
    }
    setActivePresetId(preset.id)
    setTargetBytes(preset.targetBytes)
    setExactW(String(preset.width))
    setExactH(String(preset.height))
    setFitMode(preset.fitMode)
    setFormat('image/jpeg')
  }

  const handleFiles = useCallback(async (files: FileList) => {
    const incoming = Array.from(files)
    if (incoming.length === 0) return

    const valid = incoming.filter(isImageFile)
    if (valid.length === 0) {
      setError('Please choose valid image files (JPG, PNG, WebP).')
      return
    }

    setError(null)
    const built: ImageItem[] = []
    for (const selected of valid.slice(0, 20)) {
      let dims: { w: number; h: number } | null = null
      try {
        const loaded = await loadImageFile(selected)
        dims = { w: loaded.width, h: loaded.height }
        loaded.release()
      } catch {
        dims = null
      }
      built.push({
        id: createSafeId('resimg'),
        file: selected,
        previewUrl: URL.createObjectURL(selected),
        enhancedPreviewUrl: null,
        origDims: dims,
        result: null,
        error: null,
      })
    }

    setItems((prev) => [...prev, ...built])
    setProgress(0)
  }, [])

  const removeItem = (id: string) => {
    setItems((prev) => {
      const target = prev.find((i) => i.id === id)
      if (target) {
        URL.revokeObjectURL(target.previewUrl)
        if (target.result?.url) URL.revokeObjectURL(target.result.url)
      }
      return prev.filter((i) => i.id !== id)
    })
  }

  const handleReset = () => {
    abortRef.current?.abort()
    for (const item of itemsRef.current) {
      URL.revokeObjectURL(item.previewUrl)
      if (item.result?.url) URL.revokeObjectURL(item.result.url)
    }
    setItems([])
    setError(null)
    setProgress(0)
    setCompressing(false)
  }

  const parseDim = (v: string): number | undefined => {
    const n = Number.parseInt(v, 10)
    return Number.isFinite(n) && n >= 16 ? Math.min(4096, n) : undefined
  }

  const handleCompress = async () => {
    if (items.length === 0 || !targetBytes) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setCompressing(true)
    setError(null)
    setProgress(5)

    const parsedW = parseDim(exactW)
    const parsedH = parseDim(exactH)
    const hasExactPixels = Boolean(parsedW || parsedH)
    const ext = format === 'image/webp' ? 'webp' : 'jpg'
    const snapshot = [...items]

    let successCount = 0

    for (let idx = 0; idx < snapshot.length; idx++) {
      if (controller.signal.aborted) break
      const item = snapshot[idx]
      const basePct = Math.round((idx / snapshot.length) * 100)
      const slice = 100 / snapshot.length

      let loaded: LoadedImage | null = null
      try {
        const outName = prefixedToolFilename(
          snapshot.length === 1 ? customerName : undefined,
          baseName(item.file.name, `Image_${idx + 1}`),
          activePresetId ? activePresetId.replace(/-/g, '_') : 'Image',
          ext,
        )
        const cleanOrigName = `${safeFileName(baseName(item.file.name, `Image_${idx + 1}`), `Image_${idx + 1}`, 22)}.${ext}`

        // Keep untouched only if already >= 2 KB below target, no color enhance, no exact pixel change, same format
        const strictCeiling = safeByteCeiling(targetBytes)
        if (
          item.file.size <= strictCeiling &&
          !autoColor &&
          !hasExactPixels &&
          item.file.type === format
        ) {
          const nextRes: CompressResult = {
            blob: item.file,
            url: URL.createObjectURL(item.file),
            filename: cleanOrigName,
            kind: 'original',
            reachedTarget: true,
            width: item.origDims?.w,
            height: item.origDims?.h,
          }
          setItems((prev) =>
            prev.map((curr) => {
              if (curr.id !== item.id) return curr
              if (curr.result?.url) URL.revokeObjectURL(curr.result.url)
              return { ...curr, result: nextRes, error: null }
            }),
          )
          successCount++
          setProgress(Math.round(basePct + slice))
          continue
        }

        let sourceFile: File = item.file
        if (autoColor) {
          const enhancedDataUrl =
            item.enhancedPreviewUrl ?? (await enhanceImage(item.previewUrl))
          const res = await fetch(enhancedDataUrl)
          const enhancedBlob = await res.blob()
          sourceFile = new File([enhancedBlob], item.file.name, { type: 'image/jpeg' })
        }

        loaded = await loadImageFile(sourceFile)
        const output = await compressImageToTarget(loaded, targetBytes, {
          mimeType: format,
          exactWidth: parsedW,
          exactHeight: parsedH,
          fitMode,
          signal: controller.signal,
          onProgress: (p) => {
            if (!controller.signal.aborted) {
              setProgress(Math.min(99, Math.round(basePct + (p / 100) * slice)))
            }
          },
        })

        if (controller.signal.aborted) break

        const useOrig =
          !autoColor &&
          !hasExactPixels &&
          output.blob.size >= item.file.size &&
          item.file.size <= strictCeiling

        const nextRes: CompressResult = useOrig
          ? {
              blob: item.file,
              url: URL.createObjectURL(item.file),
              filename: cleanOrigName,
              kind: 'original',
              reachedTarget: true,
              width: loaded.width,
              height: loaded.height,
            }
          : {
              blob: output.blob,
              url: URL.createObjectURL(output.blob),
              filename: outName,
              kind: 'compressed',
              reachedTarget: output.reachedTarget,
              width: output.width,
              height: output.height,
            }

        setItems((prev) =>
          prev.map((curr) => {
            if (curr.id !== item.id) return curr
            if (curr.result?.url) URL.revokeObjectURL(curr.result.url)
            return { ...curr, result: nextRes, error: null }
          }),
        )
        successCount++
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') break
        const msg = err instanceof Error ? err.message : 'Could not resize image.'
        setItems((prev) =>
          prev.map((curr) => (curr.id === item.id ? { ...curr, error: msg } : curr)),
        )
      } finally {
        loaded?.release()
      }
    }

    if (!controller.signal.aborted) {
      setProgress(100)
      if (successCount > 0) {
        toast.success(
          successCount === 1 ? 'Image resized!' : `${successCount} images resized!`,
        )
      }
    }
    setCompressing(false)
  }

  const handleDownloadAll = async () => {
    const ready = items.filter((i) => i.result !== null)
    if (ready.length === 0) return
    for (const item of ready) {
      if (item.result) {
        triggerDownload(item.result.blob, item.result.filename)
        await new Promise((r) => setTimeout(r, 180))
      }
    }
    toast.success(`Downloading ${ready.length} file${ready.length > 1 ? 's' : ''}.`)
  }

  const cropTarget = cropItemId ? items.find((i) => i.id === cropItemId) ?? null : null

  if (items.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
        <FileDropZone
          accept="image/*"
          multiple
          icon="image"
          title="Select Image(s)"
          hint="JPG, PNG, WebP · Single or batch resize · 100% on-device"
          onFiles={handleFiles}
        />
        {error && <ToolErrorBanner message={error} />}
      </div>
    )
  }

  const isBatch = items.length > 1
  const single = items[0]
  const readyItems = items.filter((i) => i.result !== null)

  return (
    <div className="mx-auto grid w-full max-w-5xl grid-cols-1 items-start gap-5 lg:grid-cols-12">
      <input
        ref={addMoreInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleFiles(e.target.files)
          e.target.value = ''
        }}
      />

      {/* Controls Column (Second on Mobile so Preview leads, Left 7-col on Desktop) */}
      <div className="order-2 flex flex-col gap-4 lg:order-1 lg:col-span-7">
        {/* Top File Summary Card */}
        {!isBatch ? (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#e0e4f8] bg-white p-3.5 shadow-[0_4px_20px_rgba(9,29,189,0.05)]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={
                autoColor && single.enhancedPreviewUrl
                  ? single.enhancedPreviewUrl
                  : single.previewUrl
              }
              alt={single.file.name}
              className="h-14 w-14 shrink-0 rounded-xl border border-[#e0e4f8] bg-[#f4f5fb] object-cover"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-[#141413]">{single.file.name}</p>
              <p className="mt-0.5 text-xs tabular-nums text-[#5a5a6a]">
                {formatBytes(single.file.size)}
                {single.origDims ? ` · ${single.origDims.w}×${single.origDims.h}px` : ''}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={compressing}
                onClick={() => setCropItemId(single.id)}
                className="border-[#091DBD]/35 text-[#091DBD]"
              >
                <Crop className="h-3.5 w-3.5" />
                Crop
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={compressing}
                onClick={() => addMoreInputRef.current?.click()}
              >
                <Plus className="h-3.5 w-3.5" />
                Add More
              </Button>
              <Button type="button" variant="ghost" size="icon-sm" onClick={handleReset} aria-label="Clear">
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#e0e4f8] bg-white px-4 py-3 shadow-[0_4px_20px_rgba(9,29,189,0.05)]">
            <div>
              <p className="text-sm font-bold text-[#141413]">
                Batch Queue ({items.length} images)
              </p>
              <p className="text-xs text-[#5a5a6a]">
                Same target size & dimensions applied to all
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={compressing}
                onClick={() => addMoreInputRef.current?.click()}
                className="border-[#091DBD]/35 text-[#091DBD]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={handleReset}>
                <RotateCcw className="h-3.5 w-3.5" />
                Clear
              </Button>
            </div>
          </div>
        )}

        {/* Govt Form Quick Presets */}
        <div className="space-y-2.5 rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_20px_rgba(9,29,189,0.05)]">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-[#141413]">Govt Form Presets</p>
            {activePresetId && (
              <button
                type="button"
                onClick={() => {
                  setActivePresetId(null)
                  setExactW('')
                  setExactH('')
                  setFitMode('cover')
                }}
                className="text-[11px] font-semibold text-[#5a5a6a] hover:text-[#DB7532]"
              >
                Clear preset
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {GOVT_FORM_PRESETS.map((preset) => {
              const active = activePresetId === preset.id
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={compressing}
                  onClick={() => applyGovtPreset(preset)}
                  className={cn(
                    'rounded-2xl border px-2.5 py-2 text-left transition-all active:scale-95',
                    active
                      ? 'border-[#091DBD] bg-[#091DBD] text-white shadow-xs'
                      : 'border-transparent bg-[#f4f5fb] text-[#141413] hover:border-[#091DBD]/30 hover:bg-[#eceffb]',
                  )}
                >
                  <span className="block truncate text-xs font-bold">{preset.label}</span>
                  <span
                    className={cn(
                      'block truncate text-[10px] tabular-nums',
                      active ? 'text-white/85' : 'text-[#5a5a6a]',
                    )}
                  >
                    {preset.sub}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Target Size Picker */}
        <TargetSizePicker
          presets={IMAGE_SIZE_PRESETS}
          selectedBytes={targetBytes}
          onSelect={(bytes) => {
            setTargetBytes(bytes)
            setActivePresetId(null)
          }}
          disabled={compressing}
        />

        {/* Live Color Enhance Toggle */}
        <button
          type="button"
          disabled={compressing}
          onClick={() => {
            setAutoColor((prev) => {
              const next = !prev
              if (!next) setShowOriginalPreview(false)
              return next
            })
            // Clear stale resized results so the user sees the live Color Enhance preview immediately
            setItems((prev) =>
              prev.map((curr) => {
                if (curr.result?.url) URL.revokeObjectURL(curr.result.url)
                return curr.result ? { ...curr, result: null } : curr
              }),
            )
          }}
          className={cn(
            'flex items-center justify-between rounded-2xl border px-4 py-3 text-left transition-colors',
            autoColor
              ? 'border-[#029E76]/45 bg-[#029E76]/8'
              : 'border-[#e0e4f8] bg-white hover:bg-[#f4f5fb]/60',
          )}
        >
          <div className="flex items-center gap-2.5">
            <span
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-xl',
                autoColor ? 'bg-[#029E76]/15 text-[#029E76]' : 'bg-[#f4f5fb] text-[#5a5a6a]',
              )}
            >
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-bold text-[#141413]">Color Enhance</p>
              <p className="text-[11px] text-[#5a5a6a]">
                {autoColor ? 'Live enhanced preview active' : 'Boost clarity & document contrast'}
              </p>
            </div>
          </div>
          <span
            className={cn(
              'inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors',
              autoColor ? 'bg-[#029E76]' : 'bg-[#d4daf5]',
            )}
          >
            <span
              className={cn(
                'h-5 w-5 rounded-full bg-white shadow-xs transition-transform',
                autoColor ? 'translate-x-5' : 'translate-x-0',
              )}
            />
          </span>
        </button>

        {/* Collapsible Advanced Options Dropdown (Exact Pixels + Format) */}
        <div className="overflow-hidden rounded-2xl border border-[#e0e4f8] bg-white shadow-[0_4px_20px_rgba(9,29,189,0.04)]">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            aria-expanded={advancedOpen}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-[#f4f5fb]/60"
          >
            <div className="flex min-w-0 items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 shrink-0 text-[#091DBD]" />
              <span className="text-xs font-bold text-[#141413]">Advanced Options</span>
              <span className="truncate rounded-full bg-[#f4f5fb] px-2.5 py-0.5 text-[10px] font-semibold text-[#5a5a6a]">
                {exactW || exactH
                  ? `${exactW || 'Auto'}×${exactH || 'Auto'} px · ${format === 'image/webp' ? 'WebP' : 'JPG'}`
                  : `Exact Pixels · ${format === 'image/webp' ? 'WebP' : 'JPG'}`}
              </span>
            </div>
            <ChevronDown
              className={cn(
                'h-4 w-4 shrink-0 text-[#5a5a6a] transition-transform',
                advancedOpen && 'rotate-180',
              )}
            />
          </button>

          {advancedOpen && (
            <div className="space-y-3.5 border-t border-[#e8eaf6] px-4 py-3.5">
              {/* Optional Exact Pixel Dimensions (W × H) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[#141413]">Exact Pixels (optional)</p>
                  {(exactW || exactH) && (
                    <button
                      type="button"
                      onClick={() => {
                        setExactW('')
                        setExactH('')
                        setActivePresetId(null)
                      }}
                      className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#5a5a6a] hover:text-[#DB7532]"
                    >
                      <X className="h-3 w-3" />
                      Reset
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={16}
                    max={4096}
                    disabled={compressing}
                    value={exactW}
                    onChange={(e) => {
                      setExactW(e.target.value)
                      setActivePresetId(null)
                    }}
                    placeholder="Width (px)"
                    aria-label="Exact width in pixels"
                    className="h-10 rounded-full border border-[#e0e4f8] bg-[#f4f5fb]/70 px-4 text-sm font-medium text-[#141413] outline-none focus:border-[#091DBD] focus:bg-white"
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    min={16}
                    max={4096}
                    disabled={compressing}
                    value={exactH}
                    onChange={(e) => {
                      setExactH(e.target.value)
                      setActivePresetId(null)
                    }}
                    placeholder="Height (px)"
                    aria-label="Exact height in pixels"
                    className="h-10 rounded-full border border-[#e0e4f8] bg-[#f4f5fb]/70 px-4 text-sm font-medium text-[#141413] outline-none focus:border-[#091DBD] focus:bg-white"
                  />
                </div>
              </div>

              {/* Output Format */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-xs font-bold text-[#141413]">Output Format</span>
                <div className="flex rounded-full bg-[#f4f5fb] p-1">
                  {(
                    [
                      { id: 'image/jpeg', label: 'JPG' },
                      { id: 'image/webp', label: 'WebP' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={compressing}
                      onClick={() => setFormat(opt.id)}
                      className={cn(
                        'h-7 rounded-full px-3 text-xs font-bold transition-colors',
                        format === opt.id
                          ? 'bg-[#091DBD] text-white'
                          : 'text-[#5a5a6a] hover:text-[#141413]',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Single Primary CTA */}
        <Button
          type="button"
          size="lg"
          onClick={handleCompress}
          disabled={!targetBytes || compressing}
          className="h-12 w-full rounded-full text-sm font-bold shadow-[0_6px_20px_rgba(9,29,189,0.22)]"
        >
          {compressing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Resizing... ({progress}%)
            </>
          ) : (
            <>
              <ImageDown className="h-4 w-4" />
              {isBatch ? `Resize All (${items.length})` : 'Resize Image'}
            </>
          )}
        </Button>

        {compressing && <Progress value={progress} />}
        {error && <ToolErrorBanner message={error} />}
      </div>

      {/* Preview Column (First on Mobile, Sticky Right 5-col on Desktop) */}
      <div className="order-1 lg:sticky lg:top-28 lg:order-2 lg:col-span-5">
        {!isBatch ? (
          single.result ? (
            <div
              className={cn(
                'flex flex-col gap-4 rounded-2xl border bg-white p-5 shadow-[0_4px_24px_rgba(9,29,189,0.08)]',
                single.result.reachedTarget ? 'border-[#029E76]/45' : 'border-[#DB7532]/45',
              )}
            >
              <div className="flex items-start gap-3">
                <div
                  className={cn(
                    'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white',
                    single.result.reachedTarget ? 'bg-[#029E76]' : 'bg-[#DB7532]',
                  )}
                >
                  {single.result.reachedTarget ? (
                    <Check className="h-5 w-5" />
                  ) : (
                    <Info className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#141413]">
                    {single.result.kind === 'original'
                      ? 'Already under target'
                      : single.result.reachedTarget
                        ? 'Ready to download'
                        : 'Smallest possible size'}
                  </p>
                  <p className="mt-0.5 text-xs tabular-nums text-[#5a5a6a]">
                    {formatBytes(single.file.size)} →{' '}
                    <strong className="text-[#141413]">
                      {formatBytes(single.result.blob.size)}
                    </strong>
                    {single.result.blob.size < single.file.size && (
                      <span className="ml-1.5 font-bold text-[#016b50]">
                        (-
                        {Math.max(
                          0,
                          Math.round(
                            (1 - single.result.blob.size / Math.max(1, single.file.size)) * 100,
                          ),
                        )}
                        %)
                      </span>
                    )}
                  </p>
                  {single.result.width && single.result.height && (
                    <p className="mt-0.5 text-[11px] tabular-nums text-[#5a5a6a]">
                      {single.result.width} × {single.result.height} px ·{' '}
                      {format === 'image/webp' ? 'WebP' : 'JPG'}
                    </p>
                  )}
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-[#e0e4f8] bg-[#f4f5fb] p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={single.result.url}
                  alt="Resized preview"
                  className="max-h-60 w-full rounded-lg bg-white object-contain"
                />
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    if (!single.result) return
                    const status = await shareFileBlob(
                      single.result.blob,
                      single.result.filename,
                      single.result.filename,
                    )
                    if (status === 'downloaded') toast.success('Saved to device')
                  }}
                  className="h-11 flex-1 rounded-full font-semibold"
                >
                  <Share2 className="h-4 w-4" />
                  Share
                </Button>
                <Button
                  type="button"
                  onClick={() =>
                    single.result && triggerDownload(single.result.blob, single.result.filename)
                  }
                  className="h-11 flex-[1.4] rounded-full bg-[#029E76] font-semibold text-white hover:bg-[#029E76]/90"
                >
                  <Download className="h-4 w-4" />
                  Download ({formatBytes(single.result.blob.size)})
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#e0e4f8] bg-white p-4 text-center shadow-[0_4px_20px_rgba(9,29,189,0.05)] sm:p-5">
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#141413]">
                  {autoColor && !showOriginalPreview ? (
                    <>
                      <Sparkles className="h-3.5 w-3.5 text-[#029E76]" />
                      <span className="text-[#016b50]">Enhanced</span>
                    </>
                  ) : (
                    'Preview'
                  )}
                  <span className="font-medium tabular-nums text-[#5a5a6a]">
                    · {formatBytes(single.file.size)}
                  </span>
                </span>

                <div className="flex items-center gap-1.5">
                  {autoColor && single.enhancedPreviewUrl && (
                    <div className="flex rounded-full bg-[#f4f5fb] p-0.5">
                      <button
                        type="button"
                        onClick={() => setShowOriginalPreview(false)}
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors',
                          !showOriginalPreview
                            ? 'bg-[#029E76] text-white'
                            : 'text-[#5a5a6a] hover:text-[#141413]',
                        )}
                      >
                        Enhanced
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowOriginalPreview(true)}
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors',
                          showOriginalPreview
                            ? 'bg-[#091DBD] text-white'
                            : 'text-[#5a5a6a] hover:text-[#141413]',
                        )}
                      >
                        Original
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={compressing}
                    onClick={() => setCropItemId(single.id)}
                    className="inline-flex h-7 items-center gap-1 rounded-full border border-[#091DBD]/35 bg-white px-2.5 text-[11px] font-semibold text-[#091DBD] transition-colors hover:bg-[#091DBD] hover:text-white disabled:opacity-50"
                  >
                    <Crop className="h-3 w-3" />
                    Crop
                  </button>
                </div>
              </div>

              <div className="relative w-full overflow-hidden rounded-xl border border-[#e0e4f8] bg-[#f4f5fb] p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={
                    autoColor && !showOriginalPreview && single.enhancedPreviewUrl
                      ? single.enhancedPreviewUrl
                      : single.previewUrl
                  }
                  alt={autoColor && !showOriginalPreview ? 'Enhanced preview' : 'Original preview'}
                  className="max-h-56 w-full rounded-lg bg-white object-contain sm:max-h-64"
                />
                {autoColor && enhancingPreview && !single.enhancedPreviewUrl && (
                  <div className="absolute inset-0 flex items-center justify-center bg-white/70 backdrop-blur-[1px]">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#091DBD] px-3 py-1.5 text-xs font-semibold text-white shadow-sm">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Enhancing preview...
                    </span>
                  </div>
                )}
              </div>
              <p className="text-xs text-[#5a5a6a]">
                Pick a preset or target size and tap Resize Image.
              </p>
            </div>
          )
        ) : (
          /* Batch Multi-Image Results & Queue Card */
          <div className="flex flex-col gap-3 rounded-2xl border border-[#e0e4f8] bg-white p-4 shadow-[0_4px_24px_rgba(9,29,189,0.06)]">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-[#141413]">
                Images ({readyItems.length}/{items.length} ready)
              </p>
              {readyItems.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  onClick={handleDownloadAll}
                  className="h-8 rounded-full bg-[#029E76] px-3.5 text-xs font-bold text-white hover:bg-[#029E76]/90"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download All
                </Button>
              )}
            </div>

            <div className="flex max-h-[480px] flex-col gap-2.5 overflow-y-auto pr-0.5">
              {items.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    'flex items-center gap-2.5 rounded-xl border p-2.5',
                    item.result
                      ? 'border-[#029E76]/35 bg-[#029E76]/5'
                      : item.error
                        ? 'border-[#DB7532]/40 bg-[#DB7532]/5'
                        : 'border-[#e0e4f8] bg-[#f4f5fb]/60',
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={
                      item.result?.url ??
                      (autoColor && item.enhancedPreviewUrl
                        ? item.enhancedPreviewUrl
                        : item.previewUrl)
                    }
                    alt={item.file.name}
                    className="h-12 w-12 shrink-0 rounded-lg border border-[#e0e4f8] bg-white object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-bold text-[#141413]">{item.file.name}</p>
                    {item.result ? (
                      <p className="mt-0.5 text-[11px] tabular-nums text-[#016b50]">
                        {formatBytes(item.file.size)} →{' '}
                        <strong>{formatBytes(item.result.blob.size)}</strong>
                        {item.result.width && item.result.height
                          ? ` · ${item.result.width}×${item.result.height}`
                          : ''}
                      </p>
                    ) : item.error ? (
                      <p className="mt-0.5 truncate text-[11px] text-[#DB7532]">{item.error}</p>
                    ) : (
                      <p className="mt-0.5 text-[11px] tabular-nums text-[#5a5a6a]">
                        {formatBytes(item.file.size)}
                        {item.origDims ? ` · ${item.origDims.w}×${item.origDims.h}px` : ''}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={compressing}
                      onClick={() => setCropItemId(item.id)}
                      aria-label={`Crop ${item.file.name}`}
                      title="Crop"
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-[#e0e4f8] bg-white text-[#091DBD] transition-colors hover:bg-[#091DBD] hover:text-white"
                    >
                      <Crop className="h-3.5 w-3.5" />
                    </button>
                    {item.result && (
                      <button
                        type="button"
                        onClick={() =>
                          item.result && triggerDownload(item.result.blob, item.result.filename)
                        }
                        aria-label={`Download ${item.file.name}`}
                        title="Download"
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-[#029E76] text-white transition-colors hover:bg-[#029E76]/90"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={compressing}
                      onClick={() => removeItem(item.id)}
                      aria-label={`Remove ${item.file.name}`}
                      title="Remove"
                      className="flex h-8 w-8 items-center justify-center rounded-full text-red-600 transition-colors hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Pro Crop Modal for any selected image */}
      {cropTarget && (
        <ToolCropModal
          src={cropTarget.previewUrl}
          filename={cropTarget.file.name}
          defaultMode="free-rect"
          onCancel={handleCloseCrop}
          onConfirm={({ file: croppedFile, width, height }) => {
            const targetId = cropTarget.id
            const nextUrl = URL.createObjectURL(croppedFile)
            setItems((prev) =>
              prev.map((item) => {
                if (item.id !== targetId) return item
                URL.revokeObjectURL(item.previewUrl)
                if (item.result?.url) URL.revokeObjectURL(item.result.url)
                return {
                  ...item,
                  file: croppedFile,
                  previewUrl: nextUrl,
                  enhancedPreviewUrl: null,
                  origDims: { w: width, h: height },
                  result: null,
                  error: null,
                }
              }),
            )
            setCropItemId(null)
            toast.success('Image cropped!')
          }}
        />
      )}
    </div>
  )
}
