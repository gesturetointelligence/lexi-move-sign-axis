import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export interface LibraryObjectSpec {
  id: string
  name: string
  category: string
  glbFile: string
}

export const OBJECT_SPECS: LibraryObjectSpec[] = [
  { id: 'xyz-axis', name: 'XYZ Axis', category: 'Primitive', glbFile: 'xyz-axis.glb' },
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
 * Loads all 10 stripped, pure-clay GLBs in parallel with unified studio clay shading.
 * Zero textures, zero decals—pure sculptural form.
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
