// Ground cover: Neon's ferns, salal, grass tufts, rocks, stumps and logs (models/groundcover.glb).
// The valley is too big to hold every tuft, so it is cut into cells; each cell's plants are
// generated (seeded, so always the same) the first time the camera comes near, and instanced.
import * as THREE from "three"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"

export const COVER = ["Fern", "Salal", "GrassA", "GrassB", "RockA", "RockB", "RockC", "Stump", "Log"]
// How far each kind is drawn: tufts and ferns close by, rocks and logs further out.
const RANGE = [85, 85, 70, 70, 160, 260, 320, 220, 240]
const CELL = 32, REBUILD = 12

/**
 * @param {THREE.Scene} scene
 * @param {(cx: number, cz: number, cell: number) => Array<[number, number, number, number, number, number]>} fillCell
 *        cell corner → items [x, y, z, scale, rotation, kind]
 * @param {{ density?: number }} [opts]  density < 1 thins the tufts (software renderers)
 */
export function createGroundCover(scene, fillCell, opts = {}) {
  const density = opts.density ?? 1
  const shared = { uTime: { value: 0 } }
  const cells = new Map()
  const group = new THREE.Group()
  scene.add(group)
  const sets = COVER.map(() => [])

  function patch(material) {
    const m = material.clone()
    m.vertexColors = false
    m.alphaToCoverage = m.alphaTest > 0
    m.side = THREE.DoubleSide
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared)
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float wind;\nuniform float uTime;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          vec3 at = instanceMatrix[3].xyz;
          float ph = at.x * 0.31 + at.z * 0.27;
          float sway = wind * ( sin( uTime * 1.7 + ph ) * 0.08 + sin( uTime * 3.3 + ph * 1.9 ) * 0.03 );
          transformed.x += sway; transformed.z += sway * 0.6;`)
    }
    m.customProgramCacheKey = () => "cover"
    return m
  }

  const ready = new GLTFLoader().loadAsync(new URL("../models/groundcover.glb", import.meta.url).href).then((gltf) => {
    const mats = new Map()
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return
      const geo = o.geometry, col = geo.getAttribute("color")
      const w = new Float32Array(geo.attributes.position.count)
      if (col) for (let i = 0; i < w.length; i++) w[i] = col.getX(i)
      geo.setAttribute("wind", new THREE.BufferAttribute(w, 1))
      geo.deleteAttribute("color")
      let root = o
      while (root.parent && root.parent !== gltf.scene) root = root.parent
      const k = COVER.indexOf(root.name)
      if (k < 0) return
      if (!mats.has(o.material)) mats.set(o.material, patch(o.material))
      const cap = k < 4 ? 16000 : 2500
      const im = new THREE.InstancedMesh(geo, mats.get(o.material), cap)
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      im.castShadow = k >= 4
      im.receiveShadow = true
      im.count = 0
      im.frustumCulled = false
      group.add(im)
      sets[k].push(im)
    })
  })

  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)
  function cellItems(i, j) {
    const key = i * 100003 + j
    let list = cells.get(key)
    if (!list) {
      list = fillCell(i * CELL, j * CELL, CELL).filter((it) => it[5] >= 4 || density >= 1 || ((it[0] * 7.13 + it[2] * 3.71) % 1 + 1) % 1 < density)
      cells.set(key, list)
      if (cells.size > 4000) cells.delete(cells.keys().next().value)
    }
    return list
  }

  let cx = 1e9, cz = 1e9
  function rebuild(x, z) {
    cx = x; cz = z
    const n = COVER.map(() => 0), far = Math.max(...RANGE)
    const r = Math.ceil(far / CELL)
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL)
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      // Skip cells wholly outside the widest range.
      const dx = Math.max(0, Math.abs((i + 0.5) * CELL - x) - CELL / 2), dz = Math.max(0, Math.abs((j + 0.5) * CELL - z) - CELL / 2)
      if (dx * dx + dz * dz > far * far) continue
      for (const it of cellItems(i, j)) {
        const k = it[5], set = sets[k]
        if (!set.length || n[k] >= set[0].instanceMatrix.count) continue
        if ((it[0] - x) ** 2 + (it[2] - z) ** 2 > RANGE[k] ** 2) continue
        q.setFromAxisAngle(up, it[4])
        mtx.compose(pos.set(it[0], it[1], it[2]), q, scl.setScalar(it[3]))
        for (const im of set) im.setMatrixAt(n[k], mtx)
        n[k]++
      }
    }
    sets.forEach((set, k) => { for (const im of set) { im.count = n[k]; im.instanceMatrix.needsUpdate = true } })
  }

  return {
    ready, group,
    /** Call every frame with the camera position and the elapsed time. */
    update(camPos, time) {
      shared.uTime.value = time
      if (!sets[0].length && !sets[4].length) return
      if (Math.hypot(camPos.x - cx, camPos.z - cz) > REBUILD) rebuild(camPos.x, camPos.z)
    },
  }
}
