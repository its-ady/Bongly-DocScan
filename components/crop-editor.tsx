'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Point, Quad } from '@/lib/image-utils'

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

type Corner = 'tl' | 'tr' | 'br' | 'bl'
type Edge = 'top' | 'right' | 'bottom' | 'left'
type Handle = Corner | Edge | 'move'

const EDGE_CORNERS: Record<Edge, [Corner, Corner]> = {
  top: ['tl', 'tr'],
  right: ['tr', 'br'],
  bottom: ['br', 'bl'],
  left: ['bl', 'tl'],
}

const CORNER_CURSORS: Record<Corner, string> = {
  tl: 'nwse-resize',
  br: 'nwse-resize',
  tr: 'nesw-resize',
  bl: 'nesw-resize',
}

const HANDLE_HIT = 42 // generous touch hit target for mobile thumbs
const MIN_BOX_SIZE = 32 // minimum natural-pixel width/height
const LOUPE_CACHE_MAX_SIDE = 1200

function lerpPoint(a: Point, b: Point, t: number): Point {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  }
}

function isConvexQuad(q: Quad): boolean {
  const pts = [q.tl, q.tr, q.br, q.bl]
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % 4]
    const c = pts[(i + 2) % 4]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) < 1e-3) return false
    const s = cross > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (sign !== s) return false
  }
  return true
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
  const [quad, setQuad] = useState<Quad>(initialQuad)
  const quadRef = useRef<Quad>(initialQuad)
  const [prevInitialQuad, setPrevInitialQuad] = useState<Quad>(initialQuad)
  if (prevInitialQuad !== initialQuad) {
    setPrevInitialQuad(initialQuad)
    setQuad(initialQuad)
  }

  useEffect(() => {
    quadRef.current = quad
  }, [quad])

  const drag = useRef<{
    handle: Handle
    startX: number
    startY: number
    startQuad: Quad
  } | null>(null)
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null)
  const rafRef = useRef<number | null>(null)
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

  // Clean up any scheduled RAF and offscreen loupe cache on unmount
  useEffect(() => {
    return () => {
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

  const clampX = (x: number, min = 0, max = layout.natW) =>
    Math.min(Math.max(min, x), max)

  const clampY = (y: number, min = 0, max = layout.natH) =>
    Math.min(Math.max(min, y), max)

  const rectQuad = (left: number, top: number, width: number, height: number): Quad => ({
    tl: { x: left, y: top },
    tr: { x: left + width, y: top },
    br: { x: left + width, y: top + height },
    bl: { x: left, y: top + height },
  })

  const computeDragQuad = (clientX: number, clientY: number): Quad | null => {
    const d = drag.current
    if (!d || !layout.ready) return null
    const dxNat = (clientX - d.startX) / layout.scale
    const dyNat = (clientY - d.startY) / layout.scale
    const s = d.startQuad
    const current = quadRef.current

    if (d.handle === 'move') {
      const minX = Math.min(s.tl.x, s.tr.x, s.br.x, s.bl.x)
      const maxX = Math.max(s.tl.x, s.tr.x, s.br.x, s.bl.x)
      const minY = Math.min(s.tl.y, s.tr.y, s.br.y, s.bl.y)
      const maxY = Math.max(s.tl.y, s.tr.y, s.br.y, s.bl.y)
      const clampedDx = Math.min(Math.max(dxNat, -minX), layout.natW - maxX)
      const clampedDy = Math.min(Math.max(dyNat, -minY), layout.natH - maxY)
      return {
        tl: { x: s.tl.x + clampedDx, y: s.tl.y + clampedDy },
        tr: { x: s.tr.x + clampedDx, y: s.tr.y + clampedDy },
        br: { x: s.br.x + clampedDx, y: s.br.y + clampedDy },
        bl: { x: s.bl.x + clampedDx, y: s.bl.y + clampedDy },
      }
    }

    if (d.handle in EDGE_CORNERS) {
      const edge = d.handle as Edge
      if (lockedAspectRatio) {
        const left = Math.min(s.tl.x, s.bl.x)
        const right = Math.max(s.tr.x, s.br.x)
        const top = Math.min(s.tl.y, s.tr.y)
        const bottom = Math.max(s.bl.y, s.br.y)
        const cx = (left + right) / 2
        const cy = (top + bottom) / 2
        const minW = Math.min(layout.natW, Math.max(MIN_BOX_SIZE, MIN_BOX_SIZE * lockedAspectRatio))
        const minH = minW / lockedAspectRatio

        if (edge === 'left' || edge === 'right') {
          const anchorX = edge === 'left' ? right : left
          const maxW = Math.min(
            edge === 'left' ? anchorX : layout.natW - anchorX,
            layout.natH * lockedAspectRatio,
          )
          const rawW = edge === 'left' ? right - (left + dxNat) : right + dxNat - left
          const w = Math.min(maxW, Math.max(Math.min(minW, maxW), rawW))
          const h = w / lockedAspectRatio
          const newLeft = edge === 'left' ? anchorX - w : anchorX
          const newTop = Math.min(Math.max(0, cy - h / 2), layout.natH - h)
          return rectQuad(newLeft, newTop, w, h)
        } else {
          const anchorY = edge === 'top' ? bottom : top
          const maxH = Math.min(
            edge === 'top' ? anchorY : layout.natH - anchorY,
            layout.natW / lockedAspectRatio,
          )
          const rawH = edge === 'top' ? bottom - (top + dyNat) : bottom + dyNat - top
          const h = Math.min(maxH, Math.max(Math.min(minH, maxH), rawH))
          const w = h * lockedAspectRatio
          const newTop = edge === 'top' ? anchorY - h : anchorY
          const newLeft = Math.min(Math.max(0, cx - w / 2), layout.natW - w)
          return rectQuad(newLeft, newTop, w, h)
        }
      }

      // STRICT SINGLE-AXIS EDGE DRAG
      if (edge === 'left') {
        const maxLeftTl = Math.max(0, s.tr.x - MIN_BOX_SIZE)
        const maxLeftBl = Math.max(0, s.br.x - MIN_BOX_SIZE)
        const clampedDx = Math.min(
          Math.max(dxNat, -Math.min(s.tl.x, s.bl.x)),
          Math.min(maxLeftTl - s.tl.x, maxLeftBl - s.bl.x),
        )
        const candidate: Quad = {
          ...s,
          tl: { x: clampX(s.tl.x + clampedDx, 0, maxLeftTl), y: s.tl.y },
          bl: { x: clampX(s.bl.x + clampedDx, 0, maxLeftBl), y: s.bl.y },
        }
        return isConvexQuad(candidate) ? candidate : current
      }
      if (edge === 'right') {
        const minRightTr = Math.min(layout.natW, s.tl.x + MIN_BOX_SIZE)
        const minRightBr = Math.min(layout.natW, s.bl.x + MIN_BOX_SIZE)
        const clampedDx = Math.max(
          Math.min(dxNat, layout.natW - Math.max(s.tr.x, s.br.x)),
          Math.max(minRightTr - s.tr.x, minRightBr - s.br.x),
        )
        const candidate: Quad = {
          ...s,
          tr: { x: clampX(s.tr.x + clampedDx, minRightTr, layout.natW), y: s.tr.y },
          br: { x: clampX(s.br.x + clampedDx, minRightBr, layout.natW), y: s.br.y },
        }
        return isConvexQuad(candidate) ? candidate : current
      }
      if (edge === 'top') {
        const maxTopTl = Math.max(0, s.bl.y - MIN_BOX_SIZE)
        const maxTopTr = Math.max(0, s.br.y - MIN_BOX_SIZE)
        const clampedDy = Math.min(
          Math.max(dyNat, -Math.min(s.tl.y, s.tr.y)),
          Math.min(maxTopTl - s.tl.y, maxTopTr - s.tr.y),
        )
        const candidate: Quad = {
          ...s,
          tl: { x: s.tl.x, y: clampY(s.tl.y + clampedDy, 0, maxTopTl) },
          tr: { x: s.tr.x, y: clampY(s.tr.y + clampedDy, 0, maxTopTr) },
        }
        return isConvexQuad(candidate) ? candidate : current
      }
      const minBotBl = Math.min(layout.natH, s.tl.y + MIN_BOX_SIZE)
      const minBotBr = Math.min(layout.natH, s.tr.y + MIN_BOX_SIZE)
      const clampedDy = Math.max(
        Math.min(dyNat, layout.natH - Math.max(s.bl.y, s.br.y)),
        Math.max(minBotBl - s.bl.y, minBotBr - s.br.y),
      )
      const candidate: Quad = {
        ...s,
        bl: { x: s.bl.x, y: clampY(s.bl.y + clampedDy, minBotBl, layout.natH) },
        br: { x: s.br.x, y: clampY(s.br.y + clampedDy, minBotBr, layout.natH) },
      }
      return isConvexQuad(candidate) ? candidate : current
    }

    const corner = d.handle as Corner
    if (lockedAspectRatio) {
      const opposite = { tl: 'br', tr: 'bl', br: 'tl', bl: 'tr' }[corner] as Corner
      const anchor = s[opposite]
      const dirX = corner === 'tr' || corner === 'br' ? 1 : -1
      const dirY = corner === 'bl' || corner === 'br' ? 1 : -1

      const maxW = dirX > 0 ? layout.natW - anchor.x : anchor.x
      const maxH = dirY > 0 ? layout.natH - anchor.y : anchor.y
      const maxBoxW = Math.min(maxW, maxH * lockedAspectRatio)
      const minBoxW = Math.min(maxBoxW, Math.max(MIN_BOX_SIZE, MIN_BOX_SIZE * lockedAspectRatio))

      const pointerX = s[corner].x + dxNat
      const pointerY = s[corner].y + dyNat
      const rawW = (pointerX - anchor.x) * dirX
      const rawH = (pointerY - anchor.y) * dirY
      const desiredW = Math.max(rawW, rawH * lockedAspectRatio)
      const w = Math.min(maxBoxW, Math.max(minBoxW, desiredW))
      const h = w / lockedAspectRatio

      const newLeft = dirX > 0 ? anchor.x : anchor.x - w
      const newTop = dirY > 0 ? anchor.y : anchor.y - h
      return rectQuad(newLeft, newTop, w, h)
    }

    if (rectangular) {
      const left = Math.min(s.tl.x, s.bl.x)
      const right = Math.max(s.tr.x, s.br.x)
      const top = Math.min(s.tl.y, s.tr.y)
      const bottom = Math.max(s.bl.y, s.br.y)

      let nextLeft = left
      let nextRight = right
      let nextTop = top
      let nextBottom = bottom

      if (corner === 'tl' || corner === 'bl') {
        nextLeft = clampX(left + dxNat, 0, Math.max(0, right - MIN_BOX_SIZE))
      } else {
        nextRight = clampX(right + dxNat, Math.min(layout.natW, left + MIN_BOX_SIZE), layout.natW)
      }
      if (corner === 'tl' || corner === 'tr') {
        nextTop = clampY(top + dyNat, 0, Math.max(0, bottom - MIN_BOX_SIZE))
      } else {
        nextBottom = clampY(bottom + dyNat, Math.min(layout.natH, top + MIN_BOX_SIZE), layout.natH)
      }
      return rectQuad(nextLeft, nextTop, nextRight - nextLeft, nextBottom - nextTop)
    }

    const moved = {
      x: clampX(s[corner].x + dxNat),
      y: clampY(s[corner].y + dyNat),
    }
    const candidate: Quad = { ...s, [corner]: moved }
    return isConvexQuad(candidate) ? candidate : current
  }

  const flushPendingDrag = () => {
    rafRef.current = null
    const pt = pendingPointerRef.current
    if (!pt || !drag.current) return
    pendingPointerRef.current = null
    const next = computeDragQuad(pt.x, pt.y)
    if (!next) return
    quadRef.current = next
    setQuad(next)
    onChange(next)
  }

  const startDrag = (handle: Handle, e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
    drag.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startQuad: quadRef.current,
    }
    setActiveHandle(handle)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || !layout.ready) return
    pendingPointerRef.current = { x: e.clientX, y: e.clientY }
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(flushPendingDrag)
    }
  }

  const onPointerUp = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (pendingPointerRef.current && drag.current) {
      const next = computeDragQuad(pendingPointerRef.current.x, pendingPointerRef.current.y)
      if (next) {
        quadRef.current = next
        setQuad(next)
        onChange(next)
      }
    }
    pendingPointerRef.current = null
    drag.current = null
    setActiveHandle(null)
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

  const bracketLen = 18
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
      className="relative h-full w-full touch-none select-none overflow-hidden bg-[#0e1018]"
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

          {/* Interactive hit layer: Interior Move < Full-Length Edge Lines */}
          <svg className="absolute inset-0 h-full w-full" style={{ touchAction: 'none' }}>
            <polygon
              points={polyPoints}
              fill="transparent"
              className="cursor-move"
              onPointerDown={(e) => startDrag('move', e)}
            />
            {(Object.keys(EDGE_CORNERS) as Edge[]).map((edge) => {
              const [c1, c2] = EDGE_CORNERS[edge]
              const horizontal = edge === 'top' || edge === 'bottom'
              return (
                <line
                  key={edge}
                  x1={dPts[c1].x}
                  y1={dPts[c1].y}
                  x2={dPts[c2].x}
                  y2={dPts[c2].y}
                  stroke="transparent"
                  strokeWidth={26}
                  style={{ cursor: horizontal ? 'ns-resize' : 'ew-resize' }}
                  onPointerDown={(e) => startDrag(edge, e)}
                />
              )
            })}
          </svg>

          {/* Hardware-accelerated centered edge pill handles */}
          {(Object.keys(EDGE_CORNERS) as Edge[]).map((edge) => {
            const [c1, c2] = EDGE_CORNERS[edge]
            const midX = (dPts[c1].x + dPts[c2].x) / 2 - HANDLE_HIT / 2
            const midY = (dPts[c1].y + dPts[c2].y) / 2 - HANDLE_HIT / 2
            const horizontal = edge === 'top' || edge === 'bottom'
            const isActive = activeHandle === edge
            return (
              <div
                key={edge}
                className="absolute left-0 top-0 flex touch-none items-center justify-center will-change-transform"
                style={{
                  transform: `translate3d(${midX}px, ${midY}px, 0)`,
                  height: HANDLE_HIT,
                  width: HANDLE_HIT,
                  cursor: horizontal ? 'ns-resize' : 'ew-resize',
                }}
                onPointerDown={(e) => startDrag(edge, e)}
              >
                <span
                  className={`rounded-full border-2 shadow-md transition-transform ${
                    isActive
                      ? 'scale-115 border-white bg-[#029E76]'
                      : 'border-[#091DBD] bg-white'
                  }`}
                  style={{
                    width: horizontal ? 30 : 8,
                    height: horizontal ? 8 : 30,
                  }}
                />
              </div>
            )
          })}

          {/* Hardware-accelerated corner touch grips */}
          {corners.map((c) => {
            const isActive = activeCorner === c
            const tx = dPts[c].x - HANDLE_HIT / 2
            const ty = dPts[c].y - HANDLE_HIT / 2
            return (
              <div
                key={c}
                className="absolute left-0 top-0 flex touch-none items-center justify-center will-change-transform"
                style={{
                  transform: `translate3d(${tx}px, ${ty}px, 0)`,
                  height: HANDLE_HIT,
                  width: HANDLE_HIT,
                  cursor: CORNER_CURSORS[c],
                }}
                onPointerDown={(e) => startDrag(c, e)}
              >
                <span
                  className={`flex items-center justify-center rounded-full border-2 shadow-[0_2px_10px_rgba(0,0,0,0.5)] transition-transform ${
                    isActive
                      ? 'h-7 w-7 scale-110 border-white bg-[#029E76]/95'
                      : 'h-6 w-6 border-white bg-[#091DBD]/90'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full bg-white" />
                </span>
              </div>
            )
          })}

          {/* Live size & preset badge */}
          {(activeHandle || presetLabel) && (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center">
              <span className="rounded-full bg-[#141413]/75 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur">
                {presetLabel ? `${presetLabel} · ` : ''}
                {approxW} × {approxH} px
              </span>
            </div>
          )}

          {/* Live 2.6× circular magnifier loupe for both corners & edges */}
          {(activeCorner || activeEdge) && (
            <div
              className={`pointer-events-none absolute top-3 z-20 overflow-hidden rounded-full border-2 border-white shadow-[0_8px_28px_rgba(0,0,0,0.6)] ring-2 ring-[#029E76] ${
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
