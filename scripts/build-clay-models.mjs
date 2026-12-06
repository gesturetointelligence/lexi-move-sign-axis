import fs from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'

const MESHOPT_PATH = process.env.MESHOPT_MODULE || 'meshoptimizer'

const { MeshoptSimplifier } = await import(MESHOPT_PATH)
await MeshoptSimplifier.ready
MeshoptSimplifier.useExperimentalFeatures = true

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

/**
 * Loads a GLB preserving exact original indexed mesh topology (no triangle soup explosion)
 * while stripping all textures, UVs, tangents, colors, and skipped materials.
 */
function loadGlbIndexed(filePath, skipMatNames = []) {
  const buf = fs.readFileSync(filePath)
  const jsonLen = buf.readUInt32LE(12)
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'))
  const binChunkStart = 20 + jsonLen
  const binLen = buf.readUInt32LE(binChunkStart)
  const binBuf = buf.subarray(binChunkStart + 8, binChunkStart + 8 + binLen)

  const skipSet = new Set(skipMatNames.map((s) => s.toLowerCase()))
  const sceneIdx = json.scene ?? 0
  const rootNodes = json.scenes?.[sceneIdx]?.nodes || []

  const allPos = []
  const allNorm = []
  const allIdx = []
  let vertexBase = 0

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

        const vCount = posRaw.length / 3
        const pArr = new Float32Array(vCount * 3)
        const nArr = new Float32Array(vCount * 3)
        const v = new THREE.Vector3()
        const n = new THREE.Vector3()

        for (let i = 0; i < vCount; i++) {
          v.set(posRaw[i * 3], posRaw[i * 3 + 1], posRaw[i * 3 + 2]).applyMatrix4(worldMat)
          pArr[i * 3] = v.x
          pArr[i * 3 + 1] = v.y
          pArr[i * 3 + 2] = v.z

          if (normRaw) {
            n.set(normRaw[i * 3], normRaw[i * 3 + 1], normRaw[i * 3 + 2])
              .applyMatrix3(normalMat)
              .normalize()
            if (!Number.isFinite(n.x)) n.set(0, 1, 0)
            nArr[i * 3] = n.x
            nArr[i * 3 + 1] = n.y
            nArr[i * 3 + 2] = n.z
          }
        }

        const triCount = idxRaw ? Math.floor(idxRaw.length / 3) : Math.floor(vCount / 3)
        const iArr = new Uint32Array(triCount * 3)
        for (let t = 0; t < triCount; t++) {
          const i0 = idxRaw ? idxRaw[t * 3] : t * 3
          const i1 = idxRaw ? idxRaw[t * 3 + 1] : t * 3 + 1
          const i2 = idxRaw ? idxRaw[t * 3 + 2] : t * 3 + 2
          if (det < 0) {
            iArr[t * 3] = vertexBase + i0
            iArr[t * 3 + 1] = vertexBase + i2
            iArr[t * 3 + 2] = vertexBase + i1
          } else {
            iArr[t * 3] = vertexBase + i0
            iArr[t * 3 + 1] = vertexBase + i1
            iArr[t * 3 + 2] = vertexBase + i2
          }
        }

        // If primitive had no normals, compute smooth normals locally
        if (!normRaw) {
          const localIdx = new Uint32Array(triCount * 3)
          for (let j = 0; j < localIdx.length; j++) localIdx[j] = iArr[j] - vertexBase
          const computed = computeSmoothNormals(pArr, localIdx)
          nArr.set(computed)
        }

        allPos.push(pArr)
        allNorm.push(nArr)
        allIdx.push(iArr)
        vertexBase += vCount
      }
    }

    for (const childIdx of node.children || []) {
      walk(childIdx, worldMat)
    }
  }

  const identity = new THREE.Matrix4()
  for (const rIdx of rootNodes) walk(rIdx, identity)

  const totalVerts = allPos.reduce((s, a) => s + a.length, 0)
  const totalIdx = allIdx.reduce((s, a) => s + a.length, 0)
  const positions = new Float32Array(totalVerts)
  const normals = new Float32Array(totalVerts)
  const indices = new Uint32Array(totalIdx)
  let vOff = 0
  let iOff = 0
  for (let i = 0; i < allPos.length; i++) {
    positions.set(allPos[i], vOff)
    normals.set(allNorm[i], vOff)
    vOff += allPos[i].length
    indices.set(allIdx[i], iOff)
    iOff += allIdx[i].length
  }
  return { positions, normals, indices }
}

function loadObjIndexed(filePath) {
  const text = fs.readFileSync(filePath, 'utf8')
  const verts = []
  const idx = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (line.startsWith('v ')) {
      const p = line.split(/\s+/)
      verts.push(parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3]))
    } else if (line.startsWith('f ')) {
      const p = line.split(/\s+/).slice(1)
      const face = []
      for (const tok of p) {
        const raw = parseInt(tok.split('/')[0], 10)
        face.push(raw < 0 ? verts.length / 3 + raw : raw - 1)
      }
      for (let k = 1; k + 1 < face.length; k++) {
        idx.push(face[0], face[k], face[k + 1])
      }
    }
  }
  return {
    positions: new Float32Array(verts),
    normals: null,
    indices: new Uint32Array(idx),
  }
}

function loadBinaryStlWelded(filePath) {
  const buf = fs.readFileSync(filePath)
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const triCount = dv.getUint32(80, true)
  const map = new Map()
  const pos = []
  const idx = new Uint32Array(triCount * 3)
  let offset = 84
  for (let t = 0; t < triCount; t++) {
    offset += 12 // skip facet normal
    for (let k = 0; k < 3; k++) {
      const x = dv.getFloat32(offset, true)
      const y = dv.getFloat32(offset + 4, true)
      const z = dv.getFloat32(offset + 8, true)
      offset += 12
      // Exact bit-level / 1e-5 key welding so topology stays 100% intact for QEM
      const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`
      let vi = map.get(key)
      if (vi === undefined) {
        vi = pos.length / 3
        map.set(key, vi)
        pos.push(x, y, z)
      }
      idx[t * 3 + k] = vi
    }
    offset += 2
  }
  return {
    positions: new Float32Array(pos),
    normals: null,
    indices: idx,
  }
}

/* -------------------------------------------------------------------------- */
/*  2. Seamless SDF-Filleted XYZ Axis Monolith (Zero Seams, Analytic Normals) */
/* -------------------------------------------------------------------------- */

function sdCapsule(px, py, pz, bx, by, bz, r) {
  // Capsule from (0,0,0) to (bx,by,bz)
  const bLenSq = bx * bx + by * by + bz * bz
  const h = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / bLenSq))
  const dx = px - bx * h
  const dy = py - by * h
  const dz = pz - bz * h
  return Math.hypot(dx, dy, dz) - r
}

function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * h * k * (1 / 6)
}

function sdfXyzAxis(x, y, z) {
  const r = 0.094
  const L = 1.62
  const k = 0.14 // continuous liquid-smooth architectural fillet radius
  const dy = sdCapsule(x, y, z, 0, L, 0, r)
  const dx = sdCapsule(x, y, z, -L, 0, 0, r)
  const dz = sdCapsule(x, y, z, 0, 0, L, r)
  return smin(smin(dy, dx, k), dz, k)
}

function sdfGrad(x, y, z) {
  const e = 0.0005
  const gx = sdfXyzAxis(x + e, y, z) - sdfXyzAxis(x - e, y, z)
  const gy = sdfXyzAxis(x, y + e, z) - sdfXyzAxis(x, y - e, z)
  const gz = sdfXyzAxis(x, y, z + e) - sdfXyzAxis(x, y, z - e)
  const l = Math.hypot(gx, gy, gz) || 1
  return [gx / l, gy / l, gz / l]
}

/**
 * Extracts a single watertight, C²-smooth filleted XYZ Axis monolith via Surface Nets
 * + Newton projection onto exact sdf(p) = 0 + analytic ∇SDF(p) vertex normals.
 */
function buildSeamlessXyzAxis() {
  const minX = -1.82, maxX = 0.24
  const minY = -0.24, maxY = 1.82
  const minZ = -0.24, maxZ = 1.82
  const N = 112
  const dx = (maxX - minX) / N
  const dy = (maxY - minY) / N
  const dz = (maxZ - minZ) / N
  const strideZ = 1
  const strideY = N + 1
  const strideX = (N + 1) * (N + 1)

  const grid = new Float32Array((N + 1) * (N + 1) * (N + 1))
  for (let ix = 0; ix <= N; ix++) {
    const x = minX + ix * dx
    for (let iy = 0; iy <= N; iy++) {
      const y = minY + iy * dy
      const base = ix * strideX + iy * strideY
      for (let iz = 0; iz <= N; iz++) {
        const z = minZ + iz * dz
        grid[base + iz] = sdfXyzAxis(x, y, z)
      }
    }
  }

  // Cell vertex index table for Surface Nets
  const cellVert = new Int32Array(N * N * N).fill(-1)
  const positions = []
  const normals = []

  const cornerOffsets = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ]
  const cubeEdges = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ]

  for (let ix = 0; ix < N; ix++) {
    for (let iy = 0; iy < N; iy++) {
      for (let iz = 0; iz < N; iz++) {
        let mask = 0
        const vals = new Float32Array(8)
        for (let c = 0; c < 8; c++) {
          const [ox, oy, oz] = cornerOffsets[c]
          const val = grid[(ix + ox) * strideX + (iy + oy) * strideY + (iz + oz) * strideZ]
          vals[c] = val
          if (val < 0) mask |= 1 << c
        }
        if (mask === 0 || mask === 255) continue

        // Average all zero-crossing points along sign-changing cube edges
        let px = 0, py = 0, pz = 0, cnt = 0
        for (const [a, b] of cubeEdges) {
          const va = vals[a], vb = vals[b]
          if ((va < 0) === (vb < 0)) continue
          const t = va / (va - vb)
          const [ax, ay, az] = cornerOffsets[a]
          const [bx, by, bz] = cornerOffsets[b]
          px += minX + (ix + ax + (bx - ax) * t) * dx
          py += minY + (iy + ay + (by - ay) * t) * dy
          pz += minZ + (iz + az + (bz - az) * t) * dz
          cnt++
        }
        if (cnt === 0) continue
        px /= cnt; py /= cnt; pz /= cnt

        // Project vertex strictly onto exact sdf(p) = 0 via 3 Newton steps
        for (let it = 0; it < 3; it++) {
          const d = sdfXyzAxis(px, py, pz)
          const [nx, ny, nz] = sdfGrad(px, py, pz)
          px -= d * nx
          py -= d * ny
          pz -= d * nz
        }
        const [nx, ny, nz] = sdfGrad(px, py, pz)

        const vid = positions.length / 3
        cellVert[(ix * N + iy) * N + iz] = vid
        positions.push(px, py, pz)
        normals.push(nx, ny, nz)
      }
    }
  }

  // Emit quads across every interior sign-changing grid edge
  const indices = []
  const getCV = (ix, iy, iz) => cellVert[(ix * N + iy) * N + iz]
  const pushQuad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return
    if (!flip) {
      indices.push(a, b, c, a, c, d)
    } else {
      indices.push(a, c, b, a, d, c)
    }
  }

  for (let ix = 1; ix < N; ix++) {
    for (let iy = 1; iy < N; iy++) {
      for (let iz = 1; iz < N; iz++) {
        const v0 = grid[ix * strideX + iy * strideY + iz]
        // X-aligned edge (ix, iy, iz) -> (ix+1, iy, iz)
        const vx = grid[(ix + 1) * strideX + iy * strideY + iz]
        if ((v0 < 0) !== (vx < 0)) {
          pushQuad(
            getCV(ix, iy - 1, iz - 1),
            getCV(ix, iy, iz - 1),
            getCV(ix, iy, iz),
            getCV(ix, iy - 1, iz),
            v0 < 0,
          )
        }
        // Y-aligned edge
        const vy = grid[ix * strideX + (iy + 1) * strideY + iz]
        if ((v0 < 0) !== (vy < 0)) {
          pushQuad(
            getCV(ix - 1, iy, iz - 1),
            getCV(ix - 1, iy, iz),
            getCV(ix, iy, iz),
            getCV(ix, iy, iz - 1),
            v0 < 0,
          )
        }
        // Z-aligned edge
        const vz = grid[ix * strideX + iy * strideY + (iz + 1)]
        if ((v0 < 0) !== (vz < 0)) {
          pushQuad(
            getCV(ix - 1, iy - 1, iz),
            getCV(ix, iy - 1, iz),
            getCV(ix, iy, iz),
            getCV(ix - 1, iy, iz),
            v0 < 0,
          )
        }
      }
    }
  }

  // Verify outward winding against analytic gradient on first triangle
  if (indices.length >= 3) {
    const i0 = indices[0] * 3, i1 = indices[1] * 3, i2 = indices[2] * 3
    const va = new THREE.Vector3(positions[i0], positions[i0 + 1], positions[i0 + 2])
    const vb = new THREE.Vector3(positions[i1], positions[i1 + 1], positions[i1 + 2])
    const vc = new THREE.Vector3(positions[i2], positions[i2 + 1], positions[i2 + 2])
    const fn = new THREE.Vector3().crossVectors(vb.sub(va), vc.sub(va))
    const gn = new THREE.Vector3(normals[i0], normals[i0 + 1], normals[i0 + 2])
    if (fn.dot(gn) < 0) {
      for (let i = 0; i < indices.length; i += 3) {
        const tmp = indices[i + 1]
        indices[i + 1] = indices[i + 2]
        indices[i + 2] = tmp
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
  }
}

/* -------------------------------------------------------------------------- */
/*  3. Topology-Preserving QEM Simplification + Compaction + Normals          */
/* -------------------------------------------------------------------------- */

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

function compactIndexedMesh(positions, normals, indices) {
  const vertCount = positions.length / 3
  const remap = new Int32Array(vertCount).fill(-1)
  const newPos = []
  const newNorm = normals ? [] : null
  const newIdx = new Uint32Array(indices.length)
  let nextId = 0

  for (let i = 0; i < indices.length; i++) {
    const old = indices[i]
    let mapped = remap[old]
    if (mapped === -1) {
      mapped = nextId++
      remap[old] = mapped
      newPos.push(positions[old * 3], positions[old * 3 + 1], positions[old * 3 + 2])
      if (newNorm) {
        newNorm.push(normals[old * 3], normals[old * 3 + 1], normals[old * 3 + 2])
      }
    }
    newIdx[i] = mapped
  }

  return {
    positions: new Float32Array(newPos),
    normals: newNorm ? new Float32Array(newNorm) : null,
    indices: newIdx,
  }
}

/**
 * Welds duplicate UV-seam vertices with identical position + nearly identical normal
 * so QEM simplification can collapse seamlessly across former texture seams
 * while keeping hard CAD creases sharp.
 */
function weldClean(positions, normals, indices, posTol = 1e-5, normBuckets = 16) {
  const inv = 1 / posTol
  const map = new Map()
  const outPos = []
  const outNorm = normals ? [] : null
  const vertCount = positions.length / 3
  const remap = new Uint32Array(vertCount)

  for (let i = 0; i < vertCount; i++) {
    const x = positions[i * 3]
    const y = positions[i * 3 + 1]
    const z = positions[i * 3 + 2]
    let key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`
    if (normals) {
      const nx = Math.round(normals[i * 3] * normBuckets)
      const ny = Math.round(normals[i * 3 + 1] * normBuckets)
      const nz = Math.round(normals[i * 3 + 2] * normBuckets)
      key += `|${nx},${ny},${nz}`
    }
    let id = map.get(key)
    if (id === undefined) {
      id = outPos.length / 3
      map.set(key, id)
      outPos.push(x, y, z)
      if (outNorm) outNorm.push(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2])
    }
    remap[i] = id
  }

  const cleanIdx = []
  for (let i = 0; i < indices.length; i += 3) {
    const a = remap[indices[i]]
    const b = remap[indices[i + 1]]
    const c = remap[indices[i + 2]]
    if (a !== b && b !== c && a !== c) {
      cleanIdx.push(a, b, c)
    }
  }
  return {
    positions: new Float32Array(outPos),
    normals: outNorm ? new Float32Array(outNorm) : null,
    indices: new Uint32Array(cleanIdx),
  }
}

function simplifyQem(positions, normals, indices, targetTris, targetError = 0.004, lockBorder = true) {
  const currentTris = indices.length / 3
  if (currentTris <= targetTris * 1.05) {
    return compactIndexedMesh(positions, normals, indices)
  }

  const targetIndexCount = Math.max(300, Math.floor(targetTris) * 3)
  const flags = lockBorder ? ['LockBorder'] : []

  let simplifiedIdx
  if (normals && MeshoptSimplifier.simplifyWithAttributes) {
    const [dest] = MeshoptSimplifier.simplifyWithAttributes(
      indices,
      positions,
      3,
      normals,
      3,
      [0.35, 0.35, 0.35],
      null,
      targetIndexCount,
      targetError,
      flags,
    )
    simplifiedIdx = dest
  } else {
    const [dest] = MeshoptSimplifier.simplify(
      indices,
      positions,
      3,
      targetIndexCount,
      targetError,
      flags,
    )
    simplifiedIdx = dest
  }

  return compactIndexedMesh(positions, normals, simplifiedIdx)
}

/* -------------------------------------------------------------------------- */
/*  4. Pure Matte Clay Quantized GLB Writer (Zero Textures, Native GLTFLoader)*/
/* -------------------------------------------------------------------------- */

function writePureClayGlb(outPath, name, positions, normals, indices) {
  const vertCount = positions.length / 3
  const useUint16 = vertCount <= 65535

  let maxAbs = 0
  for (let i = 0; i < positions.length; i++) {
    const a = Math.abs(positions[i])
    if (a > maxAbs) maxAbs = a
  }
  const quantScale = maxAbs > 1e-6 ? maxAbs : 1

  const qPosPadded = new Int16Array(vertCount * 4)
  const pMin = [32767, 32767, 32767]
  const pMax = [-32767, -32767, -32767]
  for (let i = 0; i < vertCount; i++) {
    for (let c = 0; c < 3; c++) {
      const q = Math.max(-32767, Math.min(32767, Math.round((positions[i * 3 + c] / quantScale) * 32767)))
      qPosPadded[i * 4 + c] = q
      if (q < pMin[c]) pMin[c] = q
      if (q > pMax[c]) pMax[c] = q
    }
    qPosPadded[i * 4 + 3] = 0
  }

  // Signed int8 normalized normals (stride 4)
  const qNorm = new Int8Array(vertCount * 4)
  for (let i = 0; i < vertCount; i++) {
    qNorm[i * 4] = Math.max(-127, Math.min(127, Math.round(normals[i * 3] * 127)))
    qNorm[i * 4 + 1] = Math.max(-127, Math.min(127, Math.round(normals[i * 3 + 1] * 127)))
    qNorm[i * 4 + 2] = Math.max(-127, Math.min(127, Math.round(normals[i * 3 + 2] * 127)))
    qNorm[i * 4 + 3] = 0
  }

  const idxTyped = useUint16 ? new Uint16Array(indices) : new Uint32Array(indices)

  const pad4 = (n) => (n + 3) & ~3
  const posPaddedBytes = Buffer.from(qPosPadded.buffer, qPosPadded.byteOffset, qPosPadded.byteLength)
  const normBytes = Buffer.from(qNorm.buffer, qNorm.byteOffset, qNorm.byteLength)
  const idxBytes = Buffer.from(idxTyped.buffer, idxTyped.byteOffset, idxTyped.byteLength)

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
    nodes: [{ name, mesh: 0, scale: [quantScale, quantScale, quantScale] }],
    materials: [
      {
        name: 'StudioClay',
        pbrMetallicRoughness: {
          baseColorFactor: [0.945, 0.949, 0.945, 1.0],
          metallicFactor: 0.02,
          roughnessFactor: 0.82,
        },
      },
    ],
    meshes: [
      {
        name,
        primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }],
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
        componentType: 5122,
        normalized: true,
        count: vertCount,
        type: 'VEC3',
        min: pMin.map((v) => v / 32767),
        max: pMax.map((v) => v / 32767),
      },
      {
        bufferView: 1,
        componentType: 5120,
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

  const jsonBufRaw = Buffer.from(JSON.stringify(gltf), 'utf8')
  const jsonPaddedLen = pad4(jsonBufRaw.length)
  const jsonBuf = Buffer.alloc(jsonPaddedLen, 0x20)
  jsonBufRaw.copy(jsonBuf)

  const totalLen = 12 + 8 + jsonPaddedLen + 8 + binTotal
  const out = Buffer.alloc(totalLen)
  out.writeUInt32LE(0x46546c67, 0)
  out.writeUInt32LE(2, 4)
  out.writeUInt32LE(totalLen, 8)
  out.writeUInt32LE(jsonPaddedLen, 12)
  out.writeUInt32LE(0x4e4f534a, 16)
  jsonBuf.copy(out, 20)
  const binHeaderOff = 20 + jsonPaddedLen
  out.writeUInt32LE(binTotal, binHeaderOff)
  out.writeUInt32LE(0x004e4942, binHeaderOff + 4)
  binBuf.copy(out, binHeaderOff + 8)

  fs.writeFileSync(outPath, out)
  return out.length
}

/* -------------------------------------------------------------------------- */
/*  5. Normalize & Emit All 10 Curated Pure-Clay Models                       */
/* -------------------------------------------------------------------------- */

function normalizeAndRotate(positions, normals, rotDeg, targetRadius = 1.38) {
  const euler = new THREE.Euler(
    THREE.MathUtils.degToRad(rotDeg[0]),
    THREE.MathUtils.degToRad(rotDeg[1]),
    THREE.MathUtils.degToRad(rotDeg[2]),
    'YXZ',
  )
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(euler)
  const normRot = new THREE.Matrix3().getNormalMatrix(rotMat)
  const v = new THREE.Vector3()
  const box = new THREE.Box3()
  const vertCount = positions.length / 3

  for (let i = 0; i < vertCount; i++) {
    v.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]).applyMatrix4(rotMat)
    positions[i * 3] = v.x
    positions[i * 3 + 1] = v.y
    positions[i * 3 + 2] = v.z
    box.expandByPoint(v)
  }

  const center = new THREE.Vector3()
  box.getCenter(center)
  let maxR = 0
  for (let i = 0; i < vertCount; i++) {
    const r = Math.hypot(
      positions[i * 3] - center.x,
      positions[i * 3 + 1] - center.y,
      positions[i * 3 + 2] - center.z,
    )
    if (r > maxR) maxR = r
  }
  const scale = maxR > 1e-6 ? targetRadius / maxR : 1
  for (let i = 0; i < vertCount; i++) {
    positions[i * 3] = (positions[i * 3] - center.x) * scale
    positions[i * 3 + 1] = (positions[i * 3 + 1] - center.y) * scale
    positions[i * 3 + 2] = (positions[i * 3 + 2] - center.z) * scale
  }
  if (normals) {
    for (let i = 0; i < vertCount; i++) {
      v.set(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2])
        .applyMatrix3(normRot)
        .normalize()
      normals[i * 3] = v.x
      normals[i * 3 + 1] = v.y
      normals[i * 3 + 2] = v.z
    }
  }
  return { box, scale }
}

const JOBS = [
  {
    id: 'xyz-axis',
    type: 'sdf-xyz',
    targetTris: 16000,
    targetError: 0.001,
    rotDeg: [0, 0, 0],
    lockBorder: false,
  },
  {
    id: 'porsche-911',
    file: 'porsche-911.glb',
    type: 'glb',
    skipMaterials: ['material_0', '930_stickers', 'coat', '930_lights_refraction'],
    targetTris: 65000,
    targetError: 0.0025,
    rotDeg: [0, 0, 0],
    lockBorder: true,
  },
  {
    id: 'chess-set',
    file: 'chess-set.glb',
    type: 'glb',
    skipMaterials: [],
    targetTris: 20000, // already 13.6k -> lossless!
    targetError: 0.001,
    rotDeg: [0, 0, 0],
    lockBorder: true,
  },
  {
    id: 'sheen-chair',
    file: 'sheen-chair.glb',
    type: 'glb',
    skipMaterials: ['label'],
    targetTris: 40000, // keep 100% original crisp topology!
    targetError: 0.0015,
    rotDeg: [0, 0, 0],
    lockBorder: true,
  },
  {
    id: 'antique-camera',
    file: 'antique-camera.glb',
    type: 'glb',
    skipMaterials: [],
    targetTris: 25000, // already 20k -> lossless!
    targetError: 0.001,
    rotDeg: [0, 0, 0],
    lockBorder: true,
  },
  {
    id: 'sneaker',
    file: 'sneaker.glb',
    type: 'glb',
    skipMaterials: [],
    targetTris: 25000, // already 22.7k -> lossless!
    targetError: 0.001,
    rotDeg: [0, -25, 0],
    lockBorder: true,
  },
  {
    id: 'chronograph',
    file: 'chronograph.glb',
    type: 'glb',
    skipMaterials: ['glass face'],
    targetTris: 45000,
    targetError: 0.002,
    rotDeg: [0, 0, 0],
    lockBorder: true,
  },
  {
    id: 'helmet',
    file: 'helmet.glb',
    type: 'glb',
    skipMaterials: [],
    targetTris: 20000, // already 15.4k -> lossless!
    targetError: 0.001,
    rotDeg: [90, 0, 0],
    lockBorder: true,
  },
  {
    id: 'napoleon',
    file: 'napoleon/NAPOLEON_fix.OBJ',
    type: 'obj',
    targetTris: 28000,
    targetError: 0.008,
    rotDeg: [90, 75, 0],
    forceSmoothNormals: true,
    lockBorder: false,
  },
  {
    id: 'panther',
    file: 'panther/P.stl',
    type: 'stl',
    targetTris: 28000,
    targetError: 0.008,
    rotDeg: [-90, 0, 0],
    forceSmoothNormals: true,
    lockBorder: false,
  },
]

for (const job of JOBS) {
  let raw
  if (job.type === 'sdf-xyz') {
    raw = buildSeamlessXyzAxis()
  } else {
    const fullPath = path.join(RAW_DIR, job.file)
    if (!fs.existsSync(fullPath)) {
      console.warn('Missing:', fullPath)
      continue
    }
    raw =
      job.type === 'glb'
        ? loadGlbIndexed(fullPath, job.skipMaterials)
        : job.type === 'obj'
          ? loadObjIndexed(fullPath)
          : loadBinaryStlWelded(fullPath)
  }

  const inputTris = Math.round(raw.indices.length / 3)
  normalizeAndRotate(raw.positions, raw.normals, job.rotDeg)

  // Clean UV-seam weld (preserving sharp normal creases) before QEM simplification
  const welded =
    job.type === 'glb'
      ? weldClean(raw.positions, raw.normals, raw.indices, 1e-5, 16)
      : raw

  const simplified = simplifyQem(
    welded.positions,
    job.forceSmoothNormals ? null : welded.normals,
    welded.indices,
    job.targetTris,
    job.targetError,
    job.lockBorder,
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

  const outTris = Math.round(simplified.indices.length / 3)
  const outVerts = Math.round(simplified.positions.length / 3)
  console.log(
    `✓ ${job.id.padEnd(16)} | ${String(inputTris).padStart(7)} -> ${String(outTris).padStart(6)} tris (${String(outVerts).padStart(5)} verts) | ${(outBytes / 1024).toFixed(1).padStart(6)} KB`,
  )
}
