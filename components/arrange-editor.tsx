'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  Crop,
  Trash2,
  WandSparkles,
  X,
  Plus,
  RotateCw,
  Printer,
  Loader2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ToolCropModal } from '@/components/tools/tool-crop-modal'
import { clampNumber, readFileAsDataUrl } from '@/lib/file-utils'
import { rotateImage90 } from '@/lib/image-utils'
import { buildOthersPdf, pdfFileName, printPdfBlob } from '@/lib/pdf-utils'
import { useSession } from '@/lib/session-store'

export interface PlacedImage {
  id: string
  src: string
  x: number
  y: number
  w: number
  h: number
}

const PAGE_W = 595
const PAGE_H = 842

export function ArrangeEditor({
  images,
  onChange,
  onAddPhoto,
  onConvert,
  onCommit,
}: {
  images: PlacedImage[]
  onChange: (images: PlacedImage[]) => void
  onAddPhoto: () => void
  onConvert: () => void
  onCommit: (images: PlacedImage[]) => void
}) {
  const pageRef = useRef<HTMLDivElement>(null)
  const latestImagesRef = useRef<PlacedImage[]>(images)
  const dragRef = useRef<{
    id: string
    mode: 'move' | 'resize'
    sx: number
    sy: number
    item: PlacedImage
  } | null>(null)
  const { customerName, exportSize } = useSession()
  const [selected, setSelected] = useState<string | null>(images.at(-1)?.id ?? null)
  const [scale, setScale] = useState(1)
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)
  const [rotating, setRotating] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [cropItemId, setCropItemId] = useState<string | null>(null)
  const handleCloseCrop = useCallback(() => setCropItemId(null), [])

  const cropTarget = cropItemId
    ? (images.find((item) => item.id === cropItemId) ?? null)
    : null

  const activeSelected =
    selected && images.some((item) => item.id === selected)
      ? selected
      : (images.at(-1)?.id ?? null)

  useEffect(() => {
    latestImagesRef.current = images
  }, [images])

  useEffect(() => {
    const measure = () => {
      const page = pageRef.current
      if (page && page.clientWidth > 0) setScale(page.clientWidth / PAGE_W)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  const updateDrag = (event: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag || scale <= 0) return
    const dx = (event.clientX - drag.sx) / scale
    const dy = (event.clientY - drag.sy) / scale
    const next = latestImagesRef.current.map((item) => {
      if (item.id !== drag.id) return item
      if (drag.mode === 'move') {
        return {
          ...item,
          x: Math.max(0, Math.min(PAGE_W - item.w, drag.item.x + dx)),
          y: Math.max(0, Math.min(PAGE_H - item.h, drag.item.y + dy)),
        }
      }
      const ratio = drag.item.w / drag.item.h
      const maxW = Math.min(PAGE_W - drag.item.x, (PAGE_H - drag.item.y) * ratio)
      const w = Math.min(maxW, Math.max(48, drag.item.w + dx))
      const h = w / ratio
      return { ...item, w, h }
    })
    latestImagesRef.current = next
    onChange(next)
  }

  const endDrag = () => {
    if (!dragRef.current) return
    dragRef.current = null
    onCommit(latestImagesRef.current)
  }

  const autoGrid = () => {
    if (images.length === 0) return
    const columns = images.length === 1 ? 1 : images.length <= 4 ? 2 : 3
    const padding = 28
    const gap = 14
    const cellW = (PAGE_W - padding * 2 - gap * (columns - 1)) / columns
    const rows = Math.ceil(images.length / columns)
    const cellH = (PAGE_H - padding * 2 - gap * (rows - 1)) / rows
    const next = images.map((item, index) => {
      const ratio = item.w / item.h
      let w = cellW
      let h = w / ratio
      if (h > cellH) {
        h = cellH
        w = h * ratio
      }
      return {
        ...item,
        w,
        h,
        x: padding + (index % columns) * (cellW + gap) + (cellW - w) / 2,
        y: padding + Math.floor(index / columns) * (cellH + gap) + (cellH - h) / 2,
      }
    })
    latestImagesRef.current = next
    onChange(next)
    onCommit(next)
  }

  const removeSelected = () => {
    if (!activeSelected) return
    const next = images.filter((item) => item.id !== activeSelected)
    latestImagesRef.current = next
    onChange(next)
    onCommit(next)
    setSelected(null)
  }

  const rotateSelected = async () => {
    if (!activeSelected || rotating) return
    const target = latestImagesRef.current.find((item) => item.id === activeSelected)
    if (!target) return
    setRotating(true)
    try {
      const rotatedSrc = await rotateImage90(target.src)
      const next = latestImagesRef.current.map((item) => {
        if (item.id !== activeSelected) return item
        // Swap width & height while keeping image inside A4 bounds
        let newW = item.h
        let newH = item.w
        const fitScale = Math.min(1, (PAGE_W - 24) / newW, (PAGE_H - 24) / newH)
        newW *= fitScale
        newH *= fitScale
        const newX = Math.max(0, Math.min(PAGE_W - newW, item.x + (item.w - newW) / 2))
        const newY = Math.max(0, Math.min(PAGE_H - newH, item.y + (item.h - newH) / 2))
        return { ...item, src: rotatedSrc, x: newX, y: newY, w: newW, h: newH }
      })
      latestImagesRef.current = next
      onChange(next)
      onCommit(next)
    } catch {
      toast.error('Could not rotate image.')
    } finally {
      setRotating(false)
    }
  }

  const handleCropConfirm = async ({
    file,
    width,
    height,
  }: {
    file: File
    width: number
    height: number
  }) => {
    if (!cropItemId) return
    try {
      const croppedSrc = await readFileAsDataUrl(file)
      const ratio = Math.max(1, width) / Math.max(1, height)
      const next = latestImagesRef.current.map((item) => {
        if (item.id !== cropItemId) return item
        const cx = item.x + item.w / 2
        const cy = item.y + item.h / 2
        // Preserve visual scale while adapting cleanly to the newly cropped aspect ratio
        let newW = item.w
        let newH = newW / ratio
        const maxW = PAGE_W - 24
        const maxH = PAGE_H - 24
        if (newW > maxW) {
          newW = maxW
          newH = newW / ratio
        }
        if (newH > maxH) {
          newH = maxH
          newW = newH * ratio
        }
        if (newW < 48) {
          newW = 48
          newH = newW / ratio
        }
        const newX = clampNumber(cx - newW / 2, 0, PAGE_W - newW)
        const newY = clampNumber(cy - newH / 2, 0, PAGE_H - newH)
        return { ...item, src: croppedSrc, x: newX, y: newY, w: newW, h: newH }
      })
      latestImagesRef.current = next
      onChange(next)
      onCommit(next)
      setCropItemId(null)
      toast.success('Photo cropped.')
    } catch {
      toast.error('Could not apply cropped photo.')
    }
  }

  const handlePrintA4 = async () => {
    if (images.length === 0 || printing) return
    setPrinting(true)
    try {
      const blob = await buildOthersPdf(images, exportSize)
      const outcome = await printPdfBlob(blob, pdfFileName(customerName, 'others'))
      if (outcome === 'downloaded') {
        toast.message('Opened download — print the saved PDF directly.')
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not prepare A4 print.'
      toast.error(message)
    } finally {
      setPrinting(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-[#f4f5fb] text-[#141413]">
      <div className="border-b border-[#e8eaf6] bg-white">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
          <div>
            <p className="text-sm font-bold text-[#141413]">Arrange on A4</p>
            <p className="text-xs text-[#5a5a6a]">
              {images.length} photo{images.length === 1 ? '' : 's'} · Drag or resize
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onAddPhoto} aria-label="Add Photo">
            <Plus />
          </Button>
        </div>
      </div>
      <div className="border-b border-[#e8eaf6] bg-white/95">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-center gap-2 px-4 py-2.5 sm:px-6">
          <Button size="sm" variant="outline" className="rounded-full" onClick={onAddPhoto}>
            <Plus data-icon="inline-start" />
            Add Photo
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="rounded-full"
            onClick={autoGrid}
            disabled={images.length === 0}
          >
            <WandSparkles data-icon="inline-start" />
            Auto Grid
          </Button>
          {activeSelected && (
            <>
              <Button
                size="sm"
                variant="outline"
                className="rounded-full"
                onClick={() => setCropItemId(activeSelected)}
                disabled={rotating}
              >
                <Crop data-icon="inline-start" />
                Crop
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="rounded-full"
                onClick={rotateSelected}
                disabled={rotating}
              >
                {rotating ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" />
                ) : (
                  <RotateCw data-icon="inline-start" />
                )}
                Rotate
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="rounded-full border-red-600/40 text-red-600 hover:bg-red-600 hover:text-white"
                onClick={removeSelected}
              >
                <Trash2 data-icon="inline-start" />
                Delete
              </Button>
            </>
          )}
          {images.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="rounded-full text-red-600 hover:bg-red-50 hover:text-red-700"
              onClick={() => setConfirmClearOpen(true)}
            >
              <X data-icon="inline-start" />
              Clear All
            </Button>
          )}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 sm:p-6">
        <div
          ref={pageRef}
          className="relative aspect-[595/842] w-full max-w-[540px] touch-none rounded-sm border border-[#e0e4f8] bg-white shadow-[0_12px_36px_rgba(9,29,189,0.12)]"
          onPointerMove={updateDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {images.map((item) => (
            <div
              key={item.id}
              className={`absolute touch-none select-none ${
                activeSelected === item.id
                  ? 'z-10 ring-2 ring-primary ring-offset-2'
                  : 'ring-1 ring-black/10'
              }`}
              style={{
                left: item.x * scale,
                top: item.y * scale,
                width: item.w * scale,
                height: item.h * scale,
              }}
              onPointerDown={(event) => {
                event.stopPropagation()
                ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
                setSelected(item.id)
                dragRef.current = {
                  id: item.id,
                  mode: 'move',
                  sx: event.clientX,
                  sy: event.clientY,
                  item,
                }
              }}
              onPointerMove={updateDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.src}
                alt="Placed document"
                className="h-full w-full object-fill"
                draggable={false}
              />
              {activeSelected === item.id && (
                <button
                  type="button"
                  aria-label="Resize image"
                  className="absolute -bottom-3 -right-3 size-7 touch-none rounded-full border-2 border-primary bg-background shadow"
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
                    dragRef.current = {
                      id: item.id,
                      mode: 'resize',
                      sx: event.clientX,
                      sy: event.clientY,
                      item,
                    }
                  }}
                  onPointerMove={updateDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
              )}
            </div>
          ))}
          {images.length === 0 && (
            <p className="absolute inset-0 flex items-center justify-center text-center text-sm text-muted-foreground">
              Add a photo to begin
            </p>
          )}
        </div>
      </div>
      <div className="border-t bg-background p-3">
        <div className="mx-auto flex w-full max-w-md gap-2.5">
          <Button
            variant="outline"
            className="h-12 flex-1 rounded-full"
            disabled={images.length === 0 || printing}
            onClick={handlePrintA4}
          >
            {printing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Printer className="h-4 w-4" />
            )}
            Print
          </Button>
          <Button
            className="h-12 flex-[2] rounded-full"
            disabled={images.length === 0}
            onClick={onConvert}
          >
            <Check data-icon="inline-start" />
            Convert to PDF
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClearOpen}
        title="Clear all photos?"
        description="Remove all photos from this page?"
        confirmLabel="Clear All"
        destructive
        onCancel={() => setConfirmClearOpen(false)}
        onConfirm={() => {
          latestImagesRef.current = []
          onChange([])
          onCommit([])
          setSelected(null)
          setConfirmClearOpen(false)
        }}
      />

      {cropTarget && (
        <ToolCropModal
          src={cropTarget.src}
          filename="document.jpg"
          defaultMode="perspective"
          onCancel={handleCloseCrop}
          onConfirm={(res) => void handleCropConfirm(res)}
        />
      )}
    </div>
  )
}

export { PAGE_W, PAGE_H }
