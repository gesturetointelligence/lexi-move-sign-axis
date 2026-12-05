import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export interface LibraryObjectSpec {
  id: string
  name: string
  category: string
  /** Optional static pure-clay GLB filename inside public/models/ */
  glbFile?: string
}

export const OBJECT_SPECS: LibraryObjectSpec[] = [
  { id: 'xyz-axis', name: 'XYZ Axis', category: 'Primitive' },
  { id: 'porsche-911', name: '1975 Porsche 911', category: 'Vehicle', glbFile: 'porsche-911.glb' },
  { id: 'chess-set', name: 'Chess Set', category: 'Game', glbFile: 'chess-set.glb' },
  { id: 'sheen-chair', name: 'Lounge Chair', category: 'Furniture', glbFile: 'sheen-chair.glb' },
  { id: 'napoleon', name: 'Napoleon Bust', category: '3D Scan', glbFile: 'napoleon.glb' },
  { id: 'antique-camera', name: 'Antique Camera', category: 'Optics', glbFile: 'antique-camera.glb' },
  { id: 'panther', name: 'Panther', category: '3D Scan', glbFile: 'panther.glb' },
  { id: 'sneaker', name: 'Sneaker', category: 'Footwear', glbFile: 'sneaker.glb' },
  { id: 'chronograph', name: 'Chronograph', category: 'Timepiece', glbFile: 'chronograph.glb' },
  { id: 'helmet', name: 'Flight Helmet', category: 'Sculpture', glbFile: 'helmet.glb' },
]

export interface BuiltLibraryItem {
  id: string
  name: string
  category: string
  meshGroup: THREE.Group
  ready: boolean
}

function createClayMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xf1f2f1,
    roughness: 0.82,
    metalness: 0.02,
    side: THREE.DoubleSide,
  })
}

/**
 * Procedural Lexi XYZ triad (instantaneous object #01, zero network latency).
 */
function buildXyzTriad(clay: THREE.MeshStandardMaterial): THREE.Group {
  const g = new THREE.Group()
  const r = 0.092
  const len = 1.62

  const corner = new THREE.Mesh(new THREE.SphereGeometry(r * 1.04, 28, 28), clay)
  g.add(corner)

  const makeArm = (dir: THREE.Vector3) => {
    const armGroup = new THREE.Group()
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 28), clay)
    cyl.position.y = len * 0.5
    const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 28), clay)
    cap.position.y = len
    armGroup.add(cyl, cap)
    armGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize())
    return armGroup
  }

  g.add(makeArm(new THREE.Vector3(0, 1, 0)))
  g.add(makeArm(new THREE.Vector3(-1, 0, 0)))
  g.add(makeArm(new THREE.Vector3(0, 0, 1)))

  const box = new THREE.Box3().setFromObject(g)
  const center = new THREE.Vector3()
  box.getCenter(center)
  g.position.sub(center)

  const wrapper = new THREE.Group()
  wrapper.add(g)
  const sphere = new THREE.Sphere()
  new THREE.Box3().setFromObject(wrapper).getBoundingSphere(sphere)
  if (sphere.radius > 1e-4) {
    wrapper.scale.setScalar(1.38 / sphere.radius)
  }
  return wrapper
}

/**
 * Creates the full 10-object clay library: XYZ Axis is ready synchronously, and all 9
 * stripped, simplified high-fidelity GLBs stream in parallel with unified studio clay shading.
 */
export function createClayObjectLibrary(onModelReady?: (index: number) => void): {
  items: BuiltLibraryItem[]
  dispose: () => void
} {
  const clay = createClayMaterial()
  const loader = new GLTFLoader()
  let disposed = false

  const baseUrl = import.meta.env.BASE_URL || '/'

  const items: BuiltLibraryItem[] = OBJECT_SPECS.map((spec, index) => {
    const holder = new THREE.Group()
    holder.name = spec.id
    holder.visible = false

    if (!spec.glbFile) {
      holder.add(buildXyzTriad(clay))
      return {
        id: spec.id,
        name: spec.name,
        category: spec.category,
        meshGroup: holder,
        ready: true,
      }
    }

    const item: BuiltLibraryItem = {
      id: spec.id,
      name: spec.name,
      category: spec.category,
      meshGroup: holder,
      ready: false,
    }

    const url = `${baseUrl}models/${spec.glbFile}`
    loader.load(
      url,
      (gltf) => {
        if (disposed) {
          gltf.scene.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.geometry.dispose()
            }
          })
          return
        }

        // Enforce pure zero-texture studio clay material on every mesh
        gltf.scene.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            if (Array.isArray(child.material)) {
              child.material.forEach((m) => m.dispose())
            } else if (child.material) {
              child.material.dispose()
            }
            child.material = clay
            child.castShadow = false
            child.receiveShadow = false
          }
        })

        holder.add(gltf.scene)
        item.ready = true
        onModelReady?.(index)
      },
      undefined,
      (err) => {
        console.warn(`Failed to load clay model ${spec.id}:`, err)
      },
    )

    return item
  })

  const dispose = () => {
    disposed = true
    for (const item of items) {
      item.meshGroup.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose()
        }
      })
    }
    clay.dispose()
  }

  return { items, dispose }
}
