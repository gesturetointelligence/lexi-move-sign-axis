import { useEffect, useRef } from 'react'
import type { LiveTrackingPacket } from '../tracking/types'

interface WebcamOverlayProps {
  videoRef: React.RefObject<HTMLVideoElement | null>
  trackingRef: React.RefObject<LiveTrackingPacket>
  isCapturing?: boolean
  captureProgress?: number
}

const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
]

/**
 * Maps normalized mirrored video coords (0..1) through the exact same
 * object-fit: cover transform used by the <video> element so landmarks
 * align pixel-perfectly on any aspect ratio.
 */
function mapCoverPoint(
  nx: number,
  ny: number,
  videoW: number,
  videoH: number,
  canvasW: number,
  canvasH: number,
): [number, number] {
  if (videoW <= 0 || videoH <= 0) {
    return [nx * canvasW, ny * canvasH]
  }
  const scale = Math.max(canvasW / videoW, canvasH / videoH)
  const renderedW = videoW * scale
  const renderedH = videoH * scale
  const offsetX = (canvasW - renderedW) * 0.5
  const offsetY = (canvasH - renderedH) * 0.5
  return [offsetX + nx * renderedW, offsetY + ny * renderedH]
}

export function WebcamOverlay({
  videoRef,
  trackingRef,
  isCapturing = false,
  captureProgress = 0,
}: WebcamOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const capturingRef = useRef(isCapturing)
  const progressRef = useRef(captureProgress)

  capturingRef.current = isCapturing
  progressRef.current = captureProgress

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let rafId = 0

    const render = () => {
      rafId = requestAnimationFrame(render)
      const parent = canvas.parentElement
      if (!parent) return

      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const cssW = parent.clientWidth
      const cssH = parent.clientHeight
      if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
        canvas.width = Math.floor(cssW * dpr)
        canvas.height = Math.floor(cssH * dpr)
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cssW, cssH)

      const packet = trackingRef.current
      if (!packet || !packet.detected || !packet.frame || !packet.pose) return

      const video = videoRef.current
      const vw = video?.videoWidth || 1280
      const vh = video?.videoHeight || 720
      const lm = packet.frame.landmarks

      const pts = lm.map((p) => mapCoverPoint(1 - p.x, p.y, vw, vh, cssW, cssH))

      const locked = packet.locked
      const capturing = capturingRef.current

      // 1. Subtle structural skeleton
      ctx.save()
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.strokeStyle = locked
        ? 'rgba(208, 230, 44, 0.24)'
        : 'rgba(248, 249, 249, 0.22)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(pts[a][0], pts[a][1])
        ctx.lineTo(pts[b][0], pts[b][1])
      }
      ctx.stroke()

      // 2. Sculptural XYZ Triad highlight along thumb (X), index (Y), middle (Z)
      const [ox, oy] = mapCoverPoint(
        packet.pose.axes2D.origin[0],
        packet.pose.axes2D.origin[1],
        vw,
        vh,
        cssW,
        cssH,
      )
      const [xx, xy] = mapCoverPoint(
        packet.pose.axes2D.xTip[0],
        packet.pose.axes2D.xTip[1],
        vw,
        vh,
        cssW,
        cssH,
      )
      const [yx, yy] = mapCoverPoint(
        packet.pose.axes2D.yTip[0],
        packet.pose.axes2D.yTip[1],
        vw,
        vh,
        cssW,
        cssH,
      )
      const [zx, zy] = mapCoverPoint(
        packet.pose.axes2D.zTip[0],
        packet.pose.axes2D.zTip[1],
        vw,
        vh,
        cssW,
        cssH,
      )

      const accent = locked || capturing ? '#D0E62C' : 'rgba(248, 249, 249, 0.85)'
      const drawAxis = (tx: number, ty: number, label: string, alpha = 1) => {
        ctx.save()
        ctx.globalAlpha = alpha
        ctx.strokeStyle = accent
        ctx.lineWidth = locked || capturing ? 3 : 2
        ctx.beginPath()
        ctx.moveTo(ox, oy)
        ctx.lineTo(tx, ty)
        ctx.stroke()

        // Tip dot
        ctx.fillStyle = accent
        ctx.beginPath()
        ctx.arc(tx, ty, locked || capturing ? 4.5 : 3.2, 0, Math.PI * 2)
        ctx.fill()

        // Crisp mono axis letter
        ctx.font = '500 11px "Founders Grotesk Mono", ui-monospace, monospace'
        ctx.fillStyle = locked || capturing ? '#D0E62C' : 'rgba(248, 249, 249, 0.78)'
        ctx.fillText(label, tx + 7, ty - 5)
        ctx.restore()
      }

      drawAxis(xx, xy, 'X', 0.95)
      drawAxis(yx, yy, 'Y', 1)
      drawAxis(zx, zy, 'Z', 0.85)

      // Origin anchor sphere
      ctx.fillStyle = accent
      ctx.beginPath()
      ctx.arc(ox, oy, locked || capturing ? 5 : 3.5, 0, Math.PI * 2)
      ctx.fill()

      // Capture ring around hand origin during live training
      if (capturing) {
        const radius = 34
        ctx.strokeStyle = 'rgba(248, 249, 249, 0.25)'
        ctx.lineWidth = 2.5
        ctx.beginPath()
        ctx.arc(ox, oy, radius, 0, Math.PI * 2)
        ctx.stroke()

        ctx.strokeStyle = '#D0E62C'
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.arc(
          ox,
          oy,
          radius,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, progressRef.current),
        )
        ctx.stroke()
      }

      ctx.restore()
    }

    rafId = requestAnimationFrame(render)
    return () => cancelAnimationFrame(rafId)
  }, [trackingRef, videoRef])

  return <canvas ref={canvasRef} className="webcam-overlay-canvas" />
}
