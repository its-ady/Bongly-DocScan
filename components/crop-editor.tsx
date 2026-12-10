'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Point, Quad } from '@/lib/image-utils'
import {
  computeDraggedQuad,
  computeHandleHitSizing,
  EDGE_CORNERS,
  isConvexQuad,
  type CropCorner as Corner,
  type CropEdge as Edge,
  type CropHandle as Handle,
} from '@/lib/crop-quad-math'

interface Props {
  src: string
  // initial quad in natural image pixels
  initialQuad: Quad
  onChange: (quad: Quad) => void
  /** When set, drags maintain this exact width/height ratio. */
  lockedAspectRatio?: number
  /** Keep all 4 sides strictly rectangular (ideal for Passport Photos). */
  rectangular?: boolean
  presetLabel?: string
}

const CORNER_CURSORS: Record<Corner, string> = {
  tl: 'nwse-resize',
  br: 'nwse-resize',
  tr: 'nesw-resize',
  bl: 'nesw-resize',
}

const LOUPE_CACHE_MAX_SIDE = 1200

function lerpPoint(a: Point, b: Point, t: number): Point {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  }
}

function unitVec(from: Point, to: Point): Point {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  return { x: dx / len, y: dy / len }
}

export function CropEditor({
  src,
  initialQuad,
  onChange,
  lockedAspectRatio,
  rectangular = false,
  presetLabel,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const loupeCacheRef = useRef<{ canvas: HTMLCanvasElement; scale: number } | null>(null)
  const [layout, setLayout] = useState({
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    natW: 1,
    natH: 1,
    cw: 1,
    ch: 1,
    ready: false,
  })
  const layoutRef = useRef(layout)
  const [quad, setQuad] = useState<Quad>(initialQuad)
  const quadRef = useRef<Quad>(initialQuad)
  const onChangeRef = useRef(onChange)
  const [prevInitialQuad, setPrevInitialQuad] = useState<Quad>(initialQuad)
  if (prevInitialQuad !== initialQuad) {
    setPrevInitialQuad(initialQuad)
    setQuad(initialQuad)
  }

  useEffect(() => {
    quadRef.current = quad
  }, [quad])

  useEffect(() => {
    layoutRef.current = layout
  }, [layout])

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  const drag = useRef<{
    handle: Handle
    pointerId: number
    startX: number
    startY: number
    startQuad: Quad
  } | null>(null)
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null)
  const rafRef = useRef<number | null>(null)
  const windowCleanupRef = useRef<(() => void) | null>(null)
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null)
  const [activeHandle, setActiveHandle] = useState<Handle | null>(null)

  const activeCorner: Corner | null =
    activeHandle === 'tl' ||
    activeHandle === 'tr' ||
    activeHandle === 'br' ||
    activeHandle === 'bl'
      ? activeHandle
      : null

  const activeEdge: Edge | null =
    activeHandle === 'top' ||
    activeHandle === 'right' ||
    activeHandle === 'bottom' ||
    activeHandle === 'left'
      ? activeHandle
      : null

  const buildLoupeCache = useCallback((img: HTMLImageElement) => {
    const natW = img.naturalWidth
    const natH = img.naturalHeight
    if (!natW || !natH) return
    const scale = Math.min(1, LOUPE_CACHE_MAX_SIDE / Math.max(natW, natH))
    const prev = loupeCacheRef.current
    const canvas = prev?.canvas ?? document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(natW * scale))
    canvas.height = Math.max(1, Math.round(natH * scale))
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'medium'
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    }
    loupeCacheRef.current = { canvas, scale }
  }, [])

  const measure = useCallback(() => {
    const img = imgRef.current
    const container = containerRef.current
    if (!img || !container) return
    const natW = img.naturalWidth
    const natH = img.naturalHeight
    const cw = container.clientWidth
    const ch = container.clientHeight
    if (!natW || !natH || !cw || !ch) return
    const pad = 16
    const availW = Math.max(40, cw - pad * 2)
    const availH = Math.max(40, ch - pad * 2)
    const scale = Math.min(availW / natW, availH / natH)
    const dispW = natW * scale
    const dispH = natH * scale
    setLayout({
      scale,
      offsetX: (cw - dispW) / 2,
      offsetY: (ch - dispH) / 2,
      natW,
      natH,
      cw,
      ch,
      ready: true,
    })
  }, [])

  useEffect(() => {
    const img = imgRef.current
    const container = containerRef.current
    if (!img) return
    const onLoad = () => {
      buildLoupeCache(img)
      measure()
    }
    img.addEventListener('load', onLoad)
    if (img.complete && img.naturalWidth > 0) {
      onLoad()
    }
    const observer =
      typeof ResizeObserver !== 'undefined' && container
        ? new ResizeObserver(() => measure())
        : null
    if (observer && container) observer.observe(container)
    window.addEventListener('resize', measure)
    return () => {
      img.removeEventListener('load', onLoad)
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [buildLoupeCache, measure, src])

  // Clean up any scheduled RAF, window drag listeners, and offscreen loupe cache on unmount
  useEffect(() => {
    return () => {
      windowCleanupRef.current?.()
      windowCleanupRef.current = null
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      if (loupeCacheRef.current) {
        loupeCacheRef.current.canvas.width = 0
        loupeCacheRef.current.canvas.height = 0
        loupeCacheRef.current = null
      }
    }
  }, [])

  const toDisplay = (p: Point) => ({
    x: layout.offsetX + p.x * layout.scale,
    y: layout.offsetY + p.y * layout.scale,
  })

  const computeDragQuad = useCallback(
    (clientX: number, clientY: number): Quad | null => {
      const d = drag.current
      const lay = layoutRef.current
      if (!d || !lay.ready) return null
      const dxNat = (clientX - d.startX) / lay.scale
      const dyNat = (clientY - d.startY) / lay.scale
      return computeDraggedQuad({
        handle: d.handle,
        startQuad: d.startQuad,
        currentQuad: quadRef.current,
        dxNat,
        dyNat,
        natW: lay.natW,
        natH: lay.natH,
        lockedAspectRatio,
        rectangular,
      })
    },
    [lockedAspectRatio, rectangular],
  )

  const flushPendingDrag = useCallback(() => {
    rafRef.current = null
    const pt = pendingPointerRef.current
    if (!pt || !drag.current) return
    pendingPointerRef.current = null
    const next = computeDragQuad(pt.x, pt.y)
    if (!next) return
    quadRef.current = next
    setQuad(next)
    onChangeRef.current(next)
  }, [computeDragQuad])

  const finishDrag = useCallback(
    (pointerId?: number) => {
      const active = drag.current
      if (!active) return
      if (pointerId !== undefined && active.pointerId !== pointerId) return

      windowCleanupRef.current?.()
      windowCleanupRef.current = null

      try {
        if (containerRef.current?.hasPointerCapture?.(active.pointerId)) {
          containerRef.current.releasePointerCapture(active.pointerId)
        }
      } catch {
        // Ignore release errors when pointer capture was already dropped
      }

      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      if (pendingPointerRef.current) {
        const next = computeDragQuad(pendingPointerRef.current.x, pendingPointerRef.current.y)
        if (next) {
          quadRef.current = next
          setQuad(next)
          onChangeRef.current(next)
        }
      }
      pendingPointerRef.current = null
      drag.current = null
      setActiveHandle(null)
    },
    [computeDragQuad],
  )

  const queuePointerMove = useCallback(
    (clientX: number, clientY: number, pointerId: number) => {
      const active = drag.current
      if (!active || active.pointerId !== pointerId || !layoutRef.current.ready) return
      pendingPointerRef.current = { x: clientX, y: clientY }
      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(flushPendingDrag)
      }
    },
    [flushPendingDrag],
  )

  const startDrag = (handle: Handle, e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.preventDefault()
    e.stopPropagation()

    windowCleanupRef.current?.()
    windowCleanupRef.current = null

    try {
      containerRef.current?.setPointerCapture?.(e.pointerId)
    } catch {
      // Fall back cleanly to window listeners when pointer capture is unavailable
    }

    drag.current = {
      handle,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startQuad: quadRef.current,
    }
    setActiveHandle(handle)

    const onWinMove = (ev: PointerEvent) => {
      queuePointerMove(ev.clientX, ev.clientY, ev.pointerId)
    }
    const onWinUp = (ev: PointerEvent) => {
      finishDrag(ev.pointerId)
    }
    window.addEventListener('pointermove', onWinMove, { passive: true })
    window.addEventListener('pointerup', onWinUp, { passive: true })
    window.addEventListener('pointercancel', onWinUp, { passive: true })
    windowCleanupRef.current = () => {
      window.removeEventListener('pointermove', onWinMove)
      window.removeEventListener('pointerup', onWinUp)
      window.removeEventListener('pointercancel', onWinUp)
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    queuePointerMove(e.clientX, e.clientY, e.pointerId)
  }

  const onPointerUp = (e: React.PointerEvent) => {
    finishDrag(e.pointerId)
  }

  // Draw live 2.6× circular magnifier loupe from compact pre-decoded canvas (sub-millisecond).
  useEffect(() => {
    if ((!activeCorner && !activeEdge) || !layout.ready) return
    const canvas = loupeCanvasRef.current
    const cache = loupeCacheRef.current
    const img = imgRef.current
    if (!canvas || (!cache && !img)) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let pt: Point
    if (activeCorner) {
      pt = quad[activeCorner]
    } else {
      const [c1, c2] = EDGE_CORNERS[activeEdge!]
      pt = {
        x: (quad[c1].x + quad[c2].x) / 2,
        y: (quad[c1].y + quad[c2].y) / 2,
      }
    }

    const size = canvas.width
    const zoom = 2.6
    const srcSpan = size / layout.scale / zoom
    const sourceEl = cache ? cache.canvas : img!
    const sourceScale = cache ? cache.scale : 1
    const sx = (pt.x - srcSpan / 2) * sourceScale
    const sy = (pt.y - srcSpan / 2) * sourceScale
    const sw = srcSpan * sourceScale

    ctx.fillStyle = '#0f111a'
    ctx.fillRect(0, 0, size, size)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'medium'
    ctx.drawImage(sourceEl, sx, sy, sw, sw, 0, 0, size, size)

    const half = size / 2
    ctx.strokeStyle = 'rgba(255,255,255,0.92)'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(half - 16, half)
    ctx.lineTo(half + 16, half)
    ctx.moveTo(half, half - 16)
    ctx.lineTo(half, half + 16)
    ctx.stroke()

    ctx.strokeStyle = '#029E76'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(half - 15, half)
    ctx.lineTo(half + 15, half)
    ctx.moveTo(half, half - 15)
    ctx.lineTo(half, half + 15)
    ctx.stroke()

    ctx.fillStyle = '#091DBD'
    ctx.beginPath()
    ctx.arc(half, half, 3, 0, Math.PI * 2)
    ctx.fill()
  }, [activeCorner, activeEdge, quad, layout])

  const corners: Corner[] = ['tl', 'tr', 'br', 'bl']
  const dPts = {
    tl: toDisplay(quad.tl),
    tr: toDisplay(quad.tr),
    br: toDisplay(quad.br),
    bl: toDisplay(quad.bl),
  }
  const polyPoints = `${dPts.tl.x},${dPts.tl.y} ${dPts.tr.x},${dPts.tr.y} ${dPts.br.x},${dPts.br.y} ${dPts.bl.x},${dPts.bl.y}`
  const scrimPath = `M 0 0 H ${layout.cw} V ${layout.ch} H 0 Z M ${dPts.tl.x} ${dPts.tl.y} L ${dPts.tr.x} ${dPts.tr.y} L ${dPts.br.x} ${dPts.br.y} L ${dPts.bl.x} ${dPts.bl.y} Z`
  const { cornerHit, edgeThickness } = computeHandleHitSizing(dPts)
  const compactCorners = cornerHit <= 26

  const valid = isConvexQuad(quad)
  const strokeColor = !valid ? '#DB7532' : activeHandle ? '#029E76' : '#FFFFFF'

  const gridLines: { x1: number; y1: number; x2: number; y2: number }[] = [
    ...[1 / 3, 2 / 3].map((t) => {
      const a = lerpPoint(dPts.tl, dPts.bl, t)
      const b = lerpPoint(dPts.tr, dPts.br, t)
      return { x1: a.x, y1: a.y, x2: b.x, y2: b.y }
    }),
    ...[1 / 3, 2 / 3].map((t) => {
      const a = lerpPoint(dPts.tl, dPts.tr, t)
      const b = lerpPoint(dPts.bl, dPts.br, t)
      return { x1: a.x, y1: a.y, x2: b.x, y2: b.y }
    }),
  ]

  const bracketLen = compactCorners ? 13 : 18
  const cornerBrackets: Record<Corner, string> = (() => {
    const makeBracket = (c: Point, n1: Point, n2: Point) => {
      const u1 = unitVec(c, n1)
      const u2 = unitVec(c, n2)
      const p1 = { x: c.x + u1.x * bracketLen, y: c.y + u1.y * bracketLen }
      const p2 = { x: c.x + u2.x * bracketLen, y: c.y + u2.y * bracketLen }
      return `M ${p1.x} ${p1.y} L ${c.x} ${c.y} L ${p2.x} ${p2.y}`
    }
    return {
      tl: makeBracket(dPts.tl, dPts.tr, dPts.bl),
      tr: makeBracket(dPts.tr, dPts.tl, dPts.br),
      br: makeBracket(dPts.br, dPts.tr, dPts.bl),
      bl: makeBracket(dPts.bl, dPts.tl, dPts.br),
    }
  })()

  const approxW = Math.round(
    (Math.hypot(quad.tr.x - quad.tl.x, quad.tr.y - quad.tl.y) +
      Math.hypot(quad.br.x - quad.bl.x, quad.br.y - quad.bl.y)) /
      2,
  )
  const approxH = Math.round(
    (Math.hypot(quad.bl.x - quad.tl.x, quad.bl.y - quad.tl.y) +
      Math.hypot(quad.br.x - quad.tr.x, quad.br.y - quad.tr.y)) /
      2,
  )

  const loupeOnRight = activeCorner === 'tl' || activeEdge === 'left' || activeEdge === 'top'

  return (
    <div
      ref={containerRef}
      data-crop-editor="true"
      className="relative isolate h-full w-full touch-none select-none overflow-hidden bg-[#0e1018]"
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imgRef}
        src={src}
        alt="Captured document"
        decoding="async"
        className="pointer-events-none absolute left-0 top-0 h-full w-full object-contain p-4"
        crossOrigin="anonymous"
      />

      {layout.ready && (
        <>
          {/* Fast evenodd vector scrim + 3×3 alignment grid + border + L-brackets */}
          <svg className="pointer-events-none absolute inset-0 h-full w-full">
            <path d={scrimPath} fill="rgba(10, 12, 24, 0.62)" fillRule="evenodd" />

            {gridLines.map((line, i) => (
              <line
                key={i}
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                stroke="rgba(255,255,255,0.55)"
                strokeWidth={activeHandle ? 1.1 : 0.8}
                strokeDasharray="4 4"
              />
            ))}

            <polygon
              points={polyPoints}
              fill="none"
              stroke="rgba(0,0,0,0.45)"
              strokeWidth={4}
            />

            <polygon
              points={polyPoints}
              fill="none"
              stroke={strokeColor}
              strokeWidth={2}
              strokeLinejoin="round"
            />

            {activeEdge && (() => {
              const [c1, c2] = EDGE_CORNERS[activeEdge]
              return (
                <line
                  x1={dPts[c1].x}
                  y1={dPts[c1].y}
                  x2={dPts[c2].x}
                  y2={dPts[c2].y}
                  stroke="#029E76"
                  strokeWidth={3.5}
                  strokeLinecap="round"
                />
              )
            })()}

            {corners.map((c) => (
              <g key={c}>
                <path
                  d={cornerBrackets[c]}
                  fill="none"
                  stroke="rgba(0,0,0,0.55)"
                  strokeWidth={6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={cornerBrackets[c]}
                  fill="none"
                  stroke={activeCorner === c ? '#029E76' : '#FFFFFF'}
                  strokeWidth={3.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            ))}
          </svg>

          {/* Interactive interior move polygon (sits beneath edge strips & corners) */}
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full"
            style={{ touchAction: 'none' }}
          >
            <polygon
              data-crop-handle="move"
              points={polyPoints}
              fill="rgba(0,0,0,0.001)"
              pointerEvents="fill"
              style={{ cursor: 'move', touchAction: 'none' }}
              onPointerDown={(e) => startDrag('move', e)}
            />
          </svg>

          {/* Full-length rotated HTML edge hit strips + centered pill handles */}
          {(Object.keys(EDGE_CORNERS) as Edge[]).map((edge) => {
            const [c1, c2] = EDGE_CORNERS[edge]
            const p1 = dPts[c1]
            const p2 = dPts[c2]
            const dx = p2.x - p1.x
            const dy = p2.y - p1.y
            const edgeLen = Math.hypot(dx, dy)
            const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI
            const midX = (p1.x + p2.x) / 2
            const midY = (p1.y + p2.y) / 2
            const stripLen = Math.max(24, edgeLen - cornerHit * 0.65)
            const pillLen = Math.min(30, Math.max(18, Math.round(stripLen * 0.55)))
            const horizontal = edge === 'top' || edge === 'bottom'
            const isActive = activeHandle === edge

            return (
              <div
                key={edge}
                data-crop-handle={edge}
                className="absolute left-0 top-0 z-10 flex touch-none items-center justify-center will-change-transform"
                style={{
                  width: stripLen,
                  height: edgeThickness,
                  transform: `translate3d(${midX - stripLen / 2}px, ${midY - edgeThickness / 2}px, 0) rotate(${angleDeg}deg)`,
                  cursor: horizontal ? 'ns-resize' : 'ew-resize',
                  touchAction: 'none',
                }}
                onPointerDown={(e) => startDrag(edge, e)}
              >
                <span
                  className={`pointer-events-none rounded-full border-2 shadow-md transition-transform ${
                    isActive
                      ? 'scale-115 border-white bg-[#029E76]'
                      : 'border-[#091DBD] bg-white'
                  }`}
                  style={{
                    width: pillLen,
                    height: 8,
                  }}
                />
              </div>
            )
          })}

          {/* Hardware-accelerated corner touch grips (dynamically sized for small boxes) */}
          {corners.map((c) => {
            const isActive = activeCorner === c
            const tx = dPts[c].x - cornerHit / 2
            const ty = dPts[c].y - cornerHit / 2
            return (
              <div
                key={c}
                data-crop-handle={c}
                className="absolute left-0 top-0 z-20 flex touch-none items-center justify-center will-change-transform"
                style={{
                  transform: `translate3d(${tx}px, ${ty}px, 0)`,
                  height: cornerHit,
                  width: cornerHit,
                  cursor: CORNER_CURSORS[c],
                  touchAction: 'none',
                }}
                onPointerDown={(e) => startDrag(c, e)}
              >
                <span
                  className={`pointer-events-none flex items-center justify-center rounded-full border-2 shadow-[0_2px_10px_rgba(0,0,0,0.5)] transition-transform ${
                    isActive
                      ? compactCorners
                        ? 'h-6 w-6 scale-110 border-white bg-[#029E76]/95'
                        : 'h-7 w-7 scale-110 border-white bg-[#029E76]/95'
                      : compactCorners
                        ? 'h-5 w-5 border-white bg-[#091DBD]/90'
                        : 'h-6 w-6 border-white bg-[#091DBD]/90'
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-white" />
                </span>
              </div>
            )
          })}

          {/* Live size & preset badge */}
          {(activeHandle || presetLabel) && (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-30 flex justify-center">
              <span className="rounded-full bg-[#141413]/75 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur">
                {presetLabel ? `${presetLabel} · ` : ''}
                {approxW} × {approxH} px
              </span>
            </div>
          )}

          {/* Live 2.6× circular magnifier loupe for both corners & edges */}
          {(activeCorner || activeEdge) && (
            <div
              className={`pointer-events-none absolute top-3 z-30 overflow-hidden rounded-full border-2 border-white shadow-[0_8px_28px_rgba(0,0,0,0.6)] ring-2 ring-[#029E76] ${
                loupeOnRight ? 'right-3' : 'left-3'
              }`}
              style={{ width: 112, height: 112 }}
            >
              <canvas
                ref={loupeCanvasRef}
                width={112}
                height={112}
                className="h-full w-full"
              />
            </div>
          )}
        </>
      )}
    </div>
  )
}
