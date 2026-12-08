'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Crop,
  Loader2,
  Maximize2,
  RotateCw,
  Scan,
  X,
} from 'lucide-react'
import { CropEditor } from '@/components/crop-editor'
import { Button } from '@/components/ui/button'
import { useBackButton } from '@/lib/use-back-button'
import {
  cropImage,
  dataUrlToBlob,
  detectDocumentQuad,
  getImageDimensions,
  rectToQuad,
  rotateImage90,
  warpPerspective,
  type Quad,
} from '@/lib/image-utils'
import { safeFileName } from '@/lib/pdf-utils'
import { baseName } from '@/lib/tool-image-engine'
import { cn } from '@/lib/utils'

type CropMode = 'free-rect' | 'perspective' | 'passport' | 'compact-passport' | 'square'

const MODE_OPTIONS: {
  id: CropMode
  label: string
  ratio?: number
}[] = [
  { id: 'free-rect', label: 'Free' },
  { id: 'perspective', label: '4-Corner' },
  { id: 'passport', label: '35×45', ratio: 35 / 45 },
  { id: 'compact-passport', label: '31×39', ratio: 31 / 39 },
  { id: 'square', label: '1:1', ratio: 1 },
]

function buildCenteredRatioQuad(w: number, h: number, ratio: number): Quad {
  const pad = 0.06
  const availW = w * (1 - pad * 2)
  const availH = h * (1 - pad * 2)
  let boxW = availW
  let boxH = boxW / ratio
  if (boxH > availH) {
    boxH = availH
    boxW = boxH * ratio
  }
  return rectToQuad({
    x: (w - boxW) / 2,
    y: (h - boxH) / 2,
    width: boxW,
    height: boxH,
  })
}

function fullQuad(w: number, h: number): Quad {
  return rectToQuad({ x: 0, y: 0, width: w, height: h })
}

function rotateQuadCW(q: Quad, oldH: number): Quad {
  const rotPt = (p: { x: number; y: number }) => ({
    x: oldH - p.y,
    y: p.x,
  })
  return {
    tl: rotPt(q.bl),
    tr: rotPt(q.tl),
    br: rotPt(q.tr),
    bl: rotPt(q.br),
  }
}

function isAxisAlignedRect(q: Quad): boolean {
  const eps = 1.5
  return (
    Math.abs(q.tl.y - q.tr.y) < eps &&
    Math.abs(q.bl.y - q.br.y) < eps &&
    Math.abs(q.tl.x - q.bl.x) < eps &&
    Math.abs(q.tr.x - q.br.x) < eps
  )
}

interface ToolCropModalProps {
  /** Object URL or data URL of the image to crop */
  src: string
  /** Original filename for generating the cropped File */
  filename: string
  /** Default mode ('free-rect' for general images, 'perspective' for document pages) */
  defaultMode?: CropMode
  onCancel: () => void
  onConfirm: (result: { file: File; width: number; height: number }) => void
}

export function ToolCropModal({
  src,
  filename,
  defaultMode = 'free-rect',
  onCancel,
  onConfirm,
}: ToolCropModalProps) {
  const [workingSrc, setWorkingSrc] = useState(src)
  const [dims, setDims] = useState<{ width: number; height: number } | null>(null)
  const [mode, setMode] = useState<CropMode>(defaultMode)
  const [initialQuad, setInitialQuad] = useState<Quad | null>(null)
  const quadRef = useRef<Quad | null>(null)
  const [rotating, setRotating] = useState(false)
  const [applying, setApplying] = useState(false)

  useBackButton(true, () => {
    if (!applying) onCancel()
  })

  // Load initial image dimensions & sensible crop box
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const d = await getImageDimensions(src)
        if (cancelled) return
        setDims(d)
        const inset = Math.round(Math.min(d.width, d.height) * 0.04)
        const q =
          defaultMode === 'perspective'
            ? await detectDocumentQuad(src)
            : rectToQuad({
                x: inset,
                y: inset,
                width: Math.max(32, d.width - inset * 2),
                height: Math.max(32, d.height - inset * 2),
              })
        if (cancelled) return
        quadRef.current = q
        setInitialQuad(q)
      } catch {
        if (!cancelled) onCancel()
      }
    })()
    return () => {
      cancelled = true
    }
  }, [src, defaultMode, onCancel])

  const handleModeChange = (nextMode: CropMode) => {
    setMode(nextMode)
    if (!dims) return
    const meta = MODE_OPTIONS.find((m) => m.id === nextMode)
    if (meta?.ratio) {
      const q = buildCenteredRatioQuad(dims.width, dims.height, meta.ratio)
      quadRef.current = q
      setInitialQuad(q)
    } else if (nextMode === 'free-rect' && quadRef.current && !isAxisAlignedRect(quadRef.current)) {
      const q = quadRef.current
      const minX = Math.min(q.tl.x, q.tr.x, q.br.x, q.bl.x)
      const maxX = Math.max(q.tl.x, q.tr.x, q.br.x, q.bl.x)
      const minY = Math.min(q.tl.y, q.tr.y, q.br.y, q.bl.y)
      const maxY = Math.max(q.tl.y, q.tr.y, q.br.y, q.bl.y)
      const rectQ = rectToQuad({
        x: minX,
        y: minY,
        width: Math.max(32, maxX - minX),
        height: Math.max(32, maxY - minY),
      })
      quadRef.current = rectQ
      setInitialQuad(rectQ)
    }
  }

  const handleRotate = async () => {
    if (!dims || rotating || applying) return
    setRotating(true)
    try {
      const rotated = await rotateImage90(workingSrc)
      const nextDims = { width: dims.height, height: dims.width }
      const rotatedQuad = quadRef.current
        ? rotateQuadCW(quadRef.current, dims.height)
        : fullQuad(nextDims.width, nextDims.height)
      setDims(nextDims)
      setWorkingSrc(rotated)
      quadRef.current = rotatedQuad
      setInitialQuad(rotatedQuad)
    } finally {
      setRotating(false)
    }
  }

  const handleAutoDetect = async () => {
    if (rotating || applying) return
    const detected = await detectDocumentQuad(workingSrc)
    quadRef.current = detected
    setInitialQuad(detected)
  }

  const handleFullImage = () => {
    if (!dims || rotating || applying) return
    const full = fullQuad(dims.width, dims.height)
    quadRef.current = full
    setInitialQuad(full)
  }

  const handleApply = async () => {
    const q = quadRef.current
    if (!q || !dims || applying) return
    setApplying(true)
    try {
      let dataUrl: string
      if (mode === 'perspective' && !isAxisAlignedRect(q)) {
        dataUrl = await warpPerspective(workingSrc, q, 2200)
      } else {
        const minX = Math.max(0, Math.min(q.tl.x, q.tr.x, q.br.x, q.bl.x))
        const maxX = Math.min(dims.width, Math.max(q.tl.x, q.tr.x, q.br.x, q.bl.x))
        const minY = Math.max(0, Math.min(q.tl.y, q.tr.y, q.br.y, q.bl.y))
        const maxY = Math.min(dims.height, Math.max(q.tl.y, q.tr.y, q.br.y, q.bl.y))
        dataUrl = await cropImage(
          workingSrc,
          {
            x: minX,
            y: minY,
            width: Math.max(16, maxX - minX),
            height: Math.max(16, maxY - minY),
          },
          { mimeType: 'image/jpeg', quality: 0.96 },
        )
      }
      const outDims = await getImageDimensions(dataUrl)
      const blob = dataUrlToBlob(dataUrl)
      const croppedFile = new File(
        [blob],
        `${safeFileName(baseName(filename, 'Image'), 'Image', 22)}_crop.jpg`,
        { type: 'image/jpeg' },
      )
      onConfirm({ file: croppedFile, width: outDims.width, height: outDims.height })
    } finally {
      setApplying(false)
    }
  }

  const activeModeMeta = MODE_OPTIONS.find((m) => m.id === mode)

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0e1018] text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Crop image"
    >
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#141622] px-3 py-2.5 sm:px-5">
        <button
          type="button"
          onClick={onCancel}
          disabled={applying}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-white/20"
        >
          <X className="h-4 w-4" />
          Cancel
        </button>

        <div className="flex items-center gap-1.5 text-sm font-bold">
          <Crop className="h-4 w-4 text-[#029E76]" />
          <span>Crop Image</span>
        </div>

        <Button
          type="button"
          size="sm"
          disabled={!initialQuad || applying || rotating}
          onClick={handleApply}
          className="h-9 rounded-full bg-[#029E76] px-4 text-xs font-bold text-white hover:bg-[#029E76]/90"
        >
          {applying ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
          Apply
        </Button>
      </header>

      {/* Main Crop Stage */}
      <div className="relative min-h-0 flex-1">
        {initialQuad ? (
          <CropEditor
            src={workingSrc}
            initialQuad={initialQuad}
            onChange={(q) => {
              quadRef.current = q
            }}
            rectangular={mode !== 'perspective'}
            lockedAspectRatio={activeModeMeta?.ratio}
            presetLabel={
              mode === 'passport'
                ? '35×45 mm'
                : mode === 'compact-passport'
                  ? '31×39 mm'
                  : mode === 'square'
                    ? '1:1'
                    : undefined
            }
          />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-7 w-7 animate-spin text-white/70" />
          </div>
        )}
      </div>

      {/* Bottom Controls Bar */}
      <footer className="shrink-0 border-t border-white/10 bg-[#141622] px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 sm:px-5">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-2.5">
          {/* Mode pills */}
          <div className="flex items-center justify-center gap-1.5 overflow-x-auto">
            {MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={rotating || applying}
                onClick={() => handleModeChange(opt.id)}
                className={cn(
                  'h-8 shrink-0 rounded-full px-3.5 text-xs font-semibold transition-colors',
                  mode === opt.id
                    ? 'bg-[#091DBD] text-white'
                    : 'bg-white/10 text-white/80 hover:bg-white/20 hover:text-white',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Utility pills: Rotate, Auto, Full */}
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              disabled={rotating || applying}
              onClick={handleRotate}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-4 text-xs font-semibold text-white transition-colors hover:bg-white/20 disabled:opacity-50"
            >
              <RotateCw className={cn('h-3.5 w-3.5', rotating && 'animate-spin')} />
              Rotate
            </button>
            <button
              type="button"
              disabled={rotating || applying}
              onClick={handleAutoDetect}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-4 text-xs font-semibold text-white transition-colors hover:bg-white/20 disabled:opacity-50"
            >
              <Scan className="h-3.5 w-3.5" />
              Auto
            </button>
            <button
              type="button"
              disabled={rotating || applying}
              onClick={handleFullImage}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-4 text-xs font-semibold text-white transition-colors hover:bg-white/20 disabled:opacity-50"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Full
            </button>
          </div>
        </div>
      </footer>
    </div>
  )
}
