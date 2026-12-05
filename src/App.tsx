import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowsOutCardinal,
  Crosshair,
  Cube,
  Eye,
  EyeSlash,
  HandPointing,
  Pause,
  Play,
  Shuffle,
  SkipForward,
  VideoCamera,
  VideoCameraSlash,
} from '@phosphor-icons/react'
import { Stage3D } from './scene/Stage3D'
import { OBJECT_SPECS } from './scene/objectLibrary'
import { WebcamOverlay } from './components/WebcamOverlay'
import { FloatingWebcamPip } from './components/FloatingWebcamPip'
import { TrainingPanel, type TrainingStep } from './components/TrainingPanel'
import { useHandTracker } from './tracking/useHandTracker'
import {
  buildTrainedModel,
  clearTrainedModel,
  loadTrainedModel,
  saveTrainedModel,
} from './tracking/lexiSignModel'
import { averageQuaternions } from './tracking/handPose'
import type { LiveTrackingPacket, TrainedSignModel } from './tracking/types'

const CADENCE_PRESETS = [
  { label: '0.6s', ms: 600 },
  { label: '1.2s', ms: 1200 },
  { label: '2.5s', ms: 2500 },
]

const POSITIVE_CAPTURE_MS = 3000
const NEGATIVE_CAPTURE_MS = 2000

const EMPTY_PACKET: LiveTrackingPacket = {
  detected: false,
  frame: null,
  classification: null,
  pose: null,
  locked: false,
}

export function App() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const trackingRef = useRef<LiveTrackingPacket>(EMPTY_PACKET)
  const readyIndicesRef = useRef<Set<number>>(new Set([0]))

  // Saved/trained Lexi Sign model
  const [trainedModel, setTrainedModel] = useState<TrainedSignModel | null>(() =>
    loadTrainedModel(),
  )
  const [neutralOverride, setNeutralOverride] = useState<
    [number, number, number, number] | null
  >(null)

  // Object cycling state — continuously changes through loaded clay models
  const [activeIndex, setActiveIndex] = useState(0)
  const [autoCycle, setAutoCycle] = useState(true)
  const [cadenceIdx, setCadenceIdx] = useState(1) // 1.2s default
  const [shuffleMode, setShuffleMode] = useState(true)

  // Tracking & PiP controls
  const [followPosition, setFollowPosition] = useState(true)
  const [requireSignLock, setRequireSignLock] = useState(true)
  const [showStageAxes, setShowStageAxes] = useState(false)
  const [showPip, setShowPip] = useState(true)
  const [hideChrome, setHideChrome] = useState(false)

  // Live lightweight HUD telemetry (throttled ~12Hz so React stays ultra-light)
  const [hudState, setHudState] = useState({
    detected: false,
    locked: false,
    confidence: 0,
  })
  const lastHudUpdateRef = useRef(0)

  // Interactive webcam sign trainer state
  const [trainerOpen, setTrainerOpen] = useState(false)
  const [trainingStep, setTrainingStep] = useState<TrainingStep>('intro')
  const [captureProgress, setCaptureProgress] = useState(0)
  const [capturedPosCount, setCapturedPosCount] = useState(0)
  const [capturedNegCount, setCapturedNegCount] = useState(0)

  const captureSessionRef = useRef<{
    mode: 'idle' | 'positive' | 'negative'
    startedAt: number
    positiveFeatures: number[][]
    negativeFeatures: number[][]
    neutralQuats: [number, number, number, number][]
  }>({
    mode: 'idle',
    startedAt: 0,
    positiveFeatures: [],
    negativeFeatures: [],
    neutralQuats: [],
  })

  const handleModelReady = useCallback((idx: number) => {
    readyIndicesRef.current.add(idx)
  }, [])

  const stepNextObject = useCallback(() => {
    setActiveIndex((prev) => {
      const readyList = Array.from(readyIndicesRef.current).sort((a, b) => a - b)
      if (readyList.length <= 1) return prev
      if (!shuffleMode || readyList.length === 2) {
        const curPos = readyList.indexOf(prev)
        return readyList[(curPos + 1) % readyList.length]
      }
      const candidates = readyList.filter((i) => i !== prev)
      return candidates[Math.floor(Math.random() * candidates.length)]
    })
  }, [shuffleMode])

  // Continuous cycling through the loaded 3D clay object library
  useEffect(() => {
    if (!autoCycle) return
    const ms = CADENCE_PRESETS[cadenceIdx].ms
    const timer = window.setInterval(stepNextObject, ms)
    return () => window.clearInterval(timer)
  }, [autoCycle, cadenceIdx, stepNextObject])

  const commitDraftModel = useCallback(() => {
    const sess = captureSessionRef.current
    if (sess.positiveFeatures.length === 0) return
    const neutral = averageQuaternions(sess.neutralQuats)
    const model = buildTrainedModel(
      sess.positiveFeatures,
      sess.negativeFeatures,
      neutral,
    )
    saveTrainedModel(model)
    setTrainedModel(model)
    setNeutralOverride(null)
  }, [])

  const handleTrackingPacket = useCallback(
    (packet: LiveTrackingPacket) => {
      trackingRef.current = packet

      const now = performance.now()
      const sess = captureSessionRef.current

      if (sess.mode !== 'idle') {
        const duration =
          sess.mode === 'positive' ? POSITIVE_CAPTURE_MS : NEGATIVE_CAPTURE_MS
        const elapsed = now - sess.startedAt
        const progress = Math.min(1, elapsed / duration)

        if (packet.detected && packet.classification && packet.pose) {
          if (sess.mode === 'positive') {
            sess.positiveFeatures.push(packet.classification.features)
            if (elapsed <= 700 || sess.neutralQuats.length < 6) {
              sess.neutralQuats.push(packet.pose.rawQuaternion)
            }
          } else {
            sess.negativeFeatures.push(packet.classification.features)
          }
        }

        if (elapsed >= duration) {
          const finishedMode = sess.mode
          sess.mode = 'idle'
          setCaptureProgress(1)
          setCapturedPosCount(sess.positiveFeatures.length)
          setCapturedNegCount(sess.negativeFeatures.length)

          if (finishedMode === 'positive' && sess.positiveFeatures.length >= 4) {
            commitDraftModel()
            setTrainingStep('positive-done')
          } else if (finishedMode === 'negative') {
            commitDraftModel()
            setTrainingStep('positive-done')
          } else {
            setTrainingStep('intro')
          }
        } else if (now - lastHudUpdateRef.current > 70) {
          setCaptureProgress(progress)
          setCapturedPosCount(sess.positiveFeatures.length)
          setCapturedNegCount(sess.negativeFeatures.length)
        }
      }

      if (now - lastHudUpdateRef.current > 80) {
        lastHudUpdateRef.current = now
        setHudState({
          detected: packet.detected,
          locked: packet.locked,
          confidence: packet.classification?.confidence ?? 0,
        })
      }
    },
    [commitDraftModel],
  )

  const { status: trackerStatus, errorMessage } = useHandTracker({
    videoRef,
    trainedModel,
    neutralQuaternion: neutralOverride,
    requireSignLock,
    onPacket: handleTrackingPacket,
  })

  const handleZeroOrientation = useCallback(() => {
    const pose = trackingRef.current.pose
    if (!pose) return
    setNeutralOverride(pose.rawQuaternion)
  }, [])

  const handleStartPositiveCapture = useCallback(() => {
    const sess = captureSessionRef.current
    sess.mode = 'positive'
    sess.startedAt = performance.now()
    sess.positiveFeatures = []
    sess.negativeFeatures = []
    sess.neutralQuats = []
    setCapturedPosCount(0)
    setCapturedNegCount(0)
    setCaptureProgress(0)
    setTrainingStep('capturing-positive')
  }, [])

  const handleStartNegativeCapture = useCallback(() => {
    const sess = captureSessionRef.current
    sess.mode = 'negative'
    sess.startedAt = performance.now()
    sess.negativeFeatures = []
    setCapturedNegCount(0)
    setCaptureProgress(0)
    setTrainingStep('capturing-negative')
  }, [])

  const handleResetModel = useCallback(() => {
    clearTrainedModel()
    setTrainedModel(null)
    setNeutralOverride(null)
    captureSessionRef.current.mode = 'idle'
    setTrainingStep('intro')
  }, [])

  const handleOpenTrainer = useCallback(() => {
    setShowPip(true)
    setTrainingStep('intro')
    setTrainerOpen((v) => !v)
  }, [])

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return
      }
      if (e.code === 'Space') {
        e.preventDefault()
        setAutoCycle((v) => !v)
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'n') {
        stepNextObject()
      } else if (e.key.toLowerCase() === 'r') {
        handleZeroOrientation()
      } else if (e.key.toLowerCase() === 't') {
        handleOpenTrainer()
      } else if (e.key.toLowerCase() === 'h') {
        setHideChrome((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleOpenTrainer, handleZeroOrientation, stepNextObject])

  const activeSpec = OBJECT_SPECS[activeIndex]
  const isCapturing =
    trainingStep === 'capturing-positive' || trainingStep === 'capturing-negative'

  const statusLabel =
    trackerStatus === 'initializing'
      ? 'LOADING MEDIAPIPE'
      : trackerStatus === 'requesting-camera'
        ? 'ALLOW CAMERA'
        : trackerStatus === 'error'
          ? 'DRAG STAGE · NO CAM'
          : hudState.locked
            ? requireSignLock
              ? 'LEXI SIGN · LOCKED'
              : 'HAND TRACKING'
            : hudState.detected
              ? 'SHOW LEXI SIGN'
              : 'WAITING FOR HAND'

  return (
    <main className="app-shell">
      {/* Full-bleed Sculptural Clay 3D Stage */}
      <section className="stage-pane" aria-label="3D Object Stage">
        <Stage3D
          activeIndex={activeIndex}
          trackingRef={trackingRef}
          followPosition={followPosition}
          showStageAxes={showStageAxes}
          onModelReady={handleModelReady}
        />

        {!hideChrome && (
          <header className="stage-top-hud">
            <button
              type="button"
              className="object-readout"
              onClick={stepNextObject}
              title="Click to step to next 3D object"
            >
              <span className="object-index">
                {String(activeIndex + 1).padStart(2, '0')} /{' '}
                {String(OBJECT_SPECS.length).padStart(2, '0')}
              </span>
              <span>{activeSpec.name}</span>
            </button>

            <div className={`status-pill ${hudState.locked ? 'locked' : ''}`}>
              <span className="status-dot" />
              <span>{statusLabel}</span>
              {hudState.detected && (
                <span className="confidence-meter">
                  {Math.round(hudState.confidence * 100)}%
                </span>
              )}
            </div>
          </header>
        )}
      </section>

      {/* FaceTime-style Draggable Corner-Snapping Webcam PiP */}
      <FloatingWebcamPip
        expanded={trainerOpen}
        locked={hudState.locked}
        hidden={!showPip}
      >
        <video
          ref={videoRef}
          className="webcam-video"
          playsInline
          muted
          autoPlay
        />

        <WebcamOverlay
          videoRef={videoRef}
          trackingRef={trackingRef}
          isCapturing={isCapturing}
          captureProgress={captureProgress}
        />

        {trackerStatus !== 'ready' && (
          <div className="webcam-fallback">
            <p className="webcam-fallback-title">
              {trackerStatus === 'error'
                ? 'Camera Off'
                : trackerStatus === 'requesting-camera'
                  ? 'Allow Camera'
                  : 'Loading Tracker'}
            </p>
            <p className="webcam-fallback-desc">
              {trackerStatus === 'error'
                ? errorMessage || 'Drag the 3D object directly.'
                : 'Starting MediaPipe...'}
            </p>
          </div>
        )}

        {!hideChrome && trackerStatus === 'ready' && (
          <div className={`pip-badge ${trainedModel ? 'trained' : ''}`}>
            {trainedModel && <span className="pip-badge-dot" />}
            <span>{trainedModel ? 'TRAINED' : 'BUILT-IN'}</span>
          </div>
        )}
      </FloatingWebcamPip>

      {/* Guided Live Lexi Sign Trainer Card */}
      {trainerOpen && trackerStatus === 'ready' && (
        <TrainingPanel
          step={trainingStep}
          progress={captureProgress}
          sampleCount={capturedPosCount}
          negativeCount={capturedNegCount}
          handDetected={hudState.detected}
          trainedModel={trainedModel}
          onStartPositive={handleStartPositiveCapture}
          onStartNegative={handleStartNegativeCapture}
          onFinish={() => setTrainerOpen(false)}
          onResetDefault={handleResetModel}
          onClose={() => {
            captureSessionRef.current.mode = 'idle'
            setTrainerOpen(false)
          }}
        />
      )}

      {/* Floating Minimal Control Dock */}
      {!hideChrome ? (
        <nav className="control-dock" aria-label="Move Controls">
          <button
            type="button"
            className={`dock-btn ${!trainedModel ? 'signal' : trainerOpen ? 'active' : ''}`}
            onClick={handleOpenTrainer}
            title="Train the Lexi sign live on webcam (T)"
          >
            <HandPointing size={16} weight="bold" />
            <span>{trainedModel ? 'Retrain Sign' : 'Train Sign'}</span>
          </button>

          <button
            type="button"
            className="dock-btn"
            onClick={handleZeroOrientation}
            disabled={!hudState.detected}
            title="Zero upright orientation to current hand angle (R)"
          >
            <Crosshair size={16} weight="bold" />
            <span>Zero</span>
          </button>

          <span className="dock-divider" />

          <button
            type="button"
            className={`dock-btn ${autoCycle ? 'active' : ''}`}
            onClick={() => setAutoCycle((v) => !v)}
            title="Toggle automatic object cycling (Space)"
          >
            {autoCycle ? <Pause size={15} weight="bold" /> : <Play size={15} weight="bold" />}
            <span>{autoCycle ? CADENCE_PRESETS[cadenceIdx].label : 'Hold'}</span>
          </button>

          <button
            type="button"
            className="dock-btn"
            onClick={() => setCadenceIdx((i) => (i + 1) % CADENCE_PRESETS.length)}
            title="Change object cycling speed"
          >
            <span>Speed</span>
          </button>

          <button
            type="button"
            className={`dock-btn ${shuffleMode ? 'active' : ''}`}
            onClick={() => setShuffleMode((v) => !v)}
            title="Toggle random vs sequential object order"
          >
            <Shuffle size={15} weight="bold" />
          </button>

          <button
            type="button"
            className="dock-btn"
            onClick={stepNextObject}
            title="Next 3D object (N)"
          >
            <SkipForward size={15} weight="bold" />
          </button>

          <span className="dock-divider" />

          <button
            type="button"
            className={`dock-btn ${followPosition ? 'active' : ''}`}
            onClick={() => setFollowPosition((v) => !v)}
            title="Drive both 3D position and rotation vs rotation only"
          >
            <ArrowsOutCardinal size={15} weight="bold" />
            <span>{followPosition ? 'Pos+Rot' : 'Rot'}</span>
          </button>

          <button
            type="button"
            className={`dock-btn ${requireSignLock ? 'active' : ''}`}
            onClick={() => setRequireSignLock((v) => !v)}
            title="Gate control to recognized Lexi sign vs track any hand pose"
          >
            <span>{requireSignLock ? 'Sign Gate' : 'Free'}</span>
          </button>

          <button
            type="button"
            className={`dock-btn ${showStageAxes ? 'active' : ''}`}
            onClick={() => setShowStageAxes((v) => !v)}
            title="Show XYZ reference axes on stage"
          >
            <Cube size={15} weight="bold" />
          </button>

          <button
            type="button"
            className={`dock-btn ${showPip ? 'active' : ''}`}
            onClick={() => setShowPip((v) => !v)}
            title="Show or hide floating webcam PiP"
          >
            {showPip ? (
              <VideoCamera size={15} weight="bold" />
            ) : (
              <VideoCameraSlash size={15} weight="bold" />
            )}
          </button>

          <button
            type="button"
            className="dock-btn"
            onClick={() => setHideChrome(true)}
            title="Hide UI chrome (H)"
          >
            <EyeSlash size={15} weight="bold" />
          </button>
        </nav>
      ) : (
        <button
          type="button"
          className="btn-ghost chrome-restore-btn"
          onClick={() => setHideChrome(false)}
          title="Show controls (H)"
        >
          <Eye size={16} weight="bold" />
        </button>
      )}
    </main>
  )
}

export default App
