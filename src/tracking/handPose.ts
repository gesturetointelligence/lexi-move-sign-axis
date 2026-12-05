import * as THREE from 'three'
import type { HandFrame, HandPose6DoF, Landmark3D, OverlayAxes2D } from './types'

const _vIndex = new THREE.Vector3()
const _vPalmUp = new THREE.Vector3()
const _vThumb = new THREE.Vector3()
const _vKnuckle = new THREE.Vector3()
const _vMiddle = new THREE.Vector3()
const _yAxis = new THREE.Vector3()
const _xAxis = new THREE.Vector3()
const _zAxis = new THREE.Vector3()
const _rotMat = new THREE.Matrix4()
const _rawQuat = new THREE.Quaternion()
const _calQuat = new THREE.Quaternion()
const _neutralInv = new THREE.Quaternion()

function toStageVec(lm: Landmark3D, target: THREE.Vector3, mirrorX: boolean): THREE.Vector3 {
  return target.set(mirrorX ? -lm.x : lm.x, -lm.y, -lm.z)
}

const _p0 = new THREE.Vector3()
const _p2 = new THREE.Vector3()
const _p4 = new THREE.Vector3()
const _p5 = new THREE.Vector3()
const _p8 = new THREE.Vector3()
const _p9 = new THREE.Vector3()
const _p12 = new THREE.Vector3()
const _p17 = new THREE.Vector3()

/**
 * Extracts a stable right-handed 3D coordinate frame (SO(3) quaternion) and
 * stage-space position from MediaPipe hand landmarks.
 *
 * Uses the Lexi XYZ triad:
 * - Y axis: Index finger (stabilized by wrist->indexMCP)
 * - X axis: Thumb direction + pinky->index knuckle span (projected orthogonal to Y)
 * - Z axis: X × Y (guaranteed det = +1, aligned with middle finger / palm normal)
 */
export function extractHandPose(
  frame: HandFrame,
  neutralQuaternion: [number, number, number, number] | null,
  mirrorX = true,
): HandPose6DoF {
  const wl = frame.worldLandmarks
  const lm = frame.landmarks

  toStageVec(wl[0], _p0, mirrorX)
  toStageVec(wl[2], _p2, mirrorX)
  toStageVec(wl[4], _p4, mirrorX)
  toStageVec(wl[5], _p5, mirrorX)
  toStageVec(wl[8], _p8, mirrorX)
  toStageVec(wl[9], _p9, mirrorX)
  toStageVec(wl[12], _p12, mirrorX)
  toStageVec(wl[17], _p17, mirrorX)

  // Y axis: primary along index finger, lightly stabilized by palm spine
  _vIndex.subVectors(_p8, _p5).normalize()
  _vPalmUp.subVectors(_p5, _p0).normalize()
  _yAxis.copy(_vIndex).multiplyScalar(0.78).addScaledVector(_vPalmUp, 0.22).normalize()

  // X axis: thumb vector blended with knuckle span (pinky -> index) for roll/yaw stability
  _vThumb.subVectors(_p4, _p2).normalize()
  _vKnuckle.subVectors(_p5, _p17).normalize()
  _xAxis.copy(_vThumb).multiplyScalar(0.55).addScaledVector(_vKnuckle, 0.45)

  // Gram-Schmidt orthogonalize X against Y
  _xAxis.addScaledVector(_yAxis, -_xAxis.dot(_yAxis))
  if (_xAxis.lengthSq() < 1e-4) {
    // Fallback if thumb+knuckle align with index: derive from middle finger
    _vMiddle.subVectors(_p12, _p9).normalize()
    _xAxis.crossVectors(_yAxis, _vMiddle)
  }
  _xAxis.normalize()

  // Z axis: right-handed cross product guarantees det(M) = +1
  _zAxis.crossVectors(_xAxis, _yAxis).normalize()

  _rotMat.makeBasis(_xAxis, _yAxis, _zAxis)
  _rawQuat.setFromRotationMatrix(_rotMat)

  if (neutralQuaternion) {
    _neutralInv
      .set(
        neutralQuaternion[0],
        neutralQuaternion[1],
        neutralQuaternion[2],
        neutralQuaternion[3],
      )
      .invert()
    // World-space relative rotation: qObj = qCurrent * qNeutral^-1
    // Any world-space rotation ΔR applied to the hand maps 1:1 to ΔR on the 3D object.
    _calQuat.copy(_rawQuat).multiply(_neutralInv)
  } else {
    _calQuat.copy(_rawQuat)
  }

  // Anchor position at knuckle center (index MCP + middle MCP) so rotating wrist stays centered
  const ax = (lm[5].x + lm[9].x) * 0.5
  const ay = (lm[5].y + lm[9].y) * 0.5
  const screenX = mirrorX ? 1 - ax : ax
  const screenY = ay

  // Apparent palm size in 2D image coordinates drives subtle depth Z
  const palmSize2D = Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y)
  const posX = (screenX - 0.5) * 2.9
  const posY = (0.5 - screenY) * 1.9
  const posZ = Math.max(-0.75, Math.min(0.75, (palmSize2D - 0.17) * 4.5))

  // Project 2D triad tips directly from landmarks for clean webcam overlay
  const ox = mirrorX ? 1 - lm[5].x : lm[5].x
  const oy = lm[5].y
  const axes2D: OverlayAxes2D = {
    origin: [ox, oy],
    yTip: [mirrorX ? 1 - lm[8].x : lm[8].x, lm[8].y],
    xTip: [mirrorX ? 1 - lm[4].x : lm[4].x, lm[4].y],
    zTip: [mirrorX ? 1 - lm[12].x : lm[12].x, lm[12].y],
  }

  return {
    quaternion: [_calQuat.x, _calQuat.y, _calQuat.z, _calQuat.w],
    rawQuaternion: [_rawQuat.x, _rawQuat.y, _rawQuat.z, _rawQuat.w],
    position: [posX, posY, posZ],
    screenCenter: [screenX, screenY],
    axes2D,
  }
}

/**
 * Computes the average unit quaternion from a set of captured training quaternions
 * using hemisphere alignment + component averaging.
 */
export function averageQuaternions(
  quats: [number, number, number, number][],
): [number, number, number, number] {
  if (quats.length === 0) return [0, 0, 0, 1]
  const ref = quats[0]
  let x = 0
  let y = 0
  let z = 0
  let w = 0
  for (const q of quats) {
    const sign = q[0] * ref[0] + q[1] * ref[1] + q[2] * ref[2] + q[3] * ref[3] < 0 ? -1 : 1
    x += q[0] * sign
    y += q[1] * sign
    z += q[2] * sign
    w += q[3] * sign
  }
  const mag = Math.hypot(x, y, z, w) || 1
  return [x / mag, y / mag, z / mag, w / mag]
}
