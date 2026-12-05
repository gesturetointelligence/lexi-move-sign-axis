import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { createClayObjectLibrary, type BuiltLibraryItem } from './objectLibrary'
import type { LiveTrackingPacket } from '../tracking/types'

interface Stage3DProps {
  activeIndex: number
  trackingRef: React.RefObject<LiveTrackingPacket>
  followPosition: boolean
  showStageAxes: boolean
  onModelReady?: (index: number) => void
  onManualNudge?: () => void
}

export function Stage3D({
  activeIndex,
  trackingRef,
  followPosition,
  showStageAxes,
  onModelReady,
  onManualNudge,
}: Stage3DProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const itemsRef = useRef<BuiltLibraryItem[]>([])
  const axesHelperRef = useRef<THREE.Group | null>(null)
  const followPositionRef = useRef(followPosition)
  const activeIndexRef = useRef(activeIndex)
  const onModelReadyRef = useRef(onModelReady)

  followPositionRef.current = followPosition
  activeIndexRef.current = activeIndex
  onModelReadyRef.current = onModelReady

  // Update visible object instantaneously on cut (matching the superedit aesthetic)
  useEffect(() => {
    const items = itemsRef.current
    for (let i = 0; i < items.length; i++) {
      items[i].meshGroup.visible = i === activeIndex
    }
  }, [activeIndex])

  useEffect(() => {
    if (axesHelperRef.current) {
      axesHelperRef.current.visible = showStageAxes
    }
  }, [showStageAxes])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x151715)

    const camera = new THREE.PerspectiveCamera(
      34,
      Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1),
      0.1,
      50,
    )
    camera.position.set(0, 0, 5.1)

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(container.clientWidth, container.clientHeight)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.04
    renderer.outputColorSpace = THREE.SRGBColorSpace
    container.appendChild(renderer.domElement)

    // Gallery-grade sculptural clay lighting rig against Lexi Black #151715
    const hemi = new THREE.HemisphereLight(0xfafbfa, 0x1d201d, 0.85)
    scene.add(hemi)

    // Primary overhead softbox key
    const key = new THREE.DirectionalLight(0xfffef8, 1.75)
    key.position.set(3.6, 5.6, 4.6)
    scene.add(key)

    // Subtle cool-neutral side fill so creases read with sculpted clay contrast
    const fill = new THREE.DirectionalLight(0xdce2df, 0.55)
    fill.position.set(-4.8, 1.2, 3.0)
    scene.add(fill)

    // Crisp rim light to separate white clay silhouette from dark background
    const rim = new THREE.DirectionalLight(0xf6f8f4, 0.95)
    rim.position.set(-1.8, 4.0, -5.2)
    scene.add(rim)

    // Faint under-bounce so lower contours stay legible
    const under = new THREE.DirectionalLight(0xd5dad6, 0.25)
    under.position.set(0.5, -4.5, 2.2)
    scene.add(under)

    // Root rig driven by MediaPipe hand pose (or pointer drag fallback)
    const rig = new THREE.Group()
    scene.add(rig)

    // Optional delicate XYZ stage reference gimbal
    const stageAxes = new THREE.Group()
    stageAxes.visible = showStageAxes
    const makeThinAxis = (dir: THREE.Vector3, color: number) => {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45 })
      const geo = new THREE.CylinderGeometry(0.008, 0.008, 1.85, 8)
      const m = new THREE.Mesh(geo, mat)
      m.position.copy(dir).multiplyScalar(0.925)
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
      return m
    }
    stageAxes.add(
      makeThinAxis(new THREE.Vector3(1, 0, 0), 0xd0e62c),
      makeThinAxis(new THREE.Vector3(0, 1, 0), 0xf8f9f9),
      makeThinAxis(new THREE.Vector3(0, 0, 1), 0x7d827e),
    )
    rig.add(stageAxes)
    axesHelperRef.current = stageAxes

    // Load pure-clay GLB library
    const library = createClayObjectLibrary((idx) => {
      onModelReadyRef.current?.(idx)
    })
    itemsRef.current = library.items
    for (let i = 0; i < library.items.length; i++) {
      library.items[i].meshGroup.visible = i === activeIndexRef.current
      rig.add(library.items[i].meshGroup)
    }

    // Smooth pose state
    const currentQuat = new THREE.Quaternion()
    const targetQuat = new THREE.Quaternion()
    const currentPos = new THREE.Vector3()
    const targetPos = new THREE.Vector3()
    const zeroVec = new THREE.Vector3(0, 0, 0)

    // Interactive pointer drag fallback when hand isn't locked
    let dragging = false
    let lastX = 0
    let lastY = 0
    const manualQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0.14, -0.38, 0, 'YXZ'),
    )
    currentQuat.copy(manualQuat)
    rig.quaternion.copy(currentQuat)

    const onPointerDown = (e: PointerEvent) => {
      dragging = true
      lastX = e.clientX
      lastY = e.clientY
      renderer.domElement.setPointerCapture(e.pointerId)
      onManualNudge?.()
    }
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return
      const dx = e.clientX - lastX
      const dy = e.clientY - lastY
      lastX = e.clientX
      lastY = e.clientY
      const qYaw = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        dx * 0.008,
      )
      const qPitch = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        dy * 0.008,
      )
      manualQuat.premultiply(qYaw).premultiply(qPitch).normalize()
    }
    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return
      dragging = false
      if (renderer.domElement.hasPointerCapture(e.pointerId)) {
        renderer.domElement.releasePointerCapture(e.pointerId)
      }
    }

    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerup', onPointerUp)
    renderer.domElement.addEventListener('pointercancel', onPointerUp)

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(container.clientWidth, 1)
      const h = Math.max(container.clientHeight, 1)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    })
    resizeObserver.observe(container)

    let rafId = 0
    let prevTime = performance.now()
    const idleSpinAxis = new THREE.Vector3(0, 1, 0)
    const idleDelta = new THREE.Quaternion()

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate)
      const dt = Math.min((now - prevTime) / 1000, 0.05)
      prevTime = now

      const packet = trackingRef.current

      if (packet && packet.locked && packet.pose) {
        const [qx, qy, qz, qw] = packet.pose.quaternion
        targetQuat.set(qx, qy, qz, qw).normalize()

        // Adaptive 1-Euro style quaternion slerp: steady at rest, crisp on fast spins
        const angleDelta = currentQuat.angleTo(targetQuat)
        const rate = Math.min(1, angleDelta / 0.35)
        const alphaRot = 1 - Math.exp(-(9 + rate * 24) * dt)
        currentQuat.slerp(targetQuat, alphaRot)
        manualQuat.copy(currentQuat)

        if (followPositionRef.current) {
          const [px, py, pz] = packet.pose.position
          targetPos.set(px, py, pz)
          const posDist = currentPos.distanceTo(targetPos)
          const posAlpha = 1 - Math.exp(-(8 + Math.min(posDist, 1.5) * 10) * dt)
          currentPos.lerp(targetPos, posAlpha)
        } else {
          currentPos.lerp(zeroVec, 1 - Math.exp(-8 * dt))
        }
      } else {
        // Gentle idle sculptural drift (or manual drag) when Lexi Sign is not active
        if (!dragging) {
          idleDelta.setFromAxisAngle(idleSpinAxis, dt * 0.32)
          manualQuat.premultiply(idleDelta).normalize()
        }
        currentQuat.slerp(manualQuat, 1 - Math.exp(-12 * dt))
        currentPos.lerp(zeroVec, 1 - Math.exp(-4.5 * dt))
      }

      rig.quaternion.copy(currentQuat)
      rig.position.copy(currentPos)
      renderer.render(scene, camera)
    }

    rafId = requestAnimationFrame(animate)

    return () => {
      cancelAnimationFrame(rafId)
      resizeObserver.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      renderer.domElement.removeEventListener('pointercancel', onPointerUp)
      library.dispose()
      stageAxes.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose()
          if (child.material instanceof THREE.Material) child.material.dispose()
        }
      })
      renderer.dispose()
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <div ref={containerRef} className="stage-canvas-host" />
}
