import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeDefaultScannerQuad,
  computeDraggedQuad,
  computeHandleHitSizing,
  isConvexQuad,
  rotateQuadBox90InPlace,
} from './crop-quad-math'
import type { Quad } from './image-utils'

const NAT_W = 2480
const NAT_H = 3508

const BASE_QUAD: Quad = {
  tl: { x: 600, y: 1200 },
  tr: { x: 1600, y: 1200 },
  br: { x: 1600, y: 1840 },
  bl: { x: 600, y: 1840 },
}

test('free edge drags move all four edges cleanly inward and outward', () => {
  const leftOut = computeDraggedQuad({
    handle: 'left',
    startQuad: BASE_QUAD,
    currentQuad: BASE_QUAD,
    dxNat: -150,
    dyNat: 40,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(leftOut.tl.x, 450)
  assert.equal(leftOut.bl.x, 450)
  assert.equal(leftOut.tr.x, 1600)
  assert.equal(leftOut.tl.y, 1200)

  const rightOut = computeDraggedQuad({
    handle: 'right',
    startQuad: BASE_QUAD,
    currentQuad: BASE_QUAD,
    dxNat: 200,
    dyNat: -30,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(rightOut.tr.x, 1800)
  assert.equal(rightOut.br.x, 1800)
  assert.equal(rightOut.tl.x, 600)

  const topUp = computeDraggedQuad({
    handle: 'top',
    startQuad: BASE_QUAD,
    currentQuad: BASE_QUAD,
    dxNat: 25,
    dyNat: -220,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(topUp.tl.y, 980)
  assert.equal(topUp.tr.y, 980)
  assert.equal(topUp.bl.y, 1840)

  const bottomDown = computeDraggedQuad({
    handle: 'bottom',
    startQuad: BASE_QUAD,
    currentQuad: BASE_QUAD,
    dxNat: -15,
    dyNat: 310,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(bottomDown.bl.y, 2150)
  assert.equal(bottomDown.br.y, 2150)
  assert.equal(bottomDown.tl.y, 1200)
})

test('full-image quad edges drag inward cleanly from all 4 borders', () => {
  const full: Quad = {
    tl: { x: 0, y: 0 },
    tr: { x: NAT_W, y: 0 },
    br: { x: NAT_W, y: NAT_H },
    bl: { x: 0, y: NAT_H },
  }

  const fromLeft = computeDraggedQuad({
    handle: 'left',
    startQuad: full,
    currentQuad: full,
    dxNat: 180,
    dyNat: 0,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(fromLeft.tl.x, 180)
  assert.equal(fromLeft.bl.x, 180)

  const fromRight = computeDraggedQuad({
    handle: 'right',
    startQuad: full,
    currentQuad: full,
    dxNat: -180,
    dyNat: 0,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(fromRight.tr.x, NAT_W - 180)
  assert.equal(fromRight.br.x, NAT_W - 180)

  const fromTop = computeDraggedQuad({
    handle: 'top',
    startQuad: full,
    currentQuad: full,
    dxNat: 0,
    dyNat: 240,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(fromTop.tl.y, 240)
  assert.equal(fromTop.tr.y, 240)

  const fromBottom = computeDraggedQuad({
    handle: 'bottom',
    startQuad: full,
    currentQuad: full,
    dxNat: 0,
    dyNat: -240,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(fromBottom.bl.y, NAT_H - 240)
  assert.equal(fromBottom.br.y, NAT_H - 240)
})

test('skewed quad with one corner at boundary does not freeze edge dragging', () => {
  const skewedAtBoundary: Quad = {
    tl: { x: 0, y: 400 },
    tr: { x: 1400, y: 460 },
    br: { x: 1360, y: 1200 },
    bl: { x: 180, y: 1160 },
  }

  // Dragging left edge further left must still slide bl toward 0 instead of locking up!
  const draggedLeft = computeDraggedQuad({
    handle: 'left',
    startQuad: skewedAtBoundary,
    currentQuad: skewedAtBoundary,
    dxNat: -120,
    dyNat: 0,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(draggedLeft.tl.x, 0)
  assert.equal(draggedLeft.bl.x, 60)
  assert.equal(isConvexQuad(draggedLeft), true)

  // Dragging top edge fast past bottom clamps smoothly without inverting or freezing
  const fastTop = computeDraggedQuad({
    handle: 'top',
    startQuad: skewedAtBoundary,
    currentQuad: skewedAtBoundary,
    dxNat: 0,
    dyNat: 2000,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(isConvexQuad(fastTop), true)
  assert.ok(fastTop.tl.y > skewedAtBoundary.tl.y)
  assert.ok(fastTop.tr.y > skewedAtBoundary.tr.y)
})

test('skewed quad preserves exact edge tilt when dragging inside bounds', () => {
  const skewed: Quad = {
    tl: { x: 500, y: 500 },
    tr: { x: 1500, y: 580 },
    br: { x: 1420, y: 1200 },
    bl: { x: 420, y: 1120 },
  }
  const shiftedRight = computeDraggedQuad({
    handle: 'right',
    startQuad: skewed,
    currentQuad: skewed,
    dxNat: 100,
    dyNat: 0,
    natW: NAT_W,
    natH: NAT_H,
  })
  assert.equal(shiftedRight.tr.x, 1600)
  assert.equal(shiftedRight.br.x, 1520)
  assert.equal(shiftedRight.tr.x - shiftedRight.br.x, skewed.tr.x - skewed.br.x)
})

test('small mobile boxes shrink corner hitboxes so edge lines stay exposed', () => {
  // Standard ID on 390px mobile: 101 × 64 display px
  const smallBox: Quad = {
    tl: { x: 100, y: 100 },
    tr: { x: 201, y: 100 },
    br: { x: 201, y: 164 },
    bl: { x: 100, y: 164 },
  }
  const { cornerHit, edgeThickness } = computeHandleHitSizing(smallBox)
  assert.equal(cornerHit, 22)
  assert.ok(64 - cornerHit >= 40, 'vertical edge must have >= 40px unobstructed by corners')
  assert.ok(64 - edgeThickness >= 36, 'interior move area must remain clear')

  // Large desktop box: 320 × 220 display px
  const largeBox: Quad = {
    tl: { x: 100, y: 100 },
    tr: { x: 420, y: 100 },
    br: { x: 420, y: 320 },
    bl: { x: 100, y: 320 },
  }
  const largeSizing = computeHandleHitSizing(largeBox)
  assert.equal(largeSizing.cornerHit, 36)
  assert.equal(largeSizing.edgeThickness, 36)
})

test('Dashboard scanner default crop box opens comfortably inset (never edge-to-edge full selection)', () => {
  for (const docId of ['aadhaar', 'voter', 'pan', 'ration'] as const) {
    const q = computeDefaultScannerQuad(docId, 1600, 1200)
    const w = q.tr.x - q.tl.x
    const h = q.bl.y - q.tl.y
    assert.ok(q.tl.x >= 120 && q.tl.y >= 120, `${docId} must have clear outer margins`)
    assert.ok(w >= 1600 * 0.75 && w <= 1600 * 0.85, `${docId} width should be ~80%`)
    assert.ok(h >= 1200 * 0.6 && h <= 1200 * 0.82, `${docId} height should be comfortable`)
  }

  const others = computeDefaultScannerQuad('others', 1200, 1600)
  assert.ok(others.tl.x >= 90 && others.tl.y >= 120, 'others must stay comfortably inset')
  assert.ok(others.tr.x - others.tl.x >= 1200 * 0.78)

  const passport = computeDefaultScannerQuad('image-tools', 1200, 1600, 35 / 45)
  const pw = passport.tr.x - passport.tl.x
  const ph = passport.bl.y - passport.tl.y
  assert.ok(passport.tl.x >= 120 && passport.tl.y >= 120)
  assert.ok(Math.abs(pw / ph - 35 / 45) < 0.01)
})

test('rotateQuadBox90InPlace swaps width and height around box center clamped inside image', () => {
  const start: Quad = {
    tl: { x: 400, y: 600 },
    tr: { x: 1200, y: 600 },
    br: { x: 1200, y: 1100 },
    bl: { x: 400, y: 1100 },
  }
  const rotated = rotateQuadBox90InPlace(start, 2000, 2000)
  const w = rotated.tr.x - rotated.tl.x
  const h = rotated.bl.y - rotated.tl.y
  assert.equal(w, 500)
  assert.equal(h, 800)
  // Center preserved at (800, 850)
  assert.equal((rotated.tl.x + rotated.tr.x) / 2, 800)
  assert.equal((rotated.tl.y + rotated.bl.y) / 2, 850)
})
