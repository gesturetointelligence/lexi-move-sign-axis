import fs from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'

const RAW_DIR = process.argv[2] || path.resolve('raw-models')
const OUT_DIR = path.resolve(process.argv[3] || 'public/models')
fs.mkdirSync(OUT_DIR, { recursive: true })

/* -------------------------------------------------------------------------- */
/*  1. GLB / OBJ / STL Geometry Readers                                       */
/* -------------------------------------------------------------------------- */

const TYPE_COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }

function readAccessorArray(json, binBuf, accessorIdx) {
  const acc = json.accessors[accessorIdx]
  const bv = json.bufferViews[acc.bufferView]
  const compCount = TYPE_COMPONENTS[acc.type]
  const count = acc.count
  const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0)
  const ct = acc.componentType
  const compSize = ct === 5126 || ct === 5125 ? 4 : ct === 5123 || ct === 5122 ? 2 : 1
  const stride = bv.byteStride || compCount * compSize
  const dv = new DataView(binBuf.buffer, binBuf.byteOffset, binBuf.byteLength)

  const out = new Float32Array(count * compCount)
  for (let i = 0; i < count; i++) {
    const base = byteOffset + i * stride
    for (let c = 0; c < compCount; c++) {
      const off = base + c * compSize
      let val = 0
      if (ct === 5126) val = dv.getFloat32(off, true)
      else if (ct === 5125) val = dv.getUint32(off, true)
      else if (ct === 5123) val = dv.getUint16(off, true)
      else if (ct === 5122) val = dv.getInt16(off, true)
      else if (ct === 5121) val = dv.getUint8(off)
      else if (ct === 5120) val = dv.getInt8(off)

      if (acc.normalized) {
        if (ct === 5120) val = Math.max(val / 127, -1)
        else if (ct === 5121) val = val / 255
        else if (ct === 5122) val = Math.max(val / 32767, -1)
        else if (ct === 5123) val = val / 65535
      }
      out[i * compCount + c] = val
    }
  }
  return out
}

function loadGlbTriangles(filePath, skipMatNames = []) {
  const buf = fs.readFileSync(filePath)
  const jsonLen = buf.readUInt32LE(12)
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'))
  const binChunkStart = 20 + jsonLen
  const binLen = buf.readUInt32LE(binChunkStart)
  const binBuf = buf.subarray(binChunkStart + 8, binChunkStart + 8 + binLen)

  const skipSet = new Set(skipMatNames.map((s) => s.toLowerCase()))
  const sceneIdx = json.scene ?? 0
  const rootNodes = json.scenes?.[sceneIdx]?.nodes || []

  const chunks = []
  const normChunks = []

  const walk = (nodeIdx, parentMat) => {
    const node = json.nodes[nodeIdx]
    const localMat = new THREE.Matrix4()
    if (node.matrix) {
      localMat.fromArray(node.matrix)
    } else {
      const t = node.translation ? new THREE.Vector3(...node.translation) : new THREE.Vector3()
      const r = node.rotation ? new THREE.Quaternion(...node.rotation) : new THREE.Quaternion()
      const s = node.scale ? new THREE.Vector3(...node.scale) : new THREE.Vector3(1, 1, 1)
      localMat.compose(t, r, s)
    }
    const worldMat = new THREE.Matrix4().multiplyMatrices(parentMat, localMat)
    const normalMat = new THREE.Matrix3().getNormalMatrix(worldMat)
    const det = worldMat.determinant()

    if (node.mesh !== undefined) {
      const mesh = json.meshes[node.mesh]
      for (const prim of mesh.primitives || []) {
        if (prim.mode !== undefined && prim.mode !== 4) continue
        const mat = prim.material !== undefined ? json.materials?.[prim.material] : null
        const matName = (mat?.name || '').toLowerCase()
        if (skipSet.has(matName)) continue
        if (prim.attributes?.POSITION === undefined) continue

        const posRaw = readAccessorArray(json, binBuf, prim.attributes.POSITION)
        const normRaw =
          prim.attributes.NORMAL !== undefined
            ? readAccessorArray(json, binBuf, prim.attributes.NORMAL)
            : null
        const idxRaw =
          prim.indices !== undefined
            ? readAccessorArray(json, binBuf, prim.indices)
            : null

        const triCount = idxRaw ? Math.floor(idxRaw.length / 3) : Math.floor(posRaw.length / 9)
        const pArr = new Float32Array(triCount * 9)
        const nArr = new Float32Array(triCount * 9)
        const v = new THREE.Vector3()
        const n = new THREE.Vector3()
        const va = new THREE.Vector3()
        const vb = new THREE.Vector3()
        const vc = new THREE.Vector3()

        for (let t = 0; t < triCount; t++) {
          const i0 = idxRaw ? idxRaw[t * 3] : t * 3
          const i1 = idxRaw ? idxRaw[t * 3 + 1] : t * 3 + 1
          const i2 = idxRaw ? idxRaw[t * 3 + 2] : t * 3 + 2
          const ord = det < 0 ? [i0, i2, i1] : [i0, i1, i2]

          for (let k = 0; k < 3; k++) {
            const vi = ord[k] * 3
            v.set(posRaw[vi], posRaw[vi + 1], posRaw[vi + 2]).applyMatrix4(worldMat)
            const dst = t * 9 + k * 3
            pArr[dst] = v.x
            pArr[dst + 1] = v.y
            pArr[dst + 2] = v.z
          }

          if (normRaw) {
            for (let k = 0; k < 3; k++) {
              const vi = ord[k] * 3
              n.set(normRaw[vi], normRaw[vi + 1], normRaw[vi + 2])
                .applyMatrix3(normalMat)
                .normalize()
              if (!Number.isFinite(n.x)) n.set(0, 1, 0)
              const dst = t * 9 + k * 3
              nArr[dst] = n.x
              nArr[dst + 1] = n.y
              nArr[dst + 2] = n.z
            }
          } else {
            const dst = t * 9
            va.set(pArr[dst], pArr[dst + 1], pArr[dst + 2])
            vb.set(pArr[dst + 3], pArr[dst + 4], pArr[dst + 5])
            vc.set(pArr[dst + 6], pArr[dst + 7], pArr[dst + 8])
            n.crossVectors(vb.sub(va), vc.sub(va)).normalize()
            if (!Number.isFinite(n.x)) n.set(0, 1, 0)
            for (let k = 0; k < 3; k++) {
              nArr[dst + k * 3] = n.x
              nArr[dst + k * 3 + 1] = n.y
              nArr[dst + k * 3 + 2] = n.z
            }
          }
        }
        chunks.push(pArr)
        normChunks.push(nArr)
      }
    }

    for (const childIdx of node.children || []) {
      walk(childIdx, worldMat)
    }
  }

  const identity = new THREE.Matrix4()
  for (const rIdx of rootNodes) walk(rIdx, identity)

  const totalLen = chunks.reduce((s, c) => s + c.length, 0)
  const positions = new Float32Array(totalLen)
  const normals = new Float32Array(totalLen)
  let off = 0
  for (let i = 0; i < chunks.length; i++) {
    positions.set(chunks[i], off)
    normals.set(normChunks[i], off)
    off += chunks[i].length
  }
  return { positions, normals }
}

function loadObjTriangles(filePath) {
  const text = fs.readFileSync(filePath, 'utf8')
  const verts = []
  const outPos = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (line.startsWith('v ')) {
      const p = line.split(/\s+/)
      verts.push(parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3]))
    } else if (line.startsWith('f ')) {
      const p = line.split(/\s+/).slice(1)
      const idx = []
      for (const tok of p) {
        const raw = parseInt(tok.split('/')[0], 10)
        idx.push(raw < 0 ? verts.length / 3 + raw : raw - 1)
      }
      for (let k = 1; k + 1 < idx.length; k++) {
        for (const vi of [idx[0], idx[k], idx[k + 1]]) {
          outPos.push(verts[vi * 3], verts[vi * 3 + 1], verts[vi * 3 + 2])
        }
      }
    }
  }
  return { positions: new Float32Array(outPos), normals: null }
}

function loadBinaryStlTriangles(filePath) {
  const buf = fs.readFileSync(filePath)
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const triCount = dv.getUint32(80, true)
  const positions = new Float32Array(triCount * 9)
  let offset = 84
  for (let i = 0; i < triCount; i++) {
    offset += 12
    const base = i * 9
    for (let v = 0; v < 9; v++) {
      positions[base + v] = dv.getFloat32(offset, true)
      offset += 4
    }
    offset += 2
  }
  return { positions, normals: null }
}

/* -------------------------------------------------------------------------- */
/*  2. Fast Spatial Vertex-Clustering Mesh Simplifier + Weld + Normals        */
/* -------------------------------------------------------------------------- */

function weldIndexed(positions, normals, tol = 1e-4) {
  const inv = 1 / tol
  const map = new Map()
  const outPos = []
  const outNorm = []
  const vertCount = positions.length / 3
  const indices = new Uint32Array(vertCount)

  for (let i = 0; i < vertCount; i++) {
    const x = positions[i * 3]
    const y = positions[i * 3 + 1]
    const z = positions[i * 3 + 2]
    let key
    if (normals) {
      // Preserve sharp hard creases by bucketing normal octant lightly
      const nx = Math.round(normals[i * 3] * 12)
      const ny = Math.round(normals[i * 3 + 1] * 12)
      const nz = Math.round(normals[i * 3 + 2] * 12)
      key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}|${nx},${ny},${nz}`
    } else {
      key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`
    }
    let idx = map.get(key)
    if (idx === undefined) {
      idx = outPos.length / 3
      map.set(key, idx)
      outPos.push(x, y, z)
      if (normals) {
        outNorm.push(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2])
      }
    }
    indices[i] = idx
  }

  // Filter degenerate triangles
  const cleanIdx = []
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]
    const b = indices[i + 1]
    const c = indices[i + 2]
    if (a !== b && b !== c && a !== c) {
      cleanIdx.push(a, b, c)
    }
  }

  return {
    positions: new Float32Array(outPos),
    normals: normals ? new Float32Array(outNorm) : null,
    indices: new Uint32Array(cleanIdx),
  }
}

/**
 * Rossignac-Borrel spatial voxel vertex clustering: O(N) speed even on 2M-triangle scans,
 * merges vertices within each spatial cell to their centroid and drops collapsed triangles.
 */
function clusterSimplify(positions, normals, gridRes, preserveHardEdges = false) {
  const cellMap = new Map()
  // Positions are already normalized within [-1.4, 1.4]
  const minBound = -1.5
  const span = 3.0
  const invStep = gridRes / span

  const triCount = positions.length / 9
  const sumX = []
  const sumY = []
  const sumZ = []
  const sumNX = []
  const sumNY = []
  const sumNZ = []
  const counts = []

  const triVertIds = new Uint32Array(triCount * 3)

  for (let i = 0; i < triCount * 3; i++) {
    const x = positions[i * 3]
    const y = positions[i * 3 + 1]
    const z = positions[i * 3 + 2]
    const gx = Math.floor((x - minBound) * invStep)
    const gy = Math.floor((y - minBound) * invStep)
    const gz = Math.floor((z - minBound) * invStep)

    let key = (gx * 73856093) ^ (gy * 19349663) ^ (gz * 83492791)
    let strKey = `${gx},${gy},${gz}`
    if (preserveHardEdges && normals) {
      const nx = Math.round(normals[i * 3] * 2)
      const ny = Math.round(normals[i * 3 + 1] * 2)
      const nz = Math.round(normals[i * 3 + 2] * 2)
      strKey += `|${nx},${ny},${nz}`
    }
    void key

    let id = cellMap.get(strKey)
    if (id === undefined) {
      id = counts.length
      cellMap.set(strKey, id)
      sumX.push(x)
      sumY.push(y)
      sumZ.push(z)
      if (normals) {
        sumNX.push(normals[i * 3])
        sumNY.push(normals[i * 3 + 1])
        sumNZ.push(normals[i * 3 + 2])
      }
      counts.push(1)
    } else {
      sumX[id] += x
      sumY[id] += y
      sumZ[id] += z
      if (normals) {
        sumNX[id] += normals[i * 3]
        sumNY[id] += normals[i * 3 + 1]
        sumNZ[id] += normals[i * 3 + 2]
      }
      counts[id] += 1
    }
    triVertIds[i] = id
  }

  // Filter degenerate triangles and deduplicate identical triangles
  const outIdx = []
  const usedMap = new Int32Array(counts.length).fill(-1)
  const finalPos = []
  const finalNorm = normals ? [] : null

  const mapVert = (oldId) => {
    let nid = usedMap[oldId]
    if (nid === -1) {
      nid = finalPos.length / 3
      usedMap[oldId] = nid
      const c = counts[oldId]
      finalPos.push(sumX[oldId] / c, sumY[oldId] / c, sumZ[oldId] / c)
      if (finalNorm) {
        const len = Math.hypot(sumNX[oldId], sumNY[oldId], sumNZ[oldId]) || 1
        finalNorm.push(sumNX[oldId] / len, sumNY[oldId] / len, sumNZ[oldId] / len)
      }
    }
    return nid
  }

  for (let t = 0; t < triCount; t++) {
    const a = triVertIds[t * 3]
    const b = triVertIds[t * 3 + 1]
    const c = triVertIds[t * 3 + 2]
    if (a === b || b === c || a === c) continue
    outIdx.push(mapVert(a), mapVert(b), mapVert(c))
  }

  return {
    positions: new Float32Array(finalPos),
    normals: finalNorm ? new Float32Array(finalNorm) : null,
    indices: new Uint32Array(outIdx),
  }
}

function simplifyToTarget(positions, normals, targetTris, preserveHardEdges = false) {
  const inputTris = Math.round(positions.length / 9)
  if (inputTris <= targetTris * 1.15) {
    return weldIndexed(positions, normals, 1e-4)
  }

  // Binary search spatial voxel resolution to hit target triangle budget cleanly
  let lo = 24
  let hi = 280
  let best = null
  let bestDiff = Infinity

  for (let iter = 0; iter < 8; iter++) {
    const mid = Math.round((lo + hi) * 0.5)
    const res = clusterSimplify(positions, normals, mid, preserveHardEdges)
    const tris = res.indices.length / 3
    const diff = Math.abs(tris - targetTris)
    if (diff < bestDiff) {
      bestDiff = diff
      best = res
    }
    if (tris > targetTris) {
      hi = mid - 1
    } else {
      lo = mid + 1
    }
  }
  return best
}

function computeSmoothNormals(positions, indices) {
  const normals = new Float32Array(positions.length)
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const ab = new THREE.Vector3()
  const ac = new THREE.Vector3()
  const fn = new THREE.Vector3()

  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3
    const i1 = indices[i + 1] * 3
    const i2 = indices[i + 2] * 3
    a.set(positions[i0], positions[i0 + 1], positions[i0 + 2])
    b.set(positions[i1], positions[i1 + 1], positions[i1 + 2])
    c.set(positions[i2], positions[i2 + 1], positions[i2 + 2])
    ab.subVectors(b, a)
    ac.subVectors(c, a)
    fn.crossVectors(ab, ac)
    normals[i0] += fn.x; normals[i0 + 1] += fn.y; normals[i0 + 2] += fn.z
    normals[i1] += fn.x; normals[i1 + 1] += fn.y; normals[i1 + 2] += fn.z
    normals[i2] += fn.x; normals[i2 + 1] += fn.y; normals[i2 + 2] += fn.z
  }

  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1
    normals[i] /= l
    normals[i + 1] /= l
    normals[i + 2] /= l
  }
  return normals
}

/* -------------------------------------------------------------------------- */
/*  3. Pure Matte Clay Quantized GLB Writer (Zero Textures, Native GLTFLoader)*/
/* -------------------------------------------------------------------------- */

function writePureClayGlb(outPath, name, positions, normals, indices) {
  const vertCount = positions.length / 3
  const useUint16 = vertCount <= 65535

  // Quantize positions into signed int16 [-32767..32767] using a uniform node scale!
  let maxAbs = 0
  for (let i = 0; i < positions.length; i++) {
    const a = Math.abs(positions[i])
    if (a > maxAbs) maxAbs = a
  }
  const quantScale = maxAbs > 1e-6 ? maxAbs : 1

  const qPos = new Int16Array(positions.length)
  const pMin = [32767, 32767, 32767]
  const pMax = [-32767, -32767, -32767]
  for (let i = 0; i < vertCount; i++) {
    for (let c = 0; c < 3; c++) {
      const q = Math.max(-32767, Math.min(32767, Math.round((positions[i * 3 + c] / quantScale) * 32767)))
      qPos[i * 3 + c] = q
      if (q < pMin[c]) pMin[c] = q
      if (q > pMax[c]) pMax[c] = q
    }
  }

  // Quantize normals into signed int8 normalized [-127..127], 4-byte padded per VEC3 (stride 4)
  const qNorm = new Int8Array(vertCount * 4)
  for (let i = 0; i < vertCount; i++) {
    qNorm[i * 4] = Math.max(-127, Math.min(127, Math.round(normals[i * 3] * 127)))
    qNorm[i * 4 + 1] = Math.max(-127, Math.min(127, Math.round(normals[i * 3 + 1] * 127)))
    qNorm[i * 4 + 2] = Math.max(-127, Math.min(127, Math.round(normals[i * 3 + 2] * 127)))
    qNorm[i * 4 + 3] = 0
  }

  const idxTyped = useUint16 ? new Uint16Array(indices) : new Uint32Array(indices)

  // Pack BIN buffer with 4-byte alignment
  const pad4 = (n) => (n + 3) & ~3
  const posBytes = Buffer.from(qPos.buffer, qPos.byteOffset, qPos.byteLength)
  const normBytes = Buffer.from(qNorm.buffer, qNorm.byteOffset, qNorm.byteLength)
  const idxBytes = Buffer.from(idxTyped.buffer, idxTyped.byteOffset, idxTyped.byteLength)

  // Positions need 4-byte stride alignment if component is int16 VEC3 (6 bytes -> pad to 8 bytes per vertex for KHR_mesh_quantization spec!)
  const qPosPadded = new Int16Array(vertCount * 4)
  for (let i = 0; i < vertCount; i++) {
    qPosPadded[i * 4] = qPos[i * 3]
    qPosPadded[i * 4 + 1] = qPos[i * 3 + 1]
    qPosPadded[i * 4 + 2] = qPos[i * 3 + 2]
    qPosPadded[i * 4 + 3] = 0
  }
  const posPaddedBytes = Buffer.from(qPosPadded.buffer, qPosPadded.byteOffset, qPosPadded.byteLength)
  void posBytes

  const posOff = 0
  const normOff = pad4(posOff + posPaddedBytes.length)
  const idxOff = pad4(normOff + normBytes.length)
  const binTotal = pad4(idxOff + idxBytes.length)

  const binBuf = Buffer.alloc(binTotal)
  posPaddedBytes.copy(binBuf, posOff)
  normBytes.copy(binBuf, normOff)
  idxBytes.copy(binBuf, idxOff)

  const gltf = {
    asset: { version: '2.0', generator: 'lexi-move-sign-axis-clay-pipeline' },
    extensionsUsed: ['KHR_mesh_quantization'],
    extensionsRequired: ['KHR_mesh_quantization'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      {
        name,
        mesh: 0,
        scale: [quantScale, quantScale, quantScale],
      },
    ],
    materials: [
      {
        name: 'StudioClay',
        pbrMetallicRoughness: {
          baseColorFactor: [0.95, 0.953, 0.949, 1.0],
          metallicFactor: 0.02,
          roughnessFactor: 0.78,
        },
      },
    ],
    meshes: [
      {
        name,
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1 },
            indices: 2,
            material: 0,
          },
        ],
      },
    ],
    buffers: [{ byteLength: binTotal }],
    bufferViews: [
      { buffer: 0, byteOffset: posOff, byteLength: posPaddedBytes.length, byteStride: 8, target: 34962 },
      { buffer: 0, byteOffset: normOff, byteLength: normBytes.length, byteStride: 4, target: 34962 },
      { buffer: 0, byteOffset: idxOff, byteLength: idxBytes.length, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5122, // SHORT
        normalized: true,
        count: vertCount,
        type: 'VEC3',
        min: pMin.map((v) => v / 32767),
        max: pMax.map((v) => v / 32767),
      },
      {
        bufferView: 1,
        componentType: 5120, // BYTE
        normalized: true,
        count: vertCount,
        type: 'VEC3',
      },
      {
        bufferView: 2,
        componentType: useUint16 ? 5123 : 5125,
        count: indices.length,
        type: 'SCALAR',
      },
    ],
  }

  const jsonStr = JSON.stringify(gltf)
  const jsonBufRaw = Buffer.from(jsonStr, 'utf8')
  const jsonPaddedLen = pad4(jsonBufRaw.length)
  const jsonBuf = Buffer.alloc(jsonPaddedLen, 0x20) // space-padded per GLB spec
  jsonBufRaw.copy(jsonBuf)

  const totalLen = 12 + 8 + jsonPaddedLen + 8 + binTotal
  const out = Buffer.alloc(totalLen)
  out.writeUInt32LE(0x46546c67, 0) // 'glTF'
  out.writeUInt32LE(2, 4) // version 2
  out.writeUInt32LE(totalLen, 8)
  out.writeUInt32LE(jsonPaddedLen, 12)
  out.writeUInt32LE(0x4e4f534a, 16) // 'JSON'
  jsonBuf.copy(out, 20)
  const binHeaderOff = 20 + jsonPaddedLen
  out.writeUInt32LE(binTotal, binHeaderOff)
  out.writeUInt32LE(0x004e4942, binHeaderOff + 4) // 'BIN\0'
  binBuf.copy(out, binHeaderOff + 8)

  fs.writeFileSync(outPath, out)
  return out.length
}

/* -------------------------------------------------------------------------- */
/*  4. Process All Curated Models                                             */
/* -------------------------------------------------------------------------- */

const JOBS = [
  {
    id: 'porsche-911',
    file: 'porsche-911.glb',
    type: 'glb',
    skipMaterials: ['material_0', '930_stickers', 'coat', '930_lights_refraction'],
    targetTris: 26000,
    rotDeg: [0, 0, 0],
    preserveHardEdges: true,
  },
  {
    id: 'chess-set',
    file: 'chess-set.glb',
    type: 'glb',
    skipMaterials: [],
    targetTris: 20000,
    rotDeg: [0, 0, 0],
    preserveHardEdges: true,
  },
  {
    id: 'sheen-chair',
    file: 'sheen-chair.glb',
    type: 'glb',
    skipMaterials: ['label'],
    targetTris: 18000,
    rotDeg: [0, 0, 0],
    preserveHardEdges: false,
  },
  {
    id: 'antique-camera',
    file: 'antique-camera.glb',
    type: 'glb',
    skipMaterials: [],
    targetTris: 22000,
    rotDeg: [0, 0, 0],
    preserveHardEdges: true,
  },
  {
    id: 'sneaker',
    file: 'sneaker.glb',
    type: 'glb',
    skipMaterials: [],
    targetTris: 24000,
    rotDeg: [0, -25, 0],
    preserveHardEdges: false,
  },
  {
    id: 'chronograph',
    file: 'chronograph.glb',
    type: 'glb',
    skipMaterials: ['glass face'],
    targetTris: 22000,
    rotDeg: [0, 0, 0],
    preserveHardEdges: true,
  },
  {
    id: 'helmet',
    file: 'helmet.glb',
    type: 'glb',
    skipMaterials: [],
    targetTris: 18000,
    rotDeg: [0, 0, 0],
    preserveHardEdges: false,
  },
  {
    id: 'napoleon',
    file: 'napoleon/NAPOLEON_fix.OBJ',
    type: 'obj',
    targetTris: 22000,
    rotDeg: [-90, 0, 0],
    forceSmoothNormals: true,
  },
  {
    id: 'panther',
    file: 'panther/P.stl',
    type: 'stl',
    targetTris: 22000,
    rotDeg: [-90, 0, 0],
    forceSmoothNormals: true,
  },
]

for (const job of JOBS) {
  const fullPath = path.join(RAW_DIR, job.file)
  if (!fs.existsSync(fullPath)) {
    console.warn('Missing:', fullPath)
    continue
  }

  const raw =
    job.type === 'glb'
      ? loadGlbTriangles(fullPath, job.skipMaterials)
      : job.type === 'obj'
        ? loadObjTriangles(fullPath)
        : loadBinaryStlTriangles(fullPath)

  const inputTris = Math.round(raw.positions.length / 9)

  // Rotate upright, center, and normalize bounding sphere to radius 1.38
  const euler = new THREE.Euler(
    THREE.MathUtils.degToRad(job.rotDeg[0]),
    THREE.MathUtils.degToRad(job.rotDeg[1]),
    THREE.MathUtils.degToRad(job.rotDeg[2]),
    'XYZ',
  )
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(euler)
  const normRot = new THREE.Matrix3().getNormalMatrix(rotMat)
  const v = new THREE.Vector3()
  const box = new THREE.Box3()
  const vertCount = raw.positions.length / 3

  for (let i = 0; i < vertCount; i++) {
    v.set(raw.positions[i * 3], raw.positions[i * 3 + 1], raw.positions[i * 3 + 2])
    v.applyMatrix4(rotMat)
    raw.positions[i * 3] = v.x
    raw.positions[i * 3 + 1] = v.y
    raw.positions[i * 3 + 2] = v.z
    box.expandByPoint(v)
  }

  const center = new THREE.Vector3()
  box.getCenter(center)
  let maxR = 0
  for (let i = 0; i < vertCount; i++) {
    const dx = raw.positions[i * 3] - center.x
    const dy = raw.positions[i * 3 + 1] - center.y
    const dz = raw.positions[i * 3 + 2] - center.z
    const r = Math.hypot(dx, dy, dz)
    if (r > maxR) maxR = r
  }
  const scale = maxR > 1e-6 ? 1.38 / maxR : 1
  for (let i = 0; i < vertCount; i++) {
    raw.positions[i * 3] = (raw.positions[i * 3] - center.x) * scale
    raw.positions[i * 3 + 1] = (raw.positions[i * 3 + 1] - center.y) * scale
    raw.positions[i * 3 + 2] = (raw.positions[i * 3 + 2] - center.z) * scale
  }
  if (raw.normals && !job.forceSmoothNormals) {
    for (let i = 0; i < vertCount; i++) {
      v.set(raw.normals[i * 3], raw.normals[i * 3 + 1], raw.normals[i * 3 + 2])
      v.applyMatrix3(normRot).normalize()
      raw.normals[i * 3] = v.x
      raw.normals[i * 3 + 1] = v.y
      raw.normals[i * 3 + 2] = v.z
    }
  }

  const simplified = simplifyToTarget(
    raw.positions,
    job.forceSmoothNormals ? null : raw.normals,
    job.targetTris,
    job.preserveHardEdges,
  )

  const finalNormals =
    job.forceSmoothNormals || !simplified.normals
      ? computeSmoothNormals(simplified.positions, simplified.indices)
      : simplified.normals

  const outPath = path.join(OUT_DIR, `${job.id}.glb`)
  const outBytes = writePureClayGlb(
    outPath,
    job.id,
    simplified.positions,
    finalNormals,
    simplified.indices,
  )

  const size = new THREE.Vector3()
  box.getSize(size)
  const outTris = Math.round(simplified.indices.length / 3)
  console.log(
    `✓ ${job.id.padEnd(16)} | ${String(inputTris).padStart(7)} -> ${String(outTris).padStart(6)} tris | ${(outBytes / 1024).toFixed(1).padStart(6)} KB | aspect (${(size.x * scale).toFixed(2)}, ${(size.y * scale).toFixed(2)}, ${(size.z * scale).toFixed(2)})`,
  )
}
