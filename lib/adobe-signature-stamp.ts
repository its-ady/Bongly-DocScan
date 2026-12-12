import type { SignatureWidgetRect, VerifiedPdfSignature } from './pdf-signature-verify'
import { clampNumber } from './file-utils'
import { releaseCanvas } from './tool-image-engine'

export type AdobeStampMode = 'adobe' | 'tick-only'

/**
 * Formats an ISO timestamp strictly in IST (UTC+05:30) using the exact
 * Adobe Acrobat Reader signature format: "YYYY.MM.DD HH:mm:ss IST".
 */
export function formatAdobeIstDate(iso?: string): string {
  const base = iso ? new Date(iso) : new Date()
  if (Number.isNaN(base.getTime())) return iso ?? ''

  // Shift UTC timestamp by +05:30 (330 minutes) and read via UTC getters
  // so output is 100% deterministic IST regardless of device timezone.
  const ist = new Date(base.getTime() + 330 * 60 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  const y = ist.getUTCFullYear()
  const mo = pad(ist.getUTCMonth() + 1)
  const da = pad(ist.getUTCDate())
  const hr = pad(ist.getUTCHours())
  const mi = pad(ist.getUTCMinutes())
  const sc = pad(ist.getUTCSeconds())
  return `${y}.${mo}.${da} ${hr}:${mi}:${sc} IST`
}

/**
 * Computes the height/width aspect ratio of the signature stamp so it matches
 * the exact bounding box of the PDF's original signature widget.
 */
export function computeAdobeStampAspect(widgetRect?: SignatureWidgetRect): number {
  if (!widgetRect) return 0.52
  const w = Math.abs(widgetRect.x2 - widgetRect.x1)
  const h = Math.abs(widgetRect.y2 - widgetRect.y1)
  if (w < 10 || h < 10) return 0.52
  return clampNumber(h / w, 0.34, 0.72)
}

/**
 * Wraps plain text across lines using a custom width measurer without ever
 * dropping trailing words.
 */
export function wrapWordsToWidth(
  text: string,
  maxWidth: number,
  measureWidth: (s: string) => number,
  maxLines = 4,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []

  const lines: string[] = []
  let current = ''

  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    const next = current ? `${current} ${word}` : word
    if (measureWidth(next) <= maxWidth || !current) {
      current = next
    } else {
      if (lines.length === maxLines - 1) {
        current = `${current} ${words.slice(i).join(' ')}`
        break
      }
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines
}

/**
 * Draws the exact iconic Adobe Reader green checkmark:
 * - Vivid Adobe grass-green fill (#49A942)
 * - Crisp black 3D extruded bevel/shadow along the bottom-right edges
 * - Crisp black outline around the checkmark
 * Positioned behind the black signature text just like Adobe Acrobat Reader.
 */
export function drawClassicAdobeCheckmark(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  mode: AdobeStampMode,
) {
  ctx.save()

  // Polygon vertices in normalized box coordinates matching Adobe Acrobat's
  // classic signature appearance (right-of-center sweep, tall right arm reaching
  // behind "valid", bottom vertex near the bottom of the Date line).
  const pts: [number, number][] =
    mode === 'adobe'
      ? [
          [w * 0.34, h * 0.56], // outer left start
          [w * 0.42, h * 0.46], // inner left top
          [w * 0.54, h * 0.72], // inner bottom crotch
          [w * 0.78, h * 0.14], // top-left of tall right arm
          [w * 0.88, h * 0.24], // top-right tip
          [w * 0.55, h * 0.93], // sharp bottom vertex
        ]
      : [
          [w * 0.14, h * 0.54],
          [w * 0.26, h * 0.41],
          [w * 0.43, h * 0.65],
          [w * 0.76, h * 0.12],
          [w * 0.89, h * 0.24],
          [w * 0.44, h * 0.89],
        ]

  const tracePoly = (dx = 0, dy = 0) => {
    ctx.beginPath()
    ctx.moveTo(pts[0][0] + dx, pts[0][1] + dy)
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0] + dx, pts[i][1] + dy)
    }
    ctx.closePath()
  }

  // 1. Classic Adobe 3D black extruded shadow on bottom-right edge
  const shadowDx = Math.max(4, Math.round(Math.min(w, h) * 0.032))
  const shadowDy = Math.max(4, Math.round(Math.min(w, h) * 0.032))

  // Connect silhouette corners to shadow so there are no gaps in the 3D extrusion
  ctx.fillStyle = '#000000'
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    ctx.beginPath()
    ctx.moveTo(a[0], a[1])
    ctx.lineTo(b[0], b[1])
    ctx.lineTo(b[0] + shadowDx, b[1] + shadowDy)
    ctx.lineTo(a[0] + shadowDx, a[1] + shadowDy)
    ctx.closePath()
    ctx.fill()
  }
  tracePoly(shadowDx, shadowDy)
  ctx.fill()

  // 2. Classic Adobe grass-green face fill + crisp black border stroke
  tracePoly(0, 0)
  ctx.fillStyle = '#49A942'
  ctx.fill()
  ctx.lineWidth = Math.max(3, Math.round(Math.min(w, h) * 0.014))
  ctx.lineJoin = 'miter'
  ctx.miterLimit = 6
  ctx.strokeStyle = '#000000'
  ctx.stroke()

  ctx.restore()
}

export interface RenderAdobeStampOptions {
  signature: VerifiedPdfSignature
  solidWhiteBg: boolean
  mode: AdobeStampMode
  aspectRatio: number
  includeReasonLocation?: boolean
}

/**
 * Renders a 300+ DPI authentic Adobe Acrobat Reader "Signature valid" PNG:
 * - Matches exact Helvetica regular typography (NOT bold), pure black text
 *   drawn cleanly IN FRONT OF the classic 3D outlined green checkmark.
 * - Matches the exact aspect ratio of the PDF's original signature widget box.
 */
export function renderAdobeVerifiedSignatureDataUrl({
  signature,
  solidWhiteBg,
  mode,
  aspectRatio,
  includeReasonLocation = false,
}: RenderAdobeStampOptions): string {
  const safeAspect = clampNumber(aspectRatio, 0.34, 0.72)
  const W = mode === 'tick-only' ? 420 : 900
  const H = mode === 'tick-only' ? 420 : Math.round(W * safeAspect)

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!

  if (solidWhiteBg) {
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, W, H)
  }

  // Draw iconic Adobe 3D green checkmark first (sits BEHIND the black text)
  drawClassicAdobeCheckmark(ctx, W, H, mode)

  if (mode === 'adobe') {
    const fontFamily = 'Helvetica, Arial, "Liberation Sans", sans-serif'
    ctx.fillStyle = '#000000'
    ctx.textBaseline = 'alphabetic'

    // 1. Heading: "Signature valid" — regular weight (400), spans top width cleanly
    const headPadX = Math.round(W * 0.015)
    const maxHeadW = W - headPadX * 2
    let headSize = Math.round(Math.min(H * 0.255, W * 0.132))
    ctx.font = `400 ${headSize}px ${fontFamily}`
    const measuredHead = ctx.measureText('Signature valid').width
    if (measuredHead > maxHeadW && measuredHead > 0) {
      headSize = Math.floor((headSize * maxHeadW) / measuredHead)
      ctx.font = `400 ${headSize}px ${fontFamily}`
    }
    const headY = Math.round(headSize * 0.94 + H * 0.02)
    ctx.fillText('Signature valid', headPadX, headY, maxHeadW)

    // 2. Body lines: regular weight Helvetica, crisp black, tight authentic Adobe leading
    const bodyPadX = Math.round(W * 0.022)
    const bodyMaxW = W - bodyPadX * 2
    const bodyStartY = headY + Math.round(H * 0.11)
    const availableBodyH = Math.max(40, H - bodyStartY - Math.round(H * 0.03))

    const rawParagraphs: string[] = [
      `Digitally signed by ${signature.signer.commonName}`,
      `Date: ${formatAdobeIstDate(signature.signingTime)}`,
    ]
    if (includeReasonLocation) {
      if (signature.reason) rawParagraphs.push(`Reason: ${signature.reason}`)
      if (signature.location) rawParagraphs.push(`Location: ${signature.location}`)
    }

    // Auto-fit body font size so all lines fit cleanly with Adobe's exact proportions
    let bodySize = Math.round(Math.min(H * 0.138, W * 0.068))
    const minBodySize = Math.max(18, Math.round(H * 0.075))
    let wrappedLines: string[] = []
    let lineStep = Math.round(bodySize * 1.12)

    while (bodySize >= minBodySize) {
      ctx.font = `400 ${bodySize}px ${fontFamily}`
      const candidate: string[] = []
      for (const para of rawParagraphs) {
        candidate.push(
          ...wrapWordsToWidth(para, bodyMaxW, (s) => ctx.measureText(s).width, 3),
        )
      }
      lineStep = Math.round(bodySize * 1.12)
      const neededH = candidate.length * lineStep
      if (neededH <= availableBodyH || bodySize === minBodySize) {
        wrappedLines = candidate
        break
      }
      bodySize -= 2
    }

    ctx.font = `400 ${bodySize}px ${fontFamily}`
    let y = bodyStartY + Math.round(bodySize * 0.85)
    for (const line of wrappedLines) {
      if (y > H - 4) break
      ctx.fillText(line, bodyPadX, y, bodyMaxW)
      y += lineStep
    }
  }

  const dataUrl = canvas.toDataURL('image/png')
  releaseCanvas(canvas)
  return dataUrl
}
