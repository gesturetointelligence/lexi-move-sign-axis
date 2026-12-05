import * as THREE from 'three'

export interface LibraryObjectSpec {
  id: string
  name: string
  category: string
  build: (clay: THREE.MeshStandardMaterial, recess: THREE.MeshStandardMaterial) => THREE.Group
}

function createMaterials() {
  const clay = new THREE.MeshStandardMaterial({
    color: 0xf2f3f2,
    roughness: 0.76,
    metalness: 0.02,
  })
  const recess = new THREE.MeshStandardMaterial({
    color: 0xd9dcd9,
    roughness: 0.84,
    metalness: 0.02,
  })
  return { clay, recess }
}

/**
 * Centers a built object group at (0, 0, 0) and scales it to a consistent
 * bounding sphere radius so swapping objects mid-rotation feels seamless.
 */
function normalizeGroup(group: THREE.Group, targetRadius = 1.38): THREE.Group {
  const box = new THREE.Box3().setFromObject(group)
  const center = new THREE.Vector3()
  box.getCenter(center)
  group.position.sub(center)

  const wrapper = new THREE.Group()
  wrapper.add(group)

  const centeredBox = new THREE.Box3().setFromObject(wrapper)
  const sphere = new THREE.Sphere()
  centeredBox.getBoundingSphere(sphere)

  if (sphere.radius > 1e-4) {
    const scale = targetRadius / sphere.radius
    wrapper.scale.setScalar(scale)
  }
  return wrapper
}

/**
 * 1. XYZ Axis Triad — the iconic three orthogonal rounded rods from the Lexi scamp.
 */
function buildXyzTriad(clay: THREE.MeshStandardMaterial): THREE.Group {
  const g = new THREE.Group()
  const r = 0.095
  const len = 1.6

  const corner = new THREE.Mesh(new THREE.SphereGeometry(r * 1.04, 24, 24), clay)
  g.add(corner)

  const makeArm = (dir: THREE.Vector3) => {
    const armGroup = new THREE.Group()
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 24), clay)
    cyl.position.y = len * 0.5
    const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 24), clay)
    cap.position.y = len
    armGroup.add(cyl, cap)
    armGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize())
    return armGroup
  }

  // Matches scamp orientation: +Y vertical, -X left horizontal, +Z forward depth
  g.add(makeArm(new THREE.Vector3(0, 1, 0)))
  g.add(makeArm(new THREE.Vector3(-1, 0, 0)))
  g.add(makeArm(new THREE.Vector3(0, 0, 1)))

  return g
}

/**
 * 2. Sculpted Molded Shell Chair — curved ergonomic shell + 4 slender splayed legs.
 */
function buildShellChair(clay: THREE.MeshStandardMaterial): THREE.Group {
  const g = new THREE.Group()

  // Parametric double-curved chair shell mesh (backrest -> lumbar curve -> seat -> front lip)
  const uSegs = 28 // across width
  const vSegs = 36 // along spine from top of backrest to front edge of seat
  const thickness = 0.036

  // Spine curve in YZ plane (Y up, +Z forward)
  const spine = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.38, -0.44), // top of backrest
    new THREE.Vector3(0, 0.92, -0.41), // mid backrest
    new THREE.Vector3(0, 0.52, -0.32), // lumbar curve
    new THREE.Vector3(0, 0.44, -0.02), // rear seat
    new THREE.Vector3(0, 0.44, 0.36),  // mid seat
    new THREE.Vector3(0, 0.37, 0.56),  // front waterfall lip
  ])

  const positions: number[] = []
  const indices: number[] = []

  const getShellPoint = (u: number, v: number, offset: number): THREE.Vector3 => {
    const pt = spine.getPoint(v)
    const tangent = spine.getTangent(v).normalize()
    // Normal in YZ plane pointing forward/upward into the sitter
    const normal = new THREE.Vector3(0, tangent.z, -tangent.y).normalize()

    // Width tapers cleanly toward top of backrest and rounds at ends
    const topTaper = v < 0.2 ? Math.sqrt(Math.max(0.08, v / 0.2)) : 1
    const frontTaper = v > 0.88 ? Math.sqrt(Math.max(0.15, (1 - v) / 0.12)) : 1
    const baseHalfWidth = (0.31 + 0.17 * Math.sin(v * Math.PI * 0.85)) * topTaper * frontTaper

    const x = (u * 2 - 1) * baseHalfWidth
    // Gentle ergonomic bucket cup across width
    const cup = (1 - Math.pow(u * 2 - 1, 2)) * -0.065 * Math.sin(v * Math.PI)

    return new THREE.Vector3(
      x,
      pt.y + normal.y * (cup + offset),
      pt.z + normal.z * (cup + offset),
    )
  }

  const stride = uSegs + 1
  const layerSize = stride * (vSegs + 1)

  // Front face (offset +thickness/2) and back face (offset -thickness/2)
  for (const side of [1, -1]) {
    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs
      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs
        const p = getShellPoint(u, v, side * thickness * 0.5)
        positions.push(p.x, p.y, p.z)
      }
    }
  }

  // Front & back quads
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * stride + iu
      const b = a + 1
      const c = (iv + 1) * stride + iu
      const d = c + 1
      indices.push(a, c, b, b, c, d)

      const a2 = layerSize + a
      const b2 = layerSize + b
      const c2 = layerSize + c
      const d2 = layerSize + d
      indices.push(a2, b2, c2, b2, d2, c2)
    }
  }

  // Stitch perimeter edges so shell is watertight
  const stitchEdge = (idxA: number, idxB: number) => {
    const a1 = idxA
    const b1 = idxB
    const a2 = layerSize + idxA
    const b2 = layerSize + idxB
    indices.push(a1, b1, a2, b1, b2, a2)
  }
  for (let iu = 0; iu < uSegs; iu++) {
    stitchEdge(iu, iu + 1) // top edge
    stitchEdge(vSegs * stride + iu + 1, vSegs * stride + iu) // front edge
  }
  for (let iv = 0; iv < vSegs; iv++) {
    stitchEdge((iv + 1) * stride, iv * stride) // left edge
    stitchEdge(iv * stride + uSegs, (iv + 1) * stride + uSegs) // right edge
  }

  const shellGeo = new THREE.BufferGeometry()
  shellGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  shellGeo.setIndex(indices)
  shellGeo.computeVertexNormals()

  const shellMesh = new THREE.Mesh(shellGeo, clay)
  g.add(shellMesh)

  // Under-seat mounting hub
  const hub = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.04, 0.36), clay)
  hub.position.set(0, 0.4, 0.06)
  g.add(hub)

  // 4 slender splayed tapered legs
  const legPairs: [THREE.Vector3, THREE.Vector3][] = [
    [new THREE.Vector3(-0.18, 0.4, 0.22), new THREE.Vector3(-0.34, -0.52, 0.44)],
    [new THREE.Vector3(0.18, 0.4, 0.22), new THREE.Vector3(0.34, -0.52, 0.44)],
    [new THREE.Vector3(-0.18, 0.4, -0.1), new THREE.Vector3(-0.35, -0.52, -0.38)],
    [new THREE.Vector3(0.18, 0.4, -0.1), new THREE.Vector3(0.35, -0.52, -0.38)],
  ]

  for (const [top, bottom] of legPairs) {
    const diff = new THREE.Vector3().subVectors(bottom, top)
    const legLen = diff.length()
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.015, legLen, 16), clay)
    leg.position.copy(top).addScaledVector(diff, 0.5)
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), diff.clone().normalize())
    g.add(leg)
  }

  return g
}

/**
 * 3. Sculptural 911 Coupe — fastback silhouette, whale-tail spoiler, wide fenders, antenna.
 */
function buildSportsCar(
  clay: THREE.MeshStandardMaterial,
  recess: THREE.MeshStandardMaterial,
): THREE.Group {
  const g = new THREE.Group()

  // Side profile extruded along width (X) for clean sculpted fastback silhouette
  const profile = new THREE.Shape()
  profile.moveTo(-1.32, 0.22) // front bumper bottom
  profile.lineTo(-1.35, 0.36) // front nose
  profile.quadraticCurveTo(-1.26, 0.54, -0.94, 0.56) // sloped hood
  profile.lineTo(-0.56, 0.59) // cowl
  profile.lineTo(-0.14, 0.93) // windshield
  profile.quadraticCurveTo(0.22, 0.96, 0.55, 0.85) // roofline
  profile.quadraticCurveTo(0.95, 0.7, 1.24, 0.55) // iconic fastback slope
  profile.lineTo(1.33, 0.48) // rear deck
  profile.lineTo(1.34, 0.24) // rear bumper
  profile.lineTo(1.18, 0.18) // lower valance
  profile.lineTo(-1.18, 0.18) // underbody
  profile.closePath()

  const bodyGeo = new THREE.ExtrudeGeometry(profile, {
    depth: 0.92,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.08,
    bevelSegments: 5,
    curveSegments: 20,
  })
  bodyGeo.center()
  // Extrude is along Z; rotate so car length is along Z (front -Z, rear +Z) and width along X
  bodyGeo.rotateY(-Math.PI / 2)
  const body = new THREE.Mesh(bodyGeo, clay)
  body.position.y = 0.42
  g.add(body)

  // Tapered upper cabin greenhouse
  const cabinProfile = new THREE.Shape()
  cabinProfile.moveTo(-0.52, 0.58)
  cabinProfile.lineTo(-0.13, 0.92)
  cabinProfile.quadraticCurveTo(0.22, 0.96, 0.53, 0.85)
  cabinProfile.quadraticCurveTo(0.86, 0.72, 1.05, 0.58)
  cabinProfile.closePath()

  const cabinGeo = new THREE.ExtrudeGeometry(cabinProfile, {
    depth: 0.74,
    bevelEnabled: true,
    bevelThickness: 0.07,
    bevelSize: 0.05,
    bevelSegments: 4,
  })
  cabinGeo.center()
  cabinGeo.rotateY(-Math.PI / 2)
  const cabin = new THREE.Mesh(cabinGeo, recess)
  cabin.position.set(0, 0.64, 0.18)
  g.add(cabin)

  // Wide flared rear haunches (signature 911 Turbo hips)
  for (const side of [-1, 1]) {
    const hip = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.72, 10, 18), clay)
    hip.rotation.x = Math.PI / 2
    hip.scale.set(0.75, 1, 0.85)
    hip.position.set(side * 0.49, 0.34, 0.62)
    g.add(hip)

    const frontFender = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.62, 10, 16), clay)
    frontFender.rotation.x = Math.PI / 2
    frontFender.scale.set(0.7, 1, 0.85)
    frontFender.position.set(side * 0.45, 0.35, -0.78)
    g.add(frontFender)

    // Iconic round frog-eye headlight pods
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.16, 20), clay)
    pod.rotation.x = Math.PI / 2.25
    pod.position.set(side * 0.41, 0.46, -1.16)
    g.add(pod)
  }

  // Iconic whale-tail rear spoiler
  const tailBase = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.07, 0.34), clay)
  tailBase.position.set(0, 0.63, 1.04)
  tailBase.rotation.x = -0.12
  g.add(tailBase)

  const tailLip = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.92, 8, 16), clay)
  tailLip.rotation.z = Math.PI / 2
  tailLip.position.set(0, 0.66, 1.2)
  g.add(tailLip)

  // Rear bumper & dual bumperettes + license plate recess + exhaust pipe
  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.14, 0.12), clay)
  rearBumper.position.set(0, 0.25, 1.37)
  g.add(rearBumper)

  for (const side of [-1, 1]) {
    const bumperette = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.14), clay)
    bumperette.position.set(side * 0.26, 0.25, 1.4)
    g.add(bumperette)
  }

  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.03), recess)
  plate.position.set(0, 0.25, 1.43)
  g.add(plate)

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.18, 16), recess)
  exhaust.rotation.x = Math.PI / 2
  exhaust.position.set(0.38, 0.13, 1.36)
  g.add(exhaust)

  // Side mirror & slender whip antenna (homage to frame_04!)
  const mirrorStem = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.03, 0.04), clay)
  mirrorStem.position.set(-0.55, 0.59, -0.35)
  const mirrorCap = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.07), clay)
  mirrorCap.position.set(-0.6, 0.61, -0.35)
  g.add(mirrorStem, mirrorCap)

  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.009, 0.72, 8), clay)
  antenna.position.set(-0.48, 0.85, -0.58)
  antenna.rotation.z = 0.04
  g.add(antenna)

  // 4 sculpted wheels
  const wheelCoords: [number, number, number][] = [
    [-0.51, 0.21, -0.78],
    [0.51, 0.21, -0.78],
    [-0.54, 0.22, 0.74],
    [0.54, 0.22, 0.74],
  ]
  for (const [wx, wy, wz] of wheelCoords) {
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.18, 24), clay)
    tire.rotation.z = Math.PI / 2
    tire.position.set(wx, wy, wz)
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.19, 20), recess)
    rim.rotation.z = Math.PI / 2
    rim.position.set(wx, wy, wz)
    g.add(tire, rim)
  }

  return g
}

/**
 * 4. Bauhaus Geometric Chessboard — beveled plinth + full sculptural chess set.
 */
function buildChessboard(
  clay: THREE.MeshStandardMaterial,
  recess: THREE.MeshStandardMaterial,
): THREE.Group {
  const g = new THREE.Group()
  const boardSize = 1.92
  const cell = (boardSize - 0.16) / 8

  const board = new THREE.Mesh(new THREE.BoxGeometry(boardSize, 0.09, boardSize), clay)
  g.add(board)

  // Subtle recessed playing surface
  const topInset = new THREE.Mesh(
    new THREE.BoxGeometry(boardSize - 0.12, 0.015, boardSize - 0.12),
    recess,
  )
  topInset.position.y = 0.045
  g.add(topInset)

  // Shared sculptural piece geometries inspired by frame_02 & frame_10
  const rookGeo = new THREE.BoxGeometry(cell * 0.74, cell * 0.88, cell * 0.74)
  const bishopGeo = new THREE.ConeGeometry(cell * 0.36, cell * 1.55, 20)
  const pawnSphereGeo = new THREE.SphereGeometry(cell * 0.32, 16, 16)
  const pawnBaseGeo = new THREE.CylinderGeometry(cell * 0.32, cell * 0.36, cell * 0.16, 16)

  // Lathed vase-like King & Queen silhouettes
  const royalPts = [
    new THREE.Vector2(0.0, 0),
    new THREE.Vector2(cell * 0.38, 0),
    new THREE.Vector2(cell * 0.36, cell * 0.35),
    new THREE.Vector2(cell * 0.22, cell * 0.72),
    new THREE.Vector2(cell * 0.15, cell * 1.15),
    new THREE.Vector2(cell * 0.28, cell * 1.32),
    new THREE.Vector2(cell * 0.24, cell * 1.38),
    new THREE.Vector2(0.0, cell * 1.38),
  ]
  const queenGeo = new THREE.LatheGeometry(royalPts, 20)
  const kingGeo = new THREE.LatheGeometry(
    royalPts.map((p) => new THREE.Vector2(p.x * 1.06, p.y * 1.15)),
    20,
  )

  // Curved volute Knight
  const knightShape = new THREE.Shape()
  knightShape.moveTo(-cell * 0.34, 0)
  knightShape.lineTo(cell * 0.34, 0)
  knightShape.quadraticCurveTo(cell * 0.36, cell * 0.95, 0, cell * 1.15)
  knightShape.quadraticCurveTo(-cell * 0.38, cell * 1.05, -cell * 0.3, cell * 0.55)
  knightShape.quadraticCurveTo(-cell * 0.1, cell * 0.48, -cell * 0.34, 0)
  const knightGeo = new THREE.ExtrudeGeometry(knightShape, {
    depth: cell * 0.42,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 3,
  })
  knightGeo.translate(0, 0, -cell * 0.21)

  const cellPos = (col: number, row: number): [number, number] => [
    (col - 3.5) * cell,
    (row - 3.5) * cell,
  ]

  const backRankOrder = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'] as const

  const addSide = (backRow: number, pawnRow: number, facing: number) => {
    const baseY = 0.052
    for (let col = 0; col < 8; col++) {
      // Pawn
      const [px, pz] = cellPos(col, pawnRow)
      const pBase = new THREE.Mesh(pawnBaseGeo, clay)
      pBase.position.set(px, baseY + cell * 0.08, pz)
      const pHead = new THREE.Mesh(pawnSphereGeo, clay)
      pHead.position.set(px, baseY + cell * 0.42, pz)
      g.add(pBase, pHead)

      // Back rank piece
      const [bx, bz] = cellPos(col, backRow)
      const kind = backRankOrder[col]
      let mesh: THREE.Mesh
      if (kind === 'R') {
        mesh = new THREE.Mesh(rookGeo, clay)
        mesh.position.set(bx, baseY + cell * 0.44, bz)
      } else if (kind === 'B') {
        mesh = new THREE.Mesh(bishopGeo, clay)
        mesh.position.set(bx, baseY + cell * 0.775, bz)
      } else if (kind === 'Q') {
        mesh = new THREE.Mesh(queenGeo, clay)
        mesh.position.set(bx, baseY, bz)
      } else if (kind === 'K') {
        mesh = new THREE.Mesh(kingGeo, clay)
        mesh.position.set(bx, baseY, bz)
      } else {
        mesh = new THREE.Mesh(knightGeo, clay)
        mesh.position.set(bx, baseY, bz)
        mesh.rotation.y = facing > 0 ? 0 : Math.PI
      }
      g.add(mesh)
    }
  }

  addSide(0, 1, 1)
  addSide(7, 6, -1)

  return g
}

/**
 * 5. Lexi Isometric 3D Mark — volumetric sculpture of Lexi's 8-sphere logomark.
 */
function buildLexiMark(clay: THREE.MeshStandardMaterial): THREE.Group {
  const g = new THREE.Group()
  const bigR = 0.25
  const smallR = 0.13
  const s = 0.56

  // Cube lattice vertices in 3D isometric arrangement
  const bigNodes: [number, number, number][] = [
    [-s, -s, s],
    [-s, s, s],
    [s, -s, s],
    [0, 0, 0],
  ]
  const smallNodes: [number, number, number][] = [
    [0, s * 1.15, -s * 0.6],
    [s, s, -s * 0.4],
    [s, -s, -s * 0.4],
    [-s, s, -s],
  ]

  const bigGeo = new THREE.SphereGeometry(bigR, 28, 28)
  const smallGeo = new THREE.SphereGeometry(smallR, 24, 24)

  for (const [x, y, z] of bigNodes) {
    const m = new THREE.Mesh(bigGeo, clay)
    m.position.set(x, y, z)
    g.add(m)
  }
  for (const [x, y, z] of smallNodes) {
    const m = new THREE.Mesh(smallGeo, clay)
    m.position.set(x, y, z)
    g.add(m)
  }

  // Slender structural rods tying the 3D mark together into one unified sculpture
  const allEdges: [[number, number, number], [number, number, number]][] = [
    [bigNodes[0], bigNodes[1]],
    [bigNodes[0], bigNodes[2]],
    [bigNodes[0], bigNodes[3]],
    [bigNodes[3], smallNodes[0]],
    [bigNodes[3], smallNodes[1]],
    [smallNodes[1], smallNodes[2]],
    [smallNodes[0], smallNodes[1]],
    [bigNodes[1], smallNodes[3]],
  ]
  for (const [a, b] of allEdges) {
    const va = new THREE.Vector3(...a)
    const vb = new THREE.Vector3(...b)
    const diff = new THREE.Vector3().subVectors(vb, va)
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, diff.length(), 14),
      clay,
    )
    rod.position.copy(va).addScaledVector(diff, 0.5)
    rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.clone().normalize())
    g.add(rod)
  }

  return g
}

/**
 * 6. Minimalist Rangefinder Camera — Leica-inspired architectural body & stepped lens.
 */
function buildRangefinder(
  clay: THREE.MeshStandardMaterial,
  recess: THREE.MeshStandardMaterial,
): THREE.Group {
  const g = new THREE.Group()

  // Rounded stadium body
  const bodyShape = new THREE.Shape()
  const w = 0.85
  const d = 0.24
  bodyShape.absarc(-w + d, 0, d, Math.PI * 0.5, Math.PI * 1.5, false)
  bodyShape.absarc(w - d, 0, d, -Math.PI * 0.5, Math.PI * 0.5, false)
  bodyShape.closePath()

  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 0.96,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.035,
    bevelSegments: 4,
    curveSegments: 24,
  })
  bodyGeo.center()
  bodyGeo.rotateX(Math.PI / 2)
  const body = new THREE.Mesh(bodyGeo, clay)
  g.add(body)

  // Stepped lens barrel (+Z front)
  const mount = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.14, 32), clay)
  mount.rotation.x = Math.PI / 2
  mount.position.set(0.04, -0.04, 0.29)
  g.add(mount)

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.33, 0.34, 32), clay)
  barrel.rotation.x = Math.PI / 2
  barrel.position.set(0.04, -0.04, 0.46)
  g.add(barrel)

  const focusRing = new THREE.Mesh(new THREE.CylinderGeometry(0.335, 0.335, 0.11, 32), recess)
  focusRing.rotation.x = Math.PI / 2
  focusRing.position.set(0.04, -0.04, 0.44)
  g.add(focusRing)

  const frontRing = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.04, 16, 32), clay)
  frontRing.position.set(0.04, -0.04, 0.63)
  g.add(frontRing)

  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 28), recess)
  glass.rotation.x = Math.PI / 2
  glass.position.set(0.04, -0.04, 0.6)
  g.add(glass)

  // Top plate dials & viewfinder windows
  const shutterDial = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.09, 24), clay)
  shutterDial.position.set(-0.46, 0.56, 0.0)
  const shutterBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.08, 16), clay)
  shutterBtn.position.set(-0.46, 0.63, 0.0)

  const rewindCrank = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.11, 24), clay)
  rewindCrank.position.set(0.54, 0.57, 0.0)

  const hotShoe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.22), recess)
  hotShoe.position.set(0.04, 0.54, 0.0)

  const vf1 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.15, 0.04), recess)
  vf1.position.set(-0.45, 0.34, 0.27)
  const vf2 = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.04), recess)
  vf2.position.set(-0.18, 0.34, 0.27)

  g.add(shutterDial, shutterBtn, rewindCrank, hotShoe, vf1, vf2)

  return g
}

/**
 * 7. Architectural Bauhaus Mushroom Lamp — pure continuous lathed form.
 */
function buildStudioLamp(
  clay: THREE.MeshStandardMaterial,
  recess: THREE.MeshStandardMaterial,
): THREE.Group {
  const g = new THREE.Group()

  // Base + flared trumpet stem
  const stemPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.46, 0.0),
    new THREE.Vector2(0.46, 0.07),
    new THREE.Vector2(0.32, 0.14),
    new THREE.Vector2(0.11, 0.36),
    new THREE.Vector2(0.085, 0.92),
    new THREE.Vector2(0.16, 1.06),
    new THREE.Vector2(0.0, 1.06),
  ]
  const stem = new THREE.Mesh(new THREE.LatheGeometry(stemPts, 40), clay)
  g.add(stem)

  // Sweeping dome shade
  const domePts: THREE.Vector2[] = []
  const steps = 28
  for (let i = 0; i <= steps; i++) {
    const t = i / steps // 0 top apex -> 1 rim
    const angle = t * Math.PI * 0.54
    const r = Math.sin(angle) * 0.78
    const y = 1.04 + Math.cos(angle) * 0.58
    domePts.push(new THREE.Vector2(Math.max(0.002, r), y))
  }
  // Inner thickness return
  domePts.push(new THREE.Vector2(0.74, 0.98))
  domePts.push(new THREE.Vector2(0.15, 1.04))

  const dome = new THREE.Mesh(new THREE.LatheGeometry(domePts, 48), clay)
  g.add(dome)

  // Subtle diffuser underside
  const diffuser = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 16), recess)
  diffuser.scale.set(1, 0.65, 1)
  diffuser.position.y = 1.06
  g.add(diffuser)

  return g
}

/**
 * 8. Over-Ear Studio Headphones — sculpted arc, yokes, oval earcups.
 */
function buildHeadphones(
  clay: THREE.MeshStandardMaterial,
  recess: THREE.MeshStandardMaterial,
): THREE.Group {
  const g = new THREE.Group()

  // Headband arc
  const bandPts: THREE.Vector3[] = []
  for (let i = 0; i <= 28; i++) {
    const t = i / 28
    const theta = Math.PI * 0.1 + t * Math.PI * 0.8
    bandPts.push(new THREE.Vector3(Math.cos(theta) * 0.78, Math.sin(theta) * 0.92, 0))
  }
  const bandCurve = new THREE.CatmullRomCurve3(bandPts)
  const bandGeo = new THREE.TubeGeometry(bandCurve, 40, 0.068, 16, false)
  bandGeo.scale(1, 1, 1.75)
  const band = new THREE.Mesh(bandGeo, clay)
  g.add(band)

  // Left and right earcups + yokes
  for (const side of [-1, 1]) {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.34, 14), clay)
    stem.position.set(side * 0.76, 0.14, 0)
    stem.rotation.z = side * -0.14
    g.add(stem)

    const cupGroup = new THREE.Group()
    cupGroup.position.set(side * 0.68, -0.18, 0)
    cupGroup.rotation.z = side * 0.12

    // Outer shell
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.32, 28, 24), clay)
    shell.scale.set(0.55, 1.18, 0.94)
    cupGroup.add(shell)

    // Plush toroidal earpad
    const pad = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.085, 18, 32), recess)
    pad.rotation.y = Math.PI / 2
    pad.scale.set(0.92, 1.18, 1)
    pad.position.x = -side * 0.13
    cupGroup.add(pad)

    g.add(cupGroup)
  }

  return g
}

/**
 * 9. Minimalist Espresso Cup & Saucer — continuous lathed ceramic silhouette.
 */
function buildEspressoCup(
  clay: THREE.MeshStandardMaterial,
  recess: THREE.MeshStandardMaterial,
): THREE.Group {
  const g = new THREE.Group()

  // Dished saucer
  const saucerPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.46, 0.0),
    new THREE.Vector2(0.62, 0.04),
    new THREE.Vector2(0.86, 0.13),
    new THREE.Vector2(0.85, 0.17),
    new THREE.Vector2(0.58, 0.09),
    new THREE.Vector2(0.34, 0.065),
    new THREE.Vector2(0.0, 0.065),
  ]
  const saucer = new THREE.Mesh(new THREE.LatheGeometry(saucerPts, 48), clay)
  g.add(saucer)

  // Thick-walled ceramic cup (outer + inner cavity)
  const cupPts = [
    new THREE.Vector2(0.0, 0.07),
    new THREE.Vector2(0.32, 0.07),
    new THREE.Vector2(0.44, 0.22),
    new THREE.Vector2(0.52, 0.58),
    new THREE.Vector2(0.54, 0.86),
    new THREE.Vector2(0.51, 0.9),
    new THREE.Vector2(0.46, 0.86),
    new THREE.Vector2(0.43, 0.56),
    new THREE.Vector2(0.34, 0.22),
    new THREE.Vector2(0.0, 0.16),
  ]
  const cup = new THREE.Mesh(new THREE.LatheGeometry(cupPts, 48), clay)
  g.add(cup)

  // Subtle recessed inner espresso surface
  const surface = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.02, 32), recess)
  surface.position.y = 0.66
  g.add(surface)

  // Sweeping loop handle
  const handleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.49, 0.74, 0),
    new THREE.Vector3(0.76, 0.72, 0),
    new THREE.Vector3(0.82, 0.5, 0),
    new THREE.Vector3(0.68, 0.3, 0),
    new THREE.Vector3(0.42, 0.27, 0),
  ])
  const handle = new THREE.Mesh(
    new THREE.TubeGeometry(handleCurve, 28, 0.052, 14, false),
    clay,
  )
  g.add(handle)

  return g
}

export const OBJECT_SPECS: LibraryObjectSpec[] = [
  { id: 'xyz-axis', name: 'XYZ Axis', category: 'Primitive', build: (c) => buildXyzTriad(c) },
  { id: 'shell-chair', name: 'Shell Chair', category: 'Furniture', build: (c) => buildShellChair(c) },
  { id: '911-coupe', name: '911 Coupe', category: 'Vehicle', build: buildSportsCar },
  { id: 'chessboard', name: 'Chessboard', category: 'Game', build: buildChessboard },
  { id: 'lexi-mark', name: 'Lexi Mark', category: 'Identity', build: (c) => buildLexiMark(c) },
  { id: 'rangefinder', name: 'Rangefinder', category: 'Optics', build: buildRangefinder },
  { id: 'studio-lamp', name: 'Studio Lamp', category: 'Lighting', build: buildStudioLamp },
  { id: 'headphones', name: 'Headphones', category: 'Audio', build: buildHeadphones },
  { id: 'espresso-cup', name: 'Espresso Cup', category: 'Vessel', build: buildEspressoCup },
]

export interface BuiltLibraryItem {
  id: string
  name: string
  category: string
  meshGroup: THREE.Group
}

export function buildObjectLibrary(): {
  items: BuiltLibraryItem[]
  dispose: () => void
} {
  const { clay, recess } = createMaterials()

  const items: BuiltLibraryItem[] = OBJECT_SPECS.map((spec) => {
    const raw = spec.build(clay, recess)
    const meshGroup = normalizeGroup(raw, 1.38)
    meshGroup.visible = false
    return {
      id: spec.id,
      name: spec.name,
      category: spec.category,
      meshGroup,
    }
  })

  const dispose = () => {
    for (const item of items) {
      item.meshGroup.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose()
        }
      })
    }
    clay.dispose()
    recess.dispose()
  }

  return { items, dispose }
}
