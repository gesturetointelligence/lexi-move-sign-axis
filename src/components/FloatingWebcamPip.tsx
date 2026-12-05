import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

export type PipCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

interface FloatingWebcamPipProps {
  expanded: boolean
  locked: boolean
  hidden: boolean
  children: React.ReactNode
}

interface Point {
  x: number
  y: number
}

function getCornerTarget(
  corner: PipCorner,
  vw: number,
  vh: number,
  w: number,
  h: number,
): Point {
  const isMobile = vw <= 720
  const padX = isMobile ? 14 : 22
  const topSafe = isMobile ? 60 : 66
  const bottomSafe = isMobile ? 74 : 84

  const leftX = padX
  const rightX = Math.max(padX, vw - w - padX)
  const topY = topSafe
  const bottomY = Math.max(topSafe, vh - h - bottomSafe)

  switch (corner) {
    case 'top-left':
      return { x: leftX, y: topY }
    case 'top-right':
      return { x: rightX, y: topY }
    case 'bottom-left':
      return { x: leftX, y: bottomY }
    case 'bottom-right':
      return { x: rightX, y: bottomY }
  }
}

export function FloatingWebcamPip({
  expanded,
  locked,
  hidden,
  children,
}: FloatingWebcamPipProps) {
  const pipRef = useRef<HTMLDivElement>(null)
  const [corner, setCorner] = useState<PipCorner>('bottom-right')
  const [pos, setPos] = useState<Point>({ x: 0, y: 0 })
  const [ready, setReady] = useState(false)
  const [dragging, setDragging] = useState(false)

  const dragStateRef = useRef<{
    active: boolean
    pointerId: number
    startPointer: Point
    startPos: Point
    lastPointer: Point
    lastTime: number
    vx: number
    vy: number
  }>({
    active: false,
    pointerId: -1,
    startPointer: { x: 0, y: 0 },
    startPos: { x: 0, y: 0 },
    lastPointer: { x: 0, y: 0 },
    lastTime: 0,
    vx: 0,
    vy: 0,
  })

  const syncToCorner = useCallback((targetCorner: PipCorner) => {
    const el = pipRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const w = rect.width || 248
    const h = rect.height || 186
    const target = getCornerTarget(
      targetCorner,
      window.innerWidth,
      window.innerHeight,
      w,
      h,
    )
    setPos(target)
    setReady(true)
  }, [])

  // Position cleanly on mount, resize, or expand/collapse transition
  useLayoutEffect(() => {
    syncToCorner(corner)
  }, [corner, expanded, syncToCorner])

  useEffect(() => {
    const onResize = () => syncToCorner(corner)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [corner, syncToCorner])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const el = pipRef.current
    if (!el) return
    el.setPointerCapture(e.pointerId)

    const now = performance.now()
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startPointer: { x: e.clientX, y: e.clientY },
      startPos: { ...pos },
      lastPointer: { x: e.clientX, y: e.clientY },
      lastTime: now,
      vx: 0,
      vy: 0,
    }
    setDragging(true)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragStateRef.current
    if (!ds.active || ds.pointerId !== e.pointerId) return

    const now = performance.now()
    const dt = Math.max(now - ds.lastTime, 4)
    const instVx = (e.clientX - ds.lastPointer.x) / dt
    const instVy = (e.clientY - ds.lastPointer.y) / dt
    // Low-pass filter velocity for natural iOS-style flick projection
    ds.vx = ds.vx * 0.55 + instVx * 0.45
    ds.vy = ds.vy * 0.55 + instVy * 0.45
    ds.lastPointer = { x: e.clientX, y: e.clientY }
    ds.lastTime = now

    const el = pipRef.current
    const w = el?.offsetWidth ?? 248
    const h = el?.offsetHeight ?? 186
    const maxX = Math.max(8, window.innerWidth - w - 8)
    const maxY = Math.max(8, window.innerHeight - h - 8)

    const nextX = Math.max(8, Math.min(maxX, ds.startPos.x + (e.clientX - ds.startPointer.x)))
    const nextY = Math.max(8, Math.min(maxY, ds.startPos.y + (e.clientY - ds.startPointer.y)))
    setPos({ x: nextX, y: nextY })
  }

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragStateRef.current
    if (!ds.active || ds.pointerId !== e.pointerId) return
    ds.active = false
    setDragging(false)

    const el = pipRef.current
    if (el && el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId)
    }

    const vw = window.innerWidth
    const vh = window.innerHeight
    const w = el?.offsetWidth ?? 248
    const h = el?.offsetHeight ?? 186

    // FaceTime-style momentum projection (~170ms lookahead) to snap to nearest corner
    const projCenterX = pos.x + w * 0.5 + ds.vx * 170
    const projCenterY = pos.y + h * 0.5 + ds.vy * 170

    const isRight = projCenterX >= vw * 0.5
    const isBottom = projCenterY >= vh * 0.5
    const nextCorner: PipCorner = isBottom
      ? isRight
        ? 'bottom-right'
        : 'bottom-left'
      : isRight
        ? 'top-right'
        : 'top-left'

    setCorner(nextCorner)
    setPos(getCornerTarget(nextCorner, vw, vh, w, h))
  }

  return (
    <aside
      ref={pipRef}
      aria-label="Live Webcam Picture-in-Picture"
      className={[
        'webcam-pip',
        expanded ? 'expanded' : '',
        locked ? 'locked' : '',
        dragging ? 'dragging' : 'snapping',
        hidden ? 'is-hidden' : '',
        ready ? 'is-ready' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        transform: `translate3d(${pos.x}px, ${pos.y}px, 0)${dragging ? ' scale(1.035)' : ''}`,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    >
      {children}
      <div className="pip-drag-hint" aria-hidden="true">
        <span />
      </div>
    </aside>
  )
}
