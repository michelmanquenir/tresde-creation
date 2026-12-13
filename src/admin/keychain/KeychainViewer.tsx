import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { heightfieldMesh, type Model } from './engine'

// Vista 3D del llavero (se gira con el mouse o el dedo, rueda para acercar)
export default function KeychainViewer({ model }: { model: Model | null }) {
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<{
    renderer: THREE.WebGLRenderer
    scene: THREE.Scene
    camera: THREE.PerspectiveCamera
    controls: OrbitControls
    group: THREE.Group
    fitted: string
  } | null>(null)

  // Escena (una sola vez)
  useEffect(() => {
    const el = host.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    el.appendChild(renderer.domElement)

    const s = new THREE.Scene()
    s.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6))
    const sun = new THREE.DirectionalLight(0xffffff, 1.6)
    sun.position.set(-40, 60, 120)
    s.add(sun)
    const fill = new THREE.DirectionalLight(0xffffff, 0.5)
    fill.position.set(60, -40, 40)
    s.add(fill)

    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 5000)
    camera.up.set(0, 0, 1)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    const group = new THREE.Group()
    s.add(group)

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight
      renderer.setSize(w, h)
      camera.aspect = w / Math.max(1, h)
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()

    let frame = 0
    const loop = () => {
      controls.update()
      renderer.render(s, camera)
      frame = requestAnimationFrame(loop)
    }
    loop()
    scene.current = { renderer, scene: s, camera, controls, group, fitted: '' }
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
      controls.dispose()
      group.children.forEach((m) => (m as THREE.Mesh).geometry.dispose())
      renderer.dispose()
      el.removeChild(renderer.domElement)
      scene.current = null
    }
  }, [])

  // Piezas del modelo
  useEffect(() => {
    const sc = scene.current
    if (!sc) return
    sc.group.children.slice().forEach((child) => {
      const m = child as THREE.Mesh
      m.geometry.dispose()
      ;(m.material as THREE.Material).dispose()
      sc.group.remove(m)
    })
    if (!model) return
    for (const part of model.parts) {
      const mesh = heightfieldMesh(part.heights, model.cols, model.rows, model.cell, part.zOffset)
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3))
      geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1))
      const mat = new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.55, metalness: 0.05, flatShading: true })
      sc.group.add(new THREE.Mesh(geo, mat))
    }
    // Centrado en el origen
    sc.group.position.set(-model.size.x / 2, -model.size.y / 2, 0)

    // Encuadre: solo cuando cambia bastante el tamaño (para no mover la cámara en cada ajuste)
    const key = `${Math.round(model.size.x / 5)}x${Math.round(model.size.y / 5)}`
    if (sc.fitted !== key) {
      sc.fitted = key
      const r = Math.max(model.size.x, model.size.y) * 0.9 + 10
      sc.camera.position.set(r * 0.35, -r * 1.1, r * 1.25)
      sc.controls.target.set(0, 0, model.size.z / 2)
      sc.controls.update()
    }
  }, [model])

  return <div ref={host} className="kc-viewer" />
}
