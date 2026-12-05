import { Check, HandPointing, ArrowCounterClockwise, X } from '@phosphor-icons/react'
import type { TrainedSignModel } from '../tracking/types'

export type TrainingStep =
  | 'intro'
  | 'capturing-positive'
  | 'positive-done'
  | 'capturing-negative'

interface TrainingPanelProps {
  step: TrainingStep
  progress: number
  sampleCount: number
  negativeCount: number
  handDetected: boolean
  trainedModel: TrainedSignModel | null
  onStartPositive: () => void
  onStartNegative: () => void
  onFinish: () => void
  onResetDefault: () => void
  onClose: () => void
}

export function TrainingPanel({
  step,
  progress,
  sampleCount,
  negativeCount,
  handDetected,
  trainedModel,
  onStartPositive,
  onStartNegative,
  onFinish,
  onResetDefault,
  onClose,
}: TrainingPanelProps) {
  return (
    <div className="trainer-card" role="dialog" aria-label="Train Lexi Sign">
      <div className="trainer-header">
        <div className="trainer-title-row">
          <HandPointing size={18} weight="bold" className="trainer-icon" />
          <span className="trainer-eyebrow">LEXI SIGN TRAINER</span>
        </div>
        <button
          type="button"
          className="icon-btn subtle"
          onClick={onClose}
          aria-label="Close trainer"
        >
          <X size={16} weight="bold" />
        </button>
      </div>

      {step === 'intro' && (
        <div className="trainer-body">
          <div className="trainer-diagram-row">
            <svg
              className="triad-diagram"
              viewBox="0 0 72 72"
              fill="none"
              aria-hidden="true"
            >
              <line x1="36" y1="42" x2="36" y2="12" stroke="#D0E62C" strokeWidth="3.5" strokeLinecap="round" />
              <line x1="36" y1="42" x2="60" y2="42" stroke="#F8F9F9" strokeWidth="3.5" strokeLinecap="round" />
              <line x1="36" y1="42" x2="20" y2="56" stroke="#929693" strokeWidth="3.5" strokeLinecap="round" />
              <circle cx="36" cy="42" r="4" fill="#D0E62C" />
              <text x="33" y="9" fill="#D0E62C" fontSize="8" fontFamily="monospace">Y</text>
              <text x="63" y="45" fill="#F8F9F9" fontSize="8" fontFamily="monospace">X</text>
              <text x="11" y="62" fill="#929693" fontSize="8" fontFamily="monospace">Z</text>
            </svg>
            <p className="trainer-copy">
              Hold up your <strong>Lexi sign</strong> — index up, thumb out, middle forward — then gently rotate it during the 3-second capture. Your opening angle sets the upright zero.
            </p>
          </div>

          <div className="trainer-actions">
            <button
              type="button"
              className="btn-signal"
              onClick={onStartPositive}
              disabled={!handDetected}
            >
              {handDetected ? 'Capture Lexi Sign (3s)' : 'Show hand to camera first'}
            </button>
            {trainedModel && (
              <button
                type="button"
                className="btn-ghost"
                onClick={onResetDefault}
                title="Clear custom training and revert to built-in Lexi sign recognizer"
              >
                <ArrowCounterClockwise size={15} />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>
      )}

      {step === 'capturing-positive' && (
        <div className="trainer-body">
          <p className="trainer-copy">
            <strong>Hold &amp; tilt your Lexi sign</strong> — capturing your hand geometry across angles...
          </p>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
          <div className="trainer-meta-row">
            <span>{sampleCount} SAMPLES CAPTURED</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
        </div>
      )}

      {step === 'positive-done' && (
        <div className="trainer-body">
          <p className="trainer-copy">
            <Check size={15} weight="bold" className="inline-check" /> Captured{' '}
            <strong>{sampleCount} Lexi sign frames</strong> and calibrated your neutral axis.
            {negativeCount > 0
              ? ` Also learned ${negativeCount} rest frames.`
              : ' Optionally teach a rest pose to sharpen rejection.'}
          </p>
          <div className="trainer-actions">
            <button type="button" className="btn-signal" onClick={onFinish}>
              Use Trained Sign
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={onStartNegative}
              disabled={!handDetected}
            >
              + Teach Rest Pose (2s)
            </button>
            <button type="button" className="btn-ghost" onClick={onStartPositive}>
              Recapture
            </button>
          </div>
        </div>
      )}

      {step === 'capturing-negative' && (
        <div className="trainer-body">
          <p className="trainer-copy">
            <strong>Show non-sign poses</strong> — open palm, closed fist, or relaxed hand...
          </p>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
          <div className="trainer-meta-row">
            <span>{negativeCount} REST SAMPLES</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
        </div>
      )}
    </div>
  )
}
