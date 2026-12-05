import type { Landmark3D, SignClassification, TrainedSignModel } from './types'

const STORAGE_KEY = 'lexi-move-sign-axis.trained-model.v1'

interface Vec3 {
  x: number
  y: number
  z: number
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

function len(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z)
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

function norm(v: Vec3): Vec3 {
  const l = len(v)
  if (l < 1e-6) return { x: 0, y: 0, z: 0 }
  return { x: v.x / l, y: v.y / l, z: v.z / l }
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

function fingerExtensionRatio(
  lm: Landmark3D[],
  a: number,
  b: number,
  c: number,
  d: number,
): number {
  const chain = dist(lm[a], lm[b]) + dist(lm[b], lm[c]) + dist(lm[c], lm[d])
  if (chain < 1e-5) return 0
  return clamp01(dist(lm[a], lm[d]) / chain)
}

function palmCenterOf(lm: Landmark3D[]): Vec3 {
  const indices = [0, 5, 9, 13, 17]
  let x = 0
  let y = 0
  let z = 0
  for (const idx of indices) {
    x += lm[idx].x
    y += lm[idx].y
    z += lm[idx].z
  }
  const n = indices.length
  return { x: x / n, y: y / n, z: z / n }
}

/**
 * Extracts a 22-dimensional rotation-, scale-, translation-, and handedness-invariant
 * descriptor of the hand pose from MediaPipe 3D worldLandmarks.
 */
export function extractPoseFeatures(lm: Landmark3D[]): number[] {
  const wrist = lm[0]
  const palmCenter = palmCenterOf(lm)
  const palmScale = Math.max(dist(wrist, lm[9]), 0.025)

  // 1. Finger straightness / extension ratios (5)
  const thumbExt = fingerExtensionRatio(lm, 1, 2, 3, 4)
  const indexExt = fingerExtensionRatio(lm, 5, 6, 7, 8)
  const middleExt = fingerExtensionRatio(lm, 9, 10, 11, 12)
  const ringExt = fingerExtensionRatio(lm, 13, 14, 15, 16)
  const pinkyExt = fingerExtensionRatio(lm, 17, 18, 19, 20)

  // 2. Normalized tip-to-palm-center distances (5)
  const tipIndices = [4, 8, 12, 16, 20]
  const tipToPalm = tipIndices.map((i) => clamp01((dist(lm[i], palmCenter) / palmScale) * 0.5))

  // 3. Normalized tip-to-wrist distances (5)
  const tipToWrist = tipIndices.map((i) => clamp01((dist(lm[i], wrist) / palmScale) * 0.42))

  // 4. Outer middle phalanx straightness & 3-axis orthogonality (7)
  const middleOuterChain = dist(lm[10], lm[11]) + dist(lm[11], lm[12])
  const middleOuterStraight =
    middleOuterChain > 1e-5 ? clamp01(dist(lm[10], lm[12]) / middleOuterChain) : 0

  const thumbDir = norm(sub(lm[4], lm[2]))
  const indexDir = norm(sub(lm[8], lm[5]))
  const middleDir = norm(sub(lm[12], lm[9]))
  const palmA = norm(sub(lm[5], wrist))
  const palmB = norm(sub(lm[17], wrist))
  const palmNormal = norm(cross(palmA, palmB))

  const cosThumbIndex = (dot(thumbDir, indexDir) + 1) * 0.5
  const cosIndexMiddle = (dot(indexDir, middleDir) + 1) * 0.5
  const cosThumbMiddle = (dot(thumbDir, middleDir) + 1) * 0.5
  const middleOutOfPalm = Math.abs(dot(middleDir, palmNormal))

  const spreadThumbIndex = clamp01((dist(lm[4], lm[8]) / palmScale) * 0.4)
  const spreadIndexMiddle = clamp01((dist(lm[8], lm[12]) / palmScale) * 0.45)

  return [
    thumbExt,
    indexExt,
    middleExt,
    ringExt,
    pinkyExt,
    ...tipToPalm,
    ...tipToWrist,
    middleOuterStraight,
    cosThumbIndex,
    cosIndexMiddle,
    cosThumbMiddle,
    middleOutOfPalm,
    spreadThumbIndex,
    spreadIndexMiddle,
  ]
}

/**
 * Built-in geometric recognizer for the Lexi XYZ sign name:
 * - Index finger extended straight (+Y axis)
 * - Thumb abducted sideways (+X axis)
 * - Middle finger projected out from palm (+Z axis, separated from index)
 * - Ring and pinky fingers curled into the palm
 */
export function scoreGeometricLexiSign(lm: Landmark3D[]): number {
  const wrist = lm[0]
  const palmCenter = palmCenterOf(lm)
  const palmScale = Math.max(dist(wrist, lm[9]), 0.025)

  const thumbExt = fingerExtensionRatio(lm, 1, 2, 3, 4)
  const indexExt = fingerExtensionRatio(lm, 5, 6, 7, 8)
  const middleExt = fingerExtensionRatio(lm, 9, 10, 11, 12)
  const ringExt = fingerExtensionRatio(lm, 13, 14, 15, 16)
  const pinkyExt = fingerExtensionRatio(lm, 17, 18, 19, 20)

  const indexReach = dist(lm[8], wrist) / palmScale
  const thumbSpread = dist(lm[4], lm[5]) / palmScale
  const thumbIndexGap = dist(lm[4], lm[8]) / palmScale
  const middleReach = dist(lm[12], palmCenter) / palmScale
  const ringReach = dist(lm[16], palmCenter) / palmScale
  const pinkyReach = dist(lm[20], palmCenter) / palmScale
  const indexMiddleGap = dist(lm[8], lm[12]) / palmScale

  const indexDir = norm(sub(lm[8], lm[5]))
  const middleDir = norm(sub(lm[12], lm[9]))
  const thumbDir = norm(sub(lm[4], lm[2]))

  // Index must be clearly extended
  const sIndex =
    smoothstep(0.72, 0.9, indexExt) * smoothstep(1.35, 1.72, indexReach)

  // Thumb must be open/abducted away from index base
  const sThumb =
    smoothstep(0.68, 0.86, thumbExt) *
    smoothstep(0.45, 0.78, thumbSpread) *
    smoothstep(0.75, 1.15, thumbIndexGap) *
    (1 - smoothstep(0.85, 0.98, Math.abs(dot(thumbDir, indexDir))))

  // Middle must project outward (not curled tight into palm, and angled away from index)
  const sMiddle =
    smoothstep(0.62, 0.96, middleReach) *
    smoothstep(0.55, 0.82, middleExt) *
    smoothstep(0.32, 0.72, indexMiddleGap) *
    (1 - smoothstep(0.86, 0.97, dot(indexDir, middleDir)))

  // Ring and pinky must be curled/tucked relative to index
  const sRingCurled = Math.max(
    1 - smoothstep(0.72, 1.12, ringReach),
    1 - smoothstep(0.62, 0.86, ringExt),
  )
  const sPinkyCurled = Math.max(
    1 - smoothstep(0.7, 1.1, pinkyReach),
    1 - smoothstep(0.62, 0.86, pinkyExt),
  )

  // Weighted geometric mean so every defining component matters without brittle hard cutoffs
  const score =
    Math.pow(Math.max(sIndex, 0.001), 0.28) *
    Math.pow(Math.max(sThumb, 0.001), 0.24) *
    Math.pow(Math.max(sMiddle, 0.001), 0.22) *
    Math.pow(Math.max(sRingCurled, 0.001), 0.13) *
    Math.pow(Math.max(sPinkyCurled, 0.001), 0.13)

  return clamp01(score)
}

function euclideanDistance(a: number[], b: number[]): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i]
    sum += d * d
  }
  return Math.sqrt(sum / a.length)
}

function normalizedMahalanobis(
  features: number[],
  centroid: number[],
  stdDev: number[],
): number {
  let sum = 0
  for (let i = 0; i < features.length; i++) {
    const s = Math.max(stdDev[i], 0.11)
    const d = (features[i] - centroid[i]) / s
    sum += d * d
  }
  return Math.sqrt(sum / features.length)
}

export function buildTrainedModel(
  positiveSamples: number[][],
  negativeSamples: number[][],
  neutralQuaternion: [number, number, number, number],
): TrainedSignModel {
  const dims = positiveSamples[0]?.length ?? 22
  const centroid = new Array<number>(dims).fill(0)
  for (const sample of positiveSamples) {
    for (let i = 0; i < dims; i++) centroid[i] += sample[i]
  }
  for (let i = 0; i < dims; i++) {
    centroid[i] /= Math.max(positiveSamples.length, 1)
  }

  const stdDev = new Array<number>(dims).fill(0)
  for (const sample of positiveSamples) {
    for (let i = 0; i < dims; i++) {
      const diff = sample[i] - centroid[i]
      stdDev[i] += diff * diff
    }
  }
  for (let i = 0; i < dims; i++) {
    stdDev[i] = Math.sqrt(stdDev[i] / Math.max(positiveSamples.length, 1))
  }

  // Subsample stored templates to keep localStorage lightweight
  const maxStored = 40
  const keepPositive = subsample(positiveSamples, maxStored)
  const keepNegative = subsample(negativeSamples, maxStored)

  return {
    version: 1,
    trainedAt: new Date().toISOString(),
    positiveSamples: keepPositive,
    negativeSamples: keepNegative,
    centroid,
    stdDev,
    neutralQuaternion,
    threshold: 0.58,
  }
}

function subsample<T>(arr: T[], maxCount: number): T[] {
  if (arr.length <= maxCount) return arr.slice()
  const out: T[] = []
  const step = arr.length / maxCount
  for (let i = 0; i < maxCount; i++) {
    out.push(arr[Math.floor(i * step)])
  }
  return out
}

export function scoreTrainedLexiSign(
  features: number[],
  model: TrainedSignModel,
): number {
  // 1. Distance to trained centroid (Gaussian kernel)
  const mDist = normalizedMahalanobis(features, model.centroid, model.stdDev)
  const centroidScore = Math.exp(-0.34 * mDist * mDist)

  // 2. Nearest-neighbor similarity to captured positive templates (handles varied angles)
  let minPosDist = Infinity
  for (const sample of model.positiveSamples) {
    const d = euclideanDistance(features, sample)
    if (d < minPosDist) minPosDist = d
  }
  const nnPosScore = Math.exp(-18 * minPosDist * minPosDist)

  let combined = 0.55 * centroidScore + 0.45 * nnPosScore

  // 3. Optional negative margin penalty if user captured rest/other poses
  if (model.negativeSamples.length > 0) {
    let minNegDist = Infinity
    for (const sample of model.negativeSamples) {
      const d = euclideanDistance(features, sample)
      if (d < minNegDist) minNegDist = d
    }
    const margin = minNegDist - minPosDist
    // Penalize strongly when closer to a negative sample than a positive sample
    const marginFactor = smoothstep(-0.04, 0.06, margin)
    combined *= 0.25 + 0.75 * marginFactor
  }

  return clamp01(combined)
}

export function classifyLexiSign(
  worldLandmarks: Landmark3D[],
  trainedModel: TrainedSignModel | null,
): SignClassification {
  const features = extractPoseFeatures(worldLandmarks)
  const geometricScore = scoreGeometricLexiSign(worldLandmarks)

  if (!trainedModel || trainedModel.positiveSamples.length === 0) {
    return {
      isLexiSign: geometricScore >= 0.56,
      confidence: geometricScore,
      geometricScore,
      trainedScore: null,
      features,
    }
  }

  const trainedScore = scoreTrainedLexiSign(features, trainedModel)
  // User-trained model carries primary authority so custom sign nuances always win
  const confidence =
    trainedModel.negativeSamples.length > 0
      ? clamp01(0.88 * trainedScore + 0.12 * geometricScore)
      : clamp01(0.78 * trainedScore + 0.22 * geometricScore)

  return {
    isLexiSign: confidence >= trainedModel.threshold,
    confidence,
    geometricScore,
    trainedScore,
    features,
  }
}

export function saveTrainedModel(model: TrainedSignModel): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(model))
  } catch {
    // Ignore storage quota errors in sandboxed iframes
  }
}

export function loadTrainedModel(): TrainedSignModel | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as TrainedSignModel
    if (
      parsed &&
      parsed.version === 1 &&
      Array.isArray(parsed.centroid) &&
      Array.isArray(parsed.positiveSamples) &&
      parsed.positiveSamples.length > 0
    ) {
      return parsed
    }
  } catch {
    // Ignore parse/storage errors
  }
  return null
}

export function clearTrainedModel(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}
