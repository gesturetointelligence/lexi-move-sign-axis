import { useEffect, useRef, useState } from 'react'
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { classifyLexiSign } from './lexiSignModel'
import { extractHandPose } from './handPose'
import type {
  HandFrame,
  Handedness,
  LiveTrackingPacket,
  TrainedSignModel,
} from './types'

export type TrackerStatus = 'initializing' | 'requesting-camera' | 'ready' | 'error'

interface UseHandTrackerOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>
  trainedModel: TrainedSignModel | null
  neutralQuaternion: [number, number, number, number] | null
  requireSignLock: boolean
  onPacket: (packet: LiveTrackingPacket) => void
}

const WASM_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm'
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

export function useHandTracker({
  videoRef,
  trainedModel,
  neutralQuaternion,
  requireSignLock,
  onPacket,
}: UseHandTrackerOptions) {
  const [status, setStatus] = useState<TrackerStatus>('initializing')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const modelRef = useRef(trainedModel)
  const neutralRef = useRef(neutralQuaternion)
  const requireSignRef = useRef(requireSignLock)
  const onPacketRef = useRef(onPacket)

  modelRef.current = trainedModel
  neutralRef.current = neutralQuaternion
  requireSignRef.current = requireSignLock
  onPacketRef.current = onPacket

  useEffect(() => {
    let cancelled = false
    let landmarker: HandLandmarker | null = null
    let stream: MediaStream | null = null
    let rafId = 0
    let lastVideoTime = -1

    // Hysteresis state to prevent lock flickering during fast 3D wrist rotations
    let isLocked = false
    let lastHighConfidenceAt = 0
    const LOCK_GRACE_MS = 220

    async function init() {
      try {
        setStatus('initializing')
        const vision = await FilesetResolver.forVisionTasks(WASM_CDN)
        if (cancelled) return

        try {
          landmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: HAND_MODEL_URL,
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numHands: 1,
            minHandDetectionConfidence: 0.55,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          })
        } catch {
          // Graceful CPU fallback when GPU delegate isn't available
          landmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: HAND_MODEL_URL,
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            numHands: 1,
            minHandDetectionConfidence: 0.55,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          })
        }
        if (cancelled) {
          landmarker.close()
          return
        }

        setStatus('requesting-camera')
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error('Webcam access is unavailable in this browser context.')
        }

        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        })

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          landmarker.close()
          return
        }

        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play()

        if (cancelled) return
        setStatus('ready')

        const loop = () => {
          if (cancelled) return
          const v = videoRef.current
          if (v && landmarker && v.readyState >= 2 && v.currentTime !== lastVideoTime) {
            lastVideoTime = v.currentTime
            const now = performance.now()
            const result = landmarker.detectForVideo(v, now)

            if (
              result.landmarks &&
              result.landmarks.length > 0 &&
              result.worldLandmarks &&
              result.worldLandmarks.length > 0
            ) {
              const rawHandedness = result.handednesses?.[0]?.[0]?.categoryName
              const handedness: Handedness =
                rawHandedness === 'Left' ? 'Left' : 'Right'

              const frame: HandFrame = {
                landmarks: result.landmarks[0],
                worldLandmarks: result.worldLandmarks[0],
                handedness,
                timestamp: now,
              }

              const classification = classifyLexiSign(
                frame.worldLandmarks,
                modelRef.current,
              )

              const lockOn = modelRef.current?.threshold ?? 0.56
              const lockOff = Math.max(0.36, lockOn - 0.14)

              if (classification.confidence >= lockOn) {
                isLocked = true
                lastHighConfidenceAt = now
              } else if (isLocked) {
                if (
                  classification.confidence < lockOff &&
                  now - lastHighConfidenceAt > LOCK_GRACE_MS
                ) {
                  isLocked = false
                } else if (classification.confidence >= lockOff) {
                  lastHighConfidenceAt = now
                }
              }

              const effectiveLocked = requireSignRef.current ? isLocked : true

              const pose = extractHandPose(
                frame,
                neutralRef.current ?? modelRef.current?.neutralQuaternion ?? null,
                true,
              )

              onPacketRef.current({
                detected: true,
                frame,
                classification,
                pose,
                locked: effectiveLocked,
              })
            } else {
              if (performance.now() - lastHighConfidenceAt > LOCK_GRACE_MS) {
                isLocked = false
              }
              onPacketRef.current({
                detected: false,
                frame: null,
                classification: null,
                pose: null,
                locked: false,
              })
            }
          }
          rafId = requestAnimationFrame(loop)
        }

        rafId = requestAnimationFrame(loop)
      } catch (err) {
        if (cancelled) return
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to start webcam or MediaPipe hand tracker.'
        setErrorMessage(msg)
        setStatus('error')
      }
    }

    init()

    return () => {
      cancelled = true
      if (rafId) cancelAnimationFrame(rafId)
      if (stream) {
        stream.getTracks().forEach((t) => t.stop())
      }
      if (landmarker) {
        landmarker.close()
      }
    }
  }, [videoRef])

  return { status, errorMessage }
}
