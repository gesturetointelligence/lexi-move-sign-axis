export interface Landmark3D {
  x: number
  y: number
  z: number
}

export type Handedness = 'Left' | 'Right'

export interface HandFrame {
  landmarks: Landmark3D[]
  worldLandmarks: Landmark3D[]
  handedness: Handedness
  timestamp: number
}

export interface SignClassification {
  isLexiSign: boolean
  confidence: number
  geometricScore: number
  trainedScore: number | null
  features: number[]
}

export interface OverlayAxes2D {
  origin: [number, number]
  xTip: [number, number]
  yTip: [number, number]
  zTip: [number, number]
}

export interface HandPose6DoF {
  /** Calibrated 3D orientation quaternion [x, y, z, w] */
  quaternion: [number, number, number, number]
  /** Raw uncalibrated world basis quaternion [x, y, z, w] */
  rawQuaternion: [number, number, number, number]
  /** Stage-space 3D position [x, y, z] */
  position: [number, number, number]
  /** Mirrored normalized screen center [0..1, 0..1] */
  screenCenter: [number, number]
  /** Projected 2D finger triad for webcam HUD */
  axes2D: OverlayAxes2D
}

export interface TrainedSignModel {
  version: 1
  trainedAt: string
  positiveSamples: number[][]
  negativeSamples: number[][]
  centroid: number[]
  stdDev: number[]
  neutralQuaternion: [number, number, number, number]
  threshold: number
}

export interface LiveTrackingPacket {
  detected: boolean
  frame: HandFrame | null
  classification: SignClassification | null
  pose: HandPose6DoF | null
  locked: boolean
}
