import * as THREE from "three"
import { Sky } from "three/addons/objects/Sky.js"
import { Timer } from "three/addons/misc/Timer.js"
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js"
import { RenderPass } from "three/addons/postprocessing/RenderPass.js"
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js"
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js"
import { OutputPass } from "three/addons/postprocessing/OutputPass.js"
import { setSurfaceQuality } from "./surfaces.js"
import { TOWNS, EDGES, REGION_KEY, STATION, SITES, siteAt, nearestRoad, DIST, buildWorld, groundAt, route, townAt, inRect, rng, clamp, lerp, smooth } from "./world.js"
import { createTruck, createTruckView, createTrailerView, disposeTrailerView, stepTruck, syncTruckView, attachTrailer, hullPoints, hitchOf, CARGO, TANK, LIGHT_MATS, TRUCKS, PAINTS, truckSpec } from "./truck.js"
import { createTraffic } from "./traffic.js"
import { createAudio } from "./audio.js"
import { setMaterialDebug, MATERIAL_DEBUG_NAMES } from "./truck-materials.js"
let matDebug = 0, cabPreset = 0
// Cab camera presets, offsets from the truck's eye point (x left, y up, z forward) and a view direction.
const CAB_PRESETS = [
  { name: "driver", at: [0, 0, 0], look: [0, -0.3, 1] },
  { name: "cluster", at: [-0.05, -0.12, 0.35], look: [0, -0.55, 1] },
  { name: "passenger", at: null, look: [0.85, -0.25, 0.55] },
  { name: "sleeper", at: null, look: [0, -0.1, 1] },
]
import { createHud, money, clock } from "./hud.js"
import { createClouds, createHorizonSampler, fogParams, fogSunDir, fogSunColor } from "./atmosphere.js"
import { PHOTO_SPOTS, loadChallenges, storeChallenges, goals } from "./challenges.js"
import { loadGarage, defaultGarage, storeGarage, createGarageScreen, IMG as TRUCK_IMG } from "./garage.js"
import { createShopScreen, PARTS, tuneOf, tuneEffects } from "./shop.js"
import { ACTIONS, loadBinds, resetBinds, held, hit, label, primary, codes, setSlot } from "./binds.js"

const SAVE_KEY = "cascade-haul-v1", FUEL_PRICE = 3.8 / 3.785,  /* $3.80 a US gallon */ REPAIR_PRICE = 35, TOW_PRICE = 400
const $ = (id) => document.getElementById(id)

// --- Renderer, scene, sky ------------------------------------------------------------

const renderer = new THREE.WebGLRenderer({ canvas: $("c"), antialias: true, powerPreference: "high-performance" })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.setSize(innerWidth, innerHeight)
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
renderer.toneMapping = THREE.ACESFilmicToneMapping

// The same kind of camera as the station walk: a little bloom, warm shadows,
// darkened corners and fine grain. The valley is still simple geometry.
// A software renderer (no graphics card, as in the automated tests) gets the cheap path.
const SOFTWARE = (() => {
  const gl = renderer.getContext(), ext = gl.getExtension("WEBGL_debug_renderer_info")
  return /swiftshader|llvmpipe|software/i.test(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "")
})()
// Multisampled, so edges and the cut-out branches of the trees stay smooth.
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth * renderer.getPixelRatio(), innerHeight * renderer.getPixelRatio(), { type: THREE.HalfFloatType, samples: SOFTWARE ? 0 : 4 }))
const filmPass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, time: { value: 0 } },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float time;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec2 lens = vUv * 2.0 - 1.0;
      float r2 = dot(lens, lens);
      vec2 ca = lens * r2 * 0.0014;
      vec3 col = vec3(texture2D(tDiffuse, vUv + ca).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - ca).b);
      float luma = dot(col, vec3(0.23, 0.69, 0.08));
      col = mix(vec3(luma), col, 0.96);
      col *= 1.0 - 0.07 * r2;
      float grain = hash(gl_FragCoord.xy + fract(time * 13.0) * 243.0) - 0.5;
      col += grain * (0.012 - luma * 0.006);
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`,
})
const bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.05, 0.35, 0.94)

const scene = new THREE.Scene()
scene.fog = new THREE.Fog(0x9aafc4, 400, 2600)
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.05, 6000)
composer.addPass(new RenderPass(scene, camera))
composer.addPass(bloomPass)
composer.addPass(filmPass)
composer.addPass(new OutputPass())

const sky = new Sky()
sky.scale.setScalar(5000)
scene.add(sky)
const SU = sky.material.uniforms
sky.material.fog = false
// A deeper, bluer sky: the stock one washes out to white under the film curve.
sky.material.fragmentShader = sky.material.fragmentShader.replace("gl_FragColor = vec4( retColor, 1.0 );",
  "retColor = max( mix( vec3( dot( retColor, vec3( 0.2126, 0.7152, 0.0722 ) ) ), retColor, 1.35 ), 0.0 ) * 0.78; gl_FragColor = vec4( retColor, 1.0 );")
SU.turbidity.value = 3.2; SU.rayleigh.value = 1.6; SU.mieCoefficient.value = 0.004; SU.mieDirectionalG.value = 0.82
// A drifting cloud deck, lit by the sun and dimmed with the sky.
const clouds = createClouds()
scene.add(clouds.dome)
const envScene = new THREE.Scene(), envSky = new THREE.Mesh(sky.geometry, sky.material)
envSky.scale.setScalar(50); envScene.add(envSky)
// The reflection sky also gets the cloud deck and a dark valley floor below the horizon, so chrome
// and paint mirror real clouds and a ground line instead of a plain gradient all round.
const envClouds = new THREE.Mesh(new THREE.SphereGeometry(20, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), clouds.dome.material)
const envGround = new THREE.Mesh(new THREE.SphereGeometry(20, 32, 12, 0, Math.PI * 2, Math.PI / 2 + 0.01, Math.PI / 2 - 0.01),
  new THREE.MeshBasicMaterial({ color: "#2f3a26", side: THREE.BackSide, fog: false }))
envClouds.visible = envGround.visible = false
envScene.add(envClouds, envGround)
const pmrem = new THREE.PMREMGenerator(renderer)
let envRT = null, envAt = -1e9
const horizon = createHorizonSampler(renderer, envScene)
const fogAway = new THREE.Color(0.6, 0.66, 0.74), fogToward = new THREE.Color(0.8, 0.8, 0.8)

const hemi = new THREE.HemisphereLight(0xc5d7ee, 0x3e4a2c, 0.45)
const sun = new THREE.DirectionalLight(0xffffff, 3)
sun.castShadow = true
// One big, sharp shadow map around the truck (5 cm per texel), snapped to its texel grid
// in updateSky so the edges don't crawl as you drive.
const SHADOW_MAP = 4096, SHADOW_HALF = 105
sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP)
Object.assign(sun.shadow.camera, { left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 1, far: 800 })
sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.05
scene.add(hemi, sun, sun.target)
const shadowRight = new THREE.Vector3(), shadowUp = new THREE.Vector3(), shadowFocus = new THREE.Vector3()

const stars = (() => {
  const r = rng(8), p = []
  for (let i = 0; i < 1600; i++) {
    const a = r() * Math.PI * 2, e = Math.asin(0.05 + r() * 0.95)
    p.push(Math.cos(a) * Math.cos(e) * 4000, Math.sin(e) * 4000, Math.sin(a) * Math.cos(e) * 4000)
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3))
  const m = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }))
  scene.add(m)
  return m
})()

setSurfaceQuality(SOFTWARE)
const world = buildWorld(scene, { software: SOFTWARE })
if (SOFTWARE) { world.water.reflectEvery = 8; sun.shadow.mapSize.set(2048, 2048) }
const traffic = createTraffic(scene, 28)
const audio = createAudio()
const hud = createHud(world)

// --- Game state ------------------------------------------------------------------------

function yardPose(ti) {
  const Y = TOWNS[ti].yard
  return { x: Y.cx + Y.ux * 4.5, z: Y.cz + Y.uz * 4.5, heading: Math.atan2(-Y.ux, -Y.uz) }
}

const state = { mode: "title", money: 2500, minutes: 8 * 60, deliveries: 0, lastTown: 0, home: 0, name: "", company: "", job: null, showMap: false, cam: 0, lowFuelWarned: false }
let groundMeshes = null, groundText = "", groundFrame = 0   // ground telemetry (see groundTele)
// Your truck and paint, chosen on the title screen and kept in this browser.
const PICK_KEY = "cascade-haul-truck"
const pick = (() => { try { return { id: "aero", paint: null, ...JSON.parse(localStorage.getItem(PICK_KEY)) } } catch { return { id: "aero", paint: null } } })()
// Your garage (js/garage.js): the trucks you own; the one you drive sets the pick.
let garage = loadGarage(TRUCKS, pick.id)
{ const e = garage.trucks[garage.driving]; Object.assign(pick, { id: e.id, paint: e.paint }) }
let truck, view = createTruckView(truckSpec(pick.id), pick.paint || truckSpec(pick.id).paint), trailerView = null
scene.add(view.group)

function chooseTruck(id, paint) {
  const spec = truckSpec(id)
  if (spec.id !== view.spec.id) {
    paint = paint || spec.paint
    scene.remove(view.group); view.dispose(); groundMeshes = null
    view = createTruckView(spec, paint)
    scene.add(view.group)
    if (envRT) view.setEnv(envRT.texture)
    const { x, z, heading, y } = truck
    truck = Object.assign(createTruck(x, z, heading, spec), { y })
  } else if (paint) view.setPaint(paint)
  Object.assign(pick, { id: spec.id, paint: paint || pick.paint || spec.paint })
  try { localStorage.setItem(PICK_KEY, JSON.stringify(pick)) } catch { /* ignore */ }
  renderPicker()
  if (typeof renderProfileTruck === "function") renderProfileTruck()
  if (truck) applyTune()
}
function renderPicker() {
  if (!$("truckList")) return
  $("truckList").innerHTML = TRUCKS.map((t) => `<button data-truck="${t.id}" class="${t.id === pick.id ? "on" : ""}"><b>${t.name}</b><span>${t.blurb}</span></button>`).join("")
  const cur = pick.paint || truckSpec(pick.id).paint
  $("paintList").innerHTML = PAINTS.map((c) => `<button data-paint="${c}" title="${c}" class="${c === cur ? "on" : ""}" style="background:${c}"></button>`).join("")
}

// --- Garage ---------------------------------------------------------------------------------
const keepStats = () => { const e = garage.trucks[garage.driving]; if (e && truck) Object.assign(e, { fuel: truck.fuel, damage: truck.damage, odo: truck.odo }) }
let garageFrom = "title"
const garageScreen = createGarageScreen($("garage"), garage, { TRUCKS, PAINTS, truckSpec }, {
  money: () => state.money, fmt: money, tank: TANK,
  spend: (n) => { state.money -= n; if (session) save(); refreshTitle() },
  home: () => { const t = TOWNS[state.home] || TOWNS[0]; return `${t.name}${t.state ? ", " + t.state : ""}` },
  swap(i) {
    if (state.job || truck.trailer) return "Finish your delivery first: you can't swap trucks with a trailer hooked up."
    keepStats()
    garage.driving = i
    const e = garage.trucks[i]
    chooseTruck(e.id, e.paint)
    Object.assign(truck, { fuel: e.fuel ?? TANK, damage: e.damage || 0, odo: e.odo || 0 })
    const home = state.home ?? 0, there = inRect(TOWNS[home].yard, truck.x, truck.z, 2)
    if (session && !there) { moveTo(home); state.lastTown = home }
    if (session) save()
    return null
  },
  repaint: (e) => chooseTruck(e.id, e.paint),
  changed: () => { storeGarage(garage); refreshTitle() },
  closed: () => { if (garageFrom === "drive") { state.mode = "drive"; keys.clear(); $("hud").hidden = false } },
})
const shopScreen = createShopScreen($("shop"), { TRUCKS, PAINTS, truckSpec, IMG: TRUCK_IMG }, {
  money: () => state.money, fmt: money, repairPrice: REPAIR_PRICE,
  spend: (n) => { state.money -= n; storeGarage(garage); save() },
  entry: () => garage.trucks[garage.driving], truck: () => truck,
  place: () => shopPlace,
  repaired() {
    if (state.job) { state.job.carried = (state.job.carried || 0) + Math.max(0, truck.damage - state.job.damage0); state.job.damage0 = 0 }
    truck.damage = 0; keepStats(); storeGarage(garage); save()
  },
  applied(e) { chooseTruck(e.id, e.paint); applyTune(); storeGarage(garage); save() },
  freeSpace: () => garage.trucks.length < garage.spaces,
  bought(e) {
    garage.trucks.push(e)
    if (truck.trailer) { storeGarage(garage); save(); return `${truckSpec(e.id).name} bought and taken to your garage in ${TOWNS[state.home ?? 0].name}.` }
    keepStats(); garage.driving = garage.trucks.length - 1
    chooseTruck(e.id, e.paint)
    Object.assign(truck, { fuel: e.fuel ?? TANK, damage: e.damage || 0, odo: e.odo || 0 })
    applyTune(); storeGarage(garage); save()
    return `${truckSpec(e.id).name} is yours: you're driving it now. Your old truck goes to your garage.`
  },
  closed: () => { state.mode = "drive"; keys.clear() },
})
let shopPlace = null
function openShop(c) {
  const t = c.ti >= 0 && c.atTownService ? TOWNS[c.ti] : null
  shopPlace = { name: t ? `${t.name} ${t.dealer ? "Truck Center" : "Truck Service"}` : "Truck stop workshop", dealer: !!(t && t.dealer), ti: t ? c.ti : 0, day: Math.floor(state.minutes / 1440) }
  keepStats(); state.mode = "shop"; keys.clear()
  shopScreen.open(); audio.chime([520])
}
function openGarage(from) {
  garageFrom = from
  if (from === "drive") { state.mode = "garage"; keys.clear() }
  garageScreen.open()
}
$("btnGarage").onclick = (e) => { e.stopPropagation(); openGarage("title") }

/** Upgrades of the truck you drive: physics multipliers, rim colour and cab extras. */
function applyTune() {
  const e = garage.trucks[garage.driving], tune = tuneOf(e)
  if (truck) truck.fx = tuneEffects(tune)
  view.setRim?.(PARTS.rims.items[tune.rims].color)
  view.setExtras?.(PARTS.freshener.items[tune.freshener].color, PARTS.pillow.items[tune.pillow].color)
}
function newTruck(ti) {
  const p = yardPose(ti)
  truck = createTruck(p.x, p.z, p.heading, view.spec)
  truck.y = groundAt(p.x, p.z).y
  applyTune()
}
newTruck(0)
renderPicker()

function loadSave() { try { return JSON.parse(localStorage.getItem(SAVE_KEY)) } catch { return null } }
function save() {
  keepStats(); storeGarage(garage)
  try {
    const j = state.job
    localStorage.setItem(SAVE_KEY, JSON.stringify({ awake: state.awake || 0, money: state.money, minutes: state.minutes, deliveries: state.deliveries, lastTown: state.lastTown, home: state.home, name: state.name, company: state.company,
      odo: truck.odo, fuel: truck.fuel, damage: truck.damage, pos: { x: truck.x, z: truck.z, heading: truck.heading },
      job: j && { from: j.from, to: j.to, cargo: j.cargo.name, dist: j.dist, pay: j.pay, due: j.due, damage0: j.damage0, carried: j.carried || 0, park: j.park || null } }))
  } catch { /* private mode: play without saving */ }
}

function setTrailer(cargo) {
  if (trailerView) { scene.remove(trailerView.group); disposeTrailerView(trailerView); trailerView = null }
  truck.trailer = null
  if (cargo) { attachTrailer(truck, cargo); trailerView = createTrailerView(cargo); scene.add(trailerView.group) }
}

function moveTo(ti) {
  const p = yardPose(ti), cargo = truck.trailer && truck.trailer.cargo
  Object.assign(truck, { x: p.x, z: p.z, heading: p.heading, speed: 0, steer: 0, wheel: 0 })
  truck.y = groundAt(p.x, p.z).y
  setTrailer(cargo)
  state.snapCam = true
}

// --- Jobs ---------------------------------------------------------------------------------

function makeJobs(from) {
  const r = rng(Math.floor(state.minutes / 60) * 131 + from * 37 + state.deliveries * 7)
  const dests = TOWNS.map((_, i) => i).filter((i) => i !== from)
  const jobs = []
  for (let k = 0; k < 4; k++) {
    const to = dests.splice(Math.floor(r() * dests.length), 1)[0]
    const cargo = CARGO[Math.floor(r() * CARGO.length)], dist = DIST[from][to]
    jobs.push({ from, to, cargo, dist,
      pay: Math.round(((400 + dist * 0.85) * cargo.rate) / 10) * 10,
      due: Math.ceil((state.minutes + (dist / 16) * 1.5 + 25) / 5) * 5 })
  }
  return jobs
}

function openJobs(ti) {
  state.mode = "jobs"
  const jobs = makeJobs(ti)
  state.offers = jobs
  hud.showJobs(TOWNS[ti], jobs, acceptJob, closeJobs)
  audio.chime([520])
}
function closeJobs() { hud.hideJobs(); state.mode = "drive" }

function acceptJob(j) {
  hud.hideJobs()
  state.job = { ...j, damage0: truck.damage }
  moveTo(j.from)
  setTrailer(j.cargo)
  state.mode = "drive"
  hud.toast(`<b>${j.cargo.name}</b> hitched. Deliver to <b>${TOWNS[j.to].name}</b> by ${clock(j.due)}`, 4500)
  audio.chime([440, 660])
  save()
}

// Parking at the destination: a screen to choose quick drop, straight in or reverse in (Enter).
const PARKS = [
  { id: "quick", name: "Quick drop", text: "Leave the trailer at the gate. No parking bonus.", bonus: 0 },
  { id: "straight", name: "Straight parking", text: "Drive forward into the bay beside the dock.", bonus: 0.05 },
  { id: "reverse", name: "Reverse parking", text: "Back the trailer into the loading dock. Counts toward Reverse pro.", bonus: 0.15 },
]
let parkSel = 2
function openPark() {
  state.mode = "park"
  const cur = PARKS.findIndex((p) => p.id === state.job.park)
  if (cur >= 0) parkSel = cur
  renderPark()
  $("parkUI").classList.add("show")
  audio.chime([520])
}
function renderPark() {
  const el = $("parkUI"), j = state.job
  el.innerHTML = `<h2>${TOWNS[j.to].depot}</h2><p class="sub">${j.cargo.name} · how do you want to park?</p>` +
    PARKS.map((p, i) => `<button class="job park-opt${i === parkSel ? " sel" : ""}" data-i="${i}"><span class="key">${i + 1}</span><span class="what"><b>${p.name}</b><br><small>${p.text}</small></span><span class="pay">${p.bonus ? `+${Math.round(p.bonus * 100)}%` : ""}</span></button>`).join("") +
    `<p class="park-hint">↑ ↓ to choose · <kbd>Enter</kbd> to confirm</p><button class="close">Esc · Back to driving</button>`
  el.querySelectorAll(".park-opt").forEach((b) => (b.onclick = () => choosePark(+b.dataset.i)))
  el.querySelector(".close").onclick = closePark
}
function closePark() { $("parkUI").classList.remove("show"); state.mode = "drive" }
function choosePark(i) {
  const p = PARKS[i]
  closePark()
  if (p.id === "quick") return deliver("quick")
  state.job.park = p.id; save()
  hud.toast(p.id === "reverse" ? "Back the whole trailer into the green dock bay, then press <kbd>Enter</kbd>" : "Drive nose first into the green bay, then press <kbd>Enter</kbd>", 4500)
}
function parkKey(code) {
  if (code === "Escape") return closePark()
  if (code === "ArrowUp" || code === "KeyW") { parkSel = (parkSel + PARKS.length - 1) % PARKS.length; renderPark() }
  if (code === "ArrowDown" || code === "KeyS") { parkSel = (parkSel + 1) % PARKS.length; renderPark() }
  if (/^Digit[1-3]$/.test(code)) { parkSel = +code.slice(5) - 1; renderPark() }
  if (code === "Enter" || code === "NumpadEnter") choosePark(parkSel)
}

function deliver(style) {
  const j = state.job, late = state.minutes > j.due
  const park = PARKS.find((p) => p.id === (style || j.park)) || PARKS[0], parkBonus = Math.round(j.pay * park.bonus)
  const dmg = clamp((j.carried || 0) + truck.damage - j.damage0, 0, 100) * (j.cargo.fragile ? 2 : 1)
  const latePen = late ? Math.round(j.pay * 0.3) : 0, dmgPen = Math.round(j.pay * Math.min(1, dmg / 100))
  const bonus = late ? 0 : Math.round(j.pay * 0.1), net = j.pay - latePen - dmgPen + bonus + parkBonus
  if (park.id !== "quick") { ch.parks = ch.parks || {}; ch.parks[park.id] = (ch.parks[park.id] || 0) + 1; storeChallenges(ch) }
  state.money += net; state.deliveries++; state.lastTown = j.to; state.job = null
  setTrailer(null)
  save()
  audio.chime([523, 659, 784, 1046], 0.1)
  hud.summary(`<h2>Delivered!</h2><p>${j.cargo.name} to ${TOWNS[j.to].name}</p>
    <table><tr><td>Freight pay</td><td>${money(j.pay)}</td></tr>
    ${bonus ? `<tr><td>On-time bonus</td><td>+${money(bonus)}</td></tr>` : ""}
    ${parkBonus ? `<tr><td>${park.name} bonus</td><td>+${money(parkBonus)}</td></tr>` : ""}
    ${latePen ? `<tr><td>Late</td><td>−${money(latePen)}</td></tr>` : ""}
    ${dmgPen ? `<tr><td>Cargo damage</td><td>−${money(dmgPen)}</td></tr>` : ""}
    <tr class="total"><td>You earned</td><td>${money(net)}</td></tr></table>
    <p class="sub">Delivery #${state.deliveries} · Balance ${money(state.money)}${park.id === "reverse" ? ` · Reverse parkings: ${ch.parks.reverse}` : ""}</p>`)
  checkGoals()
}

// --- Input --------------------------------------------------------------------------------

const keys = new Set()
const input = { throttle: 0, reverse: 0, steer: 0, handbrake: false }
let capture = null

loadBinds()
renderControlList()
renderKeyList()

addEventListener("keydown", (e) => {
  if (capture) {
    e.preventDefault()
    if (e.repeat) return
    if (e.code === "Escape" && capture.id !== "pause") { capture = null; renderKeyList(); return }
    setSlot(capture.id, capture.slot, e.code)
    capture = null
    renderKeyList()
    renderControlList()
    return
  }
  if (e.target.tagName === "INPUT") return   // typing your name or company
  if (!$("keys").hidden) {
    if (e.code === "Escape") closeKeys()
    return
  }
  if (e.repeat) return
  keys.add(e.code)
  if (state.mode === "title") return
  if (state.mode === "tour") { if (e.code === "Escape" || hit("tour", e.code)) endTour(); return }
  if (state.mode === "fuel") { if (e.code === "Escape") closePump(); return }
  if (state.mode === "shop") { if (e.code === "Escape") shopScreen.close(); return }
  if (state.mode === "park") { e.preventDefault(); parkKey(e.code); return }
  if (state.mode === "garage") { if (e.code === "Escape" || hit("garage", e.code)) $("garage").querySelector('[data-act="close"]')?.click(); return }
  if (state.mode === "jobs") {
    if (/^Digit[1-4]$/.test(e.code)) acceptJob(state.offers[+e.code.slice(5) - 1])
    if (e.code === "Escape" || hit("board", e.code)) closeJobs()
    return
  }
  if (hit("pause", e.code)) return togglePause()
  if (state.mode !== "drive") return
  if (hit("camera", e.code)) { state.cam = (state.cam + 1) % 3; orbitYaw = orbitPitch = 0; cabPreset = 0; hud.toast(["Chase camera", "Cab camera", "Top camera"][state.cam], 1200) }
  if (hit("map", e.code)) state.showMap = !state.showMap
  if (state.showMap && (e.code === "Equal" || e.code === "NumpadAdd")) hud.zoomMap(1.25)
  if (state.showMap && (e.code === "Minus" || e.code === "NumpadSubtract")) hud.zoomMap(0.8)
  if (hit("photo", e.code)) takePhoto()
  if (hit("tour", e.code)) startTour()
  if (hit("garage", e.code)) { const c = context(); if (c.atHome && c.slow) openGarage("drive"); else hud.toast(c.atHome ? "Stop the truck first" : `Your garage is in ${TOWNS[state.home ?? 0].name}`, 1600) }
  if (hit("horn", e.code)) audio.horn(true)
  if (e.code === "KeyT") $("tele").hidden = !$("tele").hidden   // vehicle-dynamics telemetry
  // Inspection: I cycles the material channel on every truck; O steps through the cab camera presets.
  if (e.code === "KeyI") { matDebug = (matDebug + 1) % MATERIAL_DEBUG_NAMES.length; setMaterialDebug(matDebug); hud.toast(`Material view: ${MATERIAL_DEBUG_NAMES[matDebug]}`, 1400) }
  if (e.code === "KeyO") { state.cam = 1; cabPreset = (cabPreset + 1) % CAB_PRESETS.length; orbitYaw = orbitPitch = 0; hud.toast(`Cab camera: ${CAB_PRESETS[cabPreset].name}`, 1400) }
  if (e.code === "Enter" || e.code === "NumpadEnter") { const c = context(); if (c.canDeliver) { if (c.slow) deliver(); else hud.toast("Stop the truck first", 1500) } }
  if (hit("board", e.code)) act("E")
  if (hit("fuel", e.code)) act("F")
  if (hit("repair", e.code)) act("R")
  if (e.code.startsWith("Arrow") || e.code === "Space" || e.code === "Tab") e.preventDefault()
})
addEventListener("keyup", (e) => { keys.delete(e.code); if (hit("horn", e.code)) audio.horn(false) })
addEventListener("blur", () => { keys.clear(); audio.horn(false) })

let orbitYaw = 0, orbitPitch = 0, zoom = 1, dragging = false, lastDrag = 0
let steerX = innerWidth * 0.5, mouseActive = false
$("c").addEventListener("pointerdown", (e) => {
  if (e.button !== 0 && e.button !== 2) return
  // With mouse steering on, the mouse is the wheel: only the right button looks around.
  if (MOUSE_STEER && state.mode === "drive" && e.button !== 2) return
  dragging = true
  $("c").setPointerCapture(e.pointerId)
})
$("c").addEventListener("pointerup", () => { dragging = false; lastDrag = performance.now() })
addEventListener("pointermove", (e) => {
  if (dragging) {
    orbitYaw -= e.movementX * 0.006
    orbitPitch = clamp(orbitPitch - e.movementY * 0.004, -0.6, 0.9)
    lastDrag = performance.now()
    return
  }
  if (state.mode === "drive") { if (Math.abs(e.clientX - steerX) > 2) mouseActive = true; steerX = e.clientX }
})
$("c").addEventListener("contextmenu", (e) => e.preventDefault())
addEventListener("wheel", (e) => { zoom = clamp(zoom * Math.exp(e.deltaY * 0.001), 0.55, 2.2) }, { passive: true })

// Steering: keyboard only, or the mouse as well (chosen in the title screen's Steering menu).
const STEER_KEY = "cascade-haul-steer"
let MOUSE_STEER = (() => { try { return localStorage.getItem(STEER_KEY) === "mouse" } catch { return false } })()
function readInput() {
  input.throttle = held("throttle", keys) ? 1 : 0
  input.reverse = held("reverse", keys) ? 1 : 0
  const keySteer = (held("left", keys) ? 1 : 0) - (held("right", keys) ? 1 : 0)
  // Cursor left of center steers left. The last thing you used wins: pressing a steering key
  // hands the wheel to the keyboard until the mouse moves again, so a cursor resting off-centre
  // never keeps pulling the truck to one side (which made one direction feel stronger).
  if (keySteer !== 0) mouseActive = false
  let mouse = 0
  if (MOUSE_STEER && mouseActive && state.mode === "drive") {
    // Linear: the wheel follows the cursor in a straight line from the centre to near the edges.
    const nx = (steerX / innerWidth) * 2 - 1, ax = Math.abs(nx), dead = 0.03
    if (ax > dead) mouse = -Math.sign(nx) * clamp((ax - dead) / 0.85, 0, 1)
  }
  input.steer = keySteer !== 0 ? keySteer : mouse
  input.handbrake = held("brake", keys)
}

// --- Context actions at depots and pumps -----------------------------------------------

function townContext() {
  const ti = townAt(truck.x, truck.z, 170), t = ti >= 0 ? TOWNS[ti] : null
  const slow = Math.abs(truck.speed) < 0.7
  const c = { ti, slow, inYard: false, atPump: false, canDeliver: false, atDest: false }
  if (!t) return c
  c.inYard = inRect(t.yard, truck.x, truck.z, 2)
  c.atHome = c.inYard && ti === (state.home ?? 0)
  return c
}
// Pumps: every town's fuel pad and every highway truck stop (same layout in its own frame).
const FUEL_SPOTS = [...TOWNS.map((t) => t.fuel), ...SITES.filter((S) => S.station).map((S) => S.station)]
function context() {
  const c = townContext()
  const site = siteAt(truck.x, truck.z, 1)
  c.site = site
  c.canRest = c.slow && site && (site.kind === "rest" || site.kind === "truckstop")
  const F = FUEL_SPOTS.find((R) => inRect(R, truck.x, truck.z, 1))
  c.atStation = !!F
  if (F) {
    // Next to a pump: in a lane beside one of the islands, under the canopy.
    const dx = truck.x - F.cx, dz = truck.z - F.cz, lx = dx * F.ux + dz * F.uz, lz = -dx * F.uz + dz * F.ux
    c.atPump = Math.abs(lx) < 8 && STATION.islands.some((iz) => Math.abs(lz - iz) > 0.9 && Math.abs(lz - iz) < 3.9)
    c.pumpNo = 1 + STATION.islands.findIndex((iz) => Math.abs(lz - iz) < 3.9) * 2 + (lx > 0 ? 1 : 0)
  }
  const ti = c.ti, t = ti >= 0 ? TOWNS[ti] : null
  c.atTownService = !!(t && inRect(t.service, truck.x, truck.z, 1))
  c.atService = c.atTownService || !!(site && site.kind === "truckstop")
  if (t && state.job && ti === state.job.to && truck.trailer) {
    c.atDest = true
    c.park = state.job.park
    if (c.park) {
      // Reverse: trailer nose toward town, tail at the dock. Straight: nose toward the warehouse.
      const B = c.park === "reverse" ? t.bay : t.bay2, dir = c.park === "reverse" ? -1 : 1
      const h = hitchOf(truck), gx = Math.sin(truck.trailer.heading), gz = Math.cos(truck.trailer.heading)
      const aligned = (gx * B.ux + gz * B.uz) * dir > 0.94
      c.canDeliver = aligned && inRect(B, h.x + gx * 0.9, h.z + gz * 0.9, 1) && inRect(B, h.x - gx * 15.2, h.z - gz * 15.2, 1)
    }
  }
  return c
}
function act(key) {
  const c = context()
  if (key === "F" && c.atStation && !c.atPump) return hud.toast("Pull up beside a pump", 1500)
  if (key === "E" && c.canRest && !c.inYard) return openRest(c.site)
  if (key === "R" && c.atService) return c.slow ? openShop(c) : hud.toast("Stop the truck first", 1500)
  const relevant = key === "E" ? c.canDeliver || c.inYard || c.atDest : key === "F" ? c.atPump : c.inYard
  if (!relevant) return
  if (!c.slow) return hud.toast("Stop the truck first", 1500)
  if (key === "E" && c.canDeliver) return deliver()
  if (key === "E" && c.inYard && !state.job) return openJobs(c.ti)
  if (key === "E" && c.atDest) return openPark()
  if (key === "F" && c.atPump) {
    if (TANK - truck.fuel < 1) return hud.toast("The tank is full", 1500)
    return openPump(c.pumpNo)
  }
  if (key === "R" && c.inYard && truck.damage >= 1) {
    const cost = Math.round(truck.damage) * REPAIR_PRICE
    if (state.job) { state.job.carried = (state.job.carried || 0) + Math.max(0, truck.damage - state.job.damage0); state.job.damage0 = 0 }
    truck.damage = 0
    state.money -= cost; save()
    return hud.toast(`Truck repaired for ${money(cost)}`)
  }
}
function prompts(c) {
  const p = []
  const k = (id, text) => (c.slow ? `<kbd>${primary(id)}</kbd> ${text}` : text)
  if (c.canDeliver) p.push(c.slow ? "<kbd>Enter</kbd> Deliver cargo" : "Deliver cargo")
  else if (c.atDest && !c.park) p.push(k("board", "Choose how to park"))
  else if (c.atDest) p.push(`${c.park === "reverse" ? "Back into the green dock bay" : "Drive into the green bay"} · ${k("board", "change")}`)
  else if (c.inYard && !state.job) p.push(k("board", "Freight board"))
  if (c.atHome) p.push(k("garage", "Your garage"))
  if (c.atService) p.push(k("repair", c.atTownService && TOWNS[c.ti].dealer ? "Truck Center · dealer & workshop" : "Workshop"))
  if (c.slow && (c.site || c.ti >= 0 || PHOTO_SPOTS.some((q) => q.e !== undefined && Math.hypot(truck.x - q.x, truck.z - q.z) < 80))) p.push(k("tour", "Video tour"))
  if (c.site && (c.site.kind === "rest" || c.site.kind === "truckstop")) p.push(c.slow ? k("board", "Sleep (8 h)") : "Stop to rest")
  if (c.atPump && truck.fuel < TANK - 1) p.push(k("fuel", `Pump ${c.pumpNo} · fill up`))
  else if (c.atStation && truck.fuel < TANK - 1) p.push("Pull up beside a pump")
  if (c.inYard && truck.damage >= 1) p.push(k("repair", `Repair (${money(Math.round(truck.damage) * REPAIR_PRICE)})`))
  if (!c.slow && p.length) p.push("<span class='dim'>stop to use</span>")
  return p.join("<span class='sep'></span>")
}

// --- Fuel pump ------------------------------------------------------------------------------------
// Stop at a pump, press F: the pump screen. Start pumping, stop when you like (or when the tank is full
// or your money runs out), then pay at the pump by card or inside.
const GAL = 3.785, PRICE_GAL = FUEL_PRICE * GAL
let pump = null
function openPump(no) {
  state.mode = "fuel"; keys.clear()
  pump = { no, gal: 0, running: false, paid: false, timer: 0, startFuel: truck.fuel }
  $("fuelUI").hidden = false
  renderPump()
}
function renderPump() {
  const p = pump, tankGal = TANK / GAL, nowGal = truck.fuel / GAL, cost = p.gal * PRICE_GAL
  const full = truck.fuel >= TANK - 0.5, broke = state.money - cost < PRICE_GAL * 0.5
  $("fuelUI").innerHTML = `<div class="card pump-card">
    <div class="pump-head"><b>Pump ${p.no}</b><span>Diesel · $${PRICE_GAL.toFixed(2)}/gal</span></div>
    <div class="pump-lcd"><div><small>Gallons</small><b>${p.gal.toFixed(3)}</b></div><div><small>Sale</small><b>$${cost.toFixed(2)}</b></div></div>
    <div class="pump-tank"><i style="width:${(nowGal / tankGal) * 100}%"></i><span>Tank ${nowGal.toFixed(0)} of ${tankGal.toFixed(0)} gal</span></div>
    ${p.paid ? `<p class="pump-msg">Paid $${cost.toFixed(2)}. Thank you, drive safe!</p><div class="buttons"><button class="primary" data-pump="close">Drive on</button></div>`
      : p.running ? `<p class="pump-msg">Pumping… ${full ? "tank full" : ""}</p><div class="buttons"><button data-pump="stop" class="primary">Stop pumping</button></div>`
      : p.gal > 0 ? `<p class="pump-msg">${full ? "The tank is full." : broke ? "That's all your money covers." : "Pump stopped."} Pay ${"$" + cost.toFixed(2)}:</p>
        <div class="buttons"><button class="primary" data-pump="card">Pay at the pump (card)</button><button data-pump="inside">Pay inside</button>${full || broke ? "" : `<button data-pump="start">Pump more</button>`}</div>`
      : `<p class="pump-msg">Lift the nozzle and start pumping. Balance: ${money(state.money)}.</p>
        <div class="buttons"><button class="primary" data-pump="start">Start pumping</button><button data-pump="close">Cancel</button></div>`}
  </div>`
}
function pumpTick() {
  const p = pump; if (!p || !p.running) return
  const step = Math.min(1.1, (TANK - truck.fuel) / GAL, (state.money - p.gal * PRICE_GAL) / PRICE_GAL)   // ~22 gal a second
  if (step <= 0.001) { p.running = false; clearInterval(p.timer); audio.chime([660, 880], 0.12); return renderPump() }
  p.gal += step; truck.fuel = Math.min(TANK, truck.fuel + step * GAL)
  renderPump()
}
$("fuelUI").addEventListener("click", (e) => {
  const b = e.target.closest("[data-pump]"); if (!b || !pump) return
  const a = b.dataset.pump, p = pump
  if (a === "start") { p.running = true; clearInterval(p.timer); p.timer = setInterval(pumpTick, 50) }
  if (a === "stop") { p.running = false; clearInterval(p.timer) }
  if (a === "card" || a === "inside") {
    const cost = Math.round(p.gal * PRICE_GAL * 100) / 100
    state.money -= cost; state.lowFuelWarned = false; p.paid = true; save()
    audio.chime([700, 700], 0.15)
    if (a === "inside") hud.toast("Paid at the counter inside", 1800)
  }
  if (a === "close") { closePump(); return }
  renderPump()
})
function closePump() {
  if (!pump) return
  clearInterval(pump.timer)
  if (pump.gal > 0 && !pump.paid) return renderPump()   // pay first
  pump = null; $("fuelUI").hidden = true; state.mode = "drive"; keys.clear()
}

// --- On the road: rest, weigh stations, tolls ---------------------------------------------------
// You may drive 11 hours, then you must sleep (8 h) at a rest area or truck stop.
const MAX_DRIVE = 11 * 60, TOLL_PER_AXLE = 6, BYPASS_FINE = 250, TIRED_FINE = 150
function openRest(site) {
  state.minutes += 8 * 60; state.awake = 0; state.tiredWarned = 0; save()
  audio.chime([520, 660, 780], 0.15)
  hud.toast(`You slept 8 hours at the ${site.kind === "rest" ? "rest area" : "truck stop"}. It's ${clock(state.minutes)}, day ${Math.floor(state.minutes / 1440) + 1}.`, 3500)
}
const weighOpen = () => (state.minutes % 1440) >= 360 && (state.minutes % 1440) < 1320
const weighedAt = {}   // site id → game minute you were weighed there
const weighed = (id) => weighedAt[id] != null && state.minutes - weighedAt[id] < 60
function grossWeight() {
  // Pounds: truck ~19,500; trailer ~14,500 empty plus up to ~45,000 of cargo.
  const t = truck.trailer, cargo = t ? Math.round((t.cargo.mass || 0.6) * 45000 / 100) * 100 : 0
  const truckLb = view.spec.id === "longhood" ? 18800 : 19600, trailerLb = t ? 14500 : 0, total = truckLb + trailerLb + cargo
  const steer = Math.round((t ? 11800 : 11000) / 100) * 100, drive = Math.round((total - steer) * (t ? 0.48 : 1) / 100) * 100
  return { total, steer, drive, tandem: t ? total - steer - drive : 0 }
}
let roadPrev = null   // last highway position, to catch toll and weigh-station crossings
function roadsideTick() {
  const c = context()
  // Weigh station: roll slowly across the scale.
  for (const S of SITES) {
    if (S.kind !== "weigh" || !S.scale || weighed(S.id)) continue
    if (inRect(S.scale, truck.x, truck.z) && Math.abs(truck.speed) < 3) {
      weighedAt[S.id] = state.minutes
      const w = grossWeight(), fmt = (n) => n.toLocaleString("en-US")
      audio.chime([880, 880], 0.12)
      hud.toast(`Scale: gross ${fmt(w.total)} lb · steer ${fmt(w.steer)} · drive ${fmt(w.drive)}${w.tandem ? " · trailer " + fmt(w.tandem) : ""} — under 80,000 lb, green light. Drive on.`, 5000)
    }
  }
  // Crossing points on the highway: toll plazas charge you, open weigh stations fine you if you skipped them.
  const r = nearestRoad(truck.x, truck.z, 14)
  if (r && r.d < 12 && !c.site) {
    if (roadPrev && roadPrev.e === r.e) for (const S of SITES) {
      if (S.e !== r.e || (roadPrev.s - S.s) * (r.s - S.s) > 0 || Math.abs(r.s - roadPrev.s) > 30) continue
      if (S.kind === "toll") {
        const axles = truck.trailer ? 5 : 3, fee = axles * TOLL_PER_AXLE
        state.money -= fee; save(); audio.chime([740, 990], 0.12)
        hud.toast(`Toll paid: ${money(fee)} (${axles} axles)`, 2600)
      }
      if (S.kind === "weigh" && weighOpen() && !weighed(S.id)) {
        state.money -= BYPASS_FINE; save()
        hud.toast(`You drove past an open weigh station. Fine: ${money(BYPASS_FINE)}`, 4000)
      }
    }
    roadPrev = { e: r.e, s: r.s }
  } else if (!r) roadPrev = null
  hud.markDriven(truck.x, truck.z)
  placeTick()
  if (c.site && c.slow && (c.site.kind === "rest" || c.site.kind === "truckstop") && !ch.visited[c.site.id]) { ch.visited[c.site.id] = 1; storeChallenges(ch) }
  goalTimer -= 1
  if (goalTimer <= 0) { goalTimer = 120; checkGoals() }
}
function fatigueTick(dtMin) {
  state.awake = (state.awake || 0) + dtMin
  const over = state.awake - MAX_DRIVE
  if (state.awake > MAX_DRIVE - 60 && !state.tiredWarned) { state.tiredWarned = 1; hud.toast("One hour of driving left: find a rest area (P) or truck stop on the map", 4500) }
  if (over > 0 && (state.tiredWarned || 0) < 2) { state.tiredWarned = 2; hud.toast("You've driven 11 hours. Rest now, or risk a fine", 4500) }
  if (over > 60 && Math.floor(over / 60) > (state.tiredFined || 0)) { state.tiredFined = Math.floor(over / 60); state.money -= TIRED_FINE; save(); hud.toast(`Driving too tired: ${money(TIRED_FINE)} fine`, 3500) }
  if (over <= 0) state.tiredFined = 0
}

// --- Photos and challenges ------------------------------------------------------------------------
const ch = loadChallenges()
let pendingPhoto = null, goalTimer = 60
hud.setPhotoSpots(PHOTO_SPOTS, (id) => !!ch.photos[id])
// Brown "scenic view" signs with a camera at the roadside spots.
{
  const tex = new THREE.CanvasTexture((() => { const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d")
    g.fillStyle = "#6b4226"; g.fillRect(0, 0, 128, 128); g.strokeStyle = "#fff"; g.lineWidth = 6; g.strokeRect(6, 6, 116, 116)
    g.fillStyle = "#fff"; g.fillRect(28, 46, 72, 46); g.fillRect(48, 36, 30, 12); g.fillStyle = "#6b4226"; g.beginPath(); g.arc(64, 69, 15, 0, 7); g.fill()
    g.fillStyle = "#fff"; g.beginPath(); g.arc(64, 69, 9, 0, 7); g.fill(); return c })())
  tex.colorSpace = THREE.SRGBColorSpace
  const board = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }), pole = new THREE.MeshStandardMaterial({ color: "#5d6266", metalness: 0.6, roughness: 0.5 })
  for (const p of PHOTO_SPOTS) {
    if (p.e === undefined) continue
    const g = new THREE.Group(), b = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), board), back = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), pole)
    b.position.y = back.position.y = 2.6; back.rotation.y = Math.PI
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 6), pole); post.position.y = 1.3
    g.add(b, back, post); g.position.set(p.x, groundAt(p.x, p.z).y, p.z); g.lookAt(p.x - (p.lx - p.x), g.position.y, p.z - (p.lz - p.z))
    scene.add(g)
  }
}
const camDir = new THREE.Vector3()
function takePhoto() {
  if (state.mode !== "drive") return
  camera.getWorldDirection(camDir)
  const here = PHOTO_SPOTS.filter((p) => Math.hypot(truck.x - p.x, truck.z - p.z) < p.radius)
  if (!here.length) { pendingPhoto = { free: true }; return }
  if (Math.abs(truck.speed) > 0.7) return hud.toast("Stop the truck to take the photo", 1600)
  const p = here.find((q) => { const dx = q.lx - camera.position.x, dz = q.lz - camera.position.z, l = Math.hypot(dx, dz) || 1; return (camDir.x * dx + camDir.z * dz) / (Math.hypot(camDir.x, camDir.z) * l) > 0.8 })
  if (!p) return hud.toast(`${here[0].hint}. Turn the camera (C, or drag with the mouse) to face it.`, 3200)
  pendingPhoto = p
}
function capturePhoto() {
  const p = pendingPhoto; pendingPhoto = null
  const src = renderer.domElement, c = document.createElement("canvas"); c.width = 480; c.height = 270
  const k = Math.max(270 / src.height, 480 / src.width), w = src.width * k, h = src.height * k
  c.getContext("2d").drawImage(src, (480 - w) / 2, (270 - h) / 2, w, h)
  const url = c.toDataURL("image/jpeg", 0.72)
  $("flash").classList.add("on"); requestAnimationFrame(() => requestAnimationFrame(() => $("flash").classList.remove("on")))
  audio.chime([1200, 900], 0.08)
  if (p.free) return hud.toast("Snap! No photo spot here: look for 📷 on the map (M)", 2600)
  const first = !ch.photos[p.id]
  ch.photos[p.id] = url; storeChallenges(ch)
  const n = PHOTO_SPOTS.filter((q) => ch.photos[q.id]).length
  hud.toast(first ? `📷 ${p.name}: added to your album (${n} of ${PHOTO_SPOTS.length})` : `📷 ${p.name}: new photo saved`, 3200)
  checkGoals()
}
function checkGoals() {
  for (const [key, title, prog, , reward] of goals(ch, { driven: hud.drivenShare(), deliveries: state.deliveries, discovered: discoveredShare() })) {
    if (prog >= 1 && !ch.claimed[key]) { ch.claimed[key] = 1; state.money += reward; storeChallenges(ch); save(); audio.chime([660, 880, 1100], 0.15); banner(title.startsWith("Achievement") ? "Achievement unlocked" : "Challenge done", title.replace(/^Achievement · /, ""), `+${money(reward)}`) }
  }
}
// Places: entering a town or roadside place shows its name on screen; the first time it counts as discovered.
const PLACE_NAMES = { truckstop: "Truck stop", weigh: "Weigh station", rest: "Rest area", toll: "Toll plaza" }
let placeNow = null
const discoveredShare = () => { const all = TOWNS.length + SITES.length; let n = 0; TOWNS.forEach((_, i) => ch.visited["t" + i] && n++); SITES.forEach((S) => ch.visited["s" + S.id] && n++); return n / all }
function banner(kicker, title, sub) {
  const el = $("placeBanner")
  el.innerHTML = `<small>${kicker}</small><b>${title}</b>${sub ? `<span>${sub}</span>` : ""}`
  el.classList.remove("show"); void el.offsetWidth; el.classList.add("show")
  clearTimeout(banner.t); banner.t = setTimeout(() => el.classList.remove("show"), 4200)
}
function placeTick() {
  const ti = townAt(truck.x, truck.z, 150)
  const S = ti < 0 && SITES.find((q) => Math.hypot(truck.x - (q.cx ?? q.x), truck.z - (q.cz ?? q.z)) < (q.hu || 25) + 15)
  const key = ti >= 0 ? "t" + ti : S ? "s" + S.id : null
  if (key === placeNow) return
  placeNow = key
  if (!key) return
  const first = !ch.visited[key]
  ch.visited[key] = 1; storeChallenges(ch)
  if (ti >= 0) { const t = TOWNS[ti]; banner(first ? "New place discovered" : "Welcome to", t.name, t.state || "") }
  else { const E = EDGES[S.e]; banner(first ? "New place discovered" : PLACE_NAMES[S.kind], PLACE_NAMES[S.kind], `between ${TOWNS[E.a].name} and ${TOWNS[E.b].name}`) }
  if (first) checkGoals()
}
function openChallenges() {
  const list = goals(ch, { driven: hud.drivenShare(), deliveries: state.deliveries, discovered: discoveredShare() })
  $("challenges").innerHTML = `<div class="card ch-card">
    <div class="ghead"><div><div class="brand small-brand">Challenges</div><p class="tag">Photos are free: stop at a spot, face it and press <kbd>${primary("photo")}</kbd>. Collect enough and you earn an achievement. Each reward is paid once.</p></div><button class="ghost" data-close>Close</button></div>
    <div class="ch-goals">${list.map(([key, title, prog, text, reward]) => `<div class="ch-goal${ch.claimed[key] ? " done" : ""}"><b>${title}</b><div class="ch-bar"><i style="width:${Math.round(prog * 100)}%"></i></div>${text} · ${ch.claimed[key] ? "paid ✓" : money(reward)}</div>`).join("")}</div>
    <div class="label">Photo album</div>
    <div class="ch-photos">${PHOTO_SPOTS.map((p) => `<div class="ch-photo">${ch.photos[p.id] && ch.photos[p.id] !== "taken" ? `<img src="${ch.photos[p.id]}" alt="">` : `<div class="ph">📷</div>`}<p><b>${p.name}</b>${ch.photos[p.id] ? "Taken ✓" : p.hint}</p></div>`).join("")}</div></div>`
  $("challenges").hidden = false
  $("challenges").querySelector("[data-close]").onclick = () => ($("challenges").hidden = true)
}
$("btnChallenges").onclick = (e) => { e.stopPropagation(); openChallenges() }

// --- Video tours ----------------------------------------------------------------------------------
// Stopped near a town square, photo spot or roadside place, press V: the camera rises, circles the
// place once with captions, zooms in on a few sights, then flies back to your parked truck.
let tour = null
const tv1 = new THREE.Vector3(), tv2 = new THREE.Vector3()
function placeHere() {
  const x = truck.x, z = truck.z, ti = townAt(x, z, 200)
  const near = (S) => Math.hypot(x - (S.cx ?? S.x), z - (S.cz ?? S.z)) < (S.hu || 30) + 90
  const S = SITES.find(near)
  const gy = (px, pz) => groundAt(px, pz).y
  const P = (px, pz, up = 0) => ({ x: px, y: gy(px, pz) + up, z: pz })
  if (S) {
    const c = S.kind === "toll" ? { x: S.x, z: S.z } : { x: S.cx, z: S.cz }, A = TOWNS[EDGES[S.e].a].name, B = TOWNS[EDGES[S.e].b].name
    const info = {
      truckstop: ["Truck stop", `Highway truck stop between ${A} and ${B}`, `Diesel at $3.80 a gallon at four pumps, a shop, and parking for trucks overnight. Press E to sleep here.`],
      weigh: ["Weigh station", `Weigh station between ${A} and ${B}`, "Open from 06:00 to 22:00. Every truck must roll slowly over the scale; skipping it costs a $250 fine."],
      rest: ["Rest area", `Rest area between ${A} and ${B}`, "Toilets, picnic tables and truck parking. After 11 hours behind the wheel, sleep here with E."],
      toll: ["Toll plaza", `Toll plaza between ${A} and ${B}`, "Trucks pay $6 per axle as they pass: $18 without a trailer, $30 with one. The gates lift by themselves."],
    }[S.kind]
    const sights = S.kind === "truckstop" ? [[P(S.station.cx, S.station.cz, 3), "The pumps", "Pull up beside a pump and press F to fill up and pay."], [P(...Object.values(S.at(30, S.hv + 12)), 1), "Truck parking", "Nose in between the lines and rest."]]
      : S.kind === "weigh" ? [[P(S.scale.cx, S.scale.cz, 1), "The scale", "Drive across slowly to be weighed: under 80,000 lb is legal."]]
      : S.kind === "rest" ? [[P(...Object.values(S.at(0, 24.5)), 2), "Rest rooms", "Open day and night."]]
      : [[P(c.x, c.z, 2), "The booths", "Booths on both shoulders, a gate over each direction."]]
    return { c: P(c.x, c.z), r: S.kind === "toll" ? 45 : S.hu + 25, kicker: info[0], title: info[1], text: info[2], sights }
  }
  const spot = PHOTO_SPOTS.find((p) => p.e !== undefined && Math.hypot(x - p.x, z - p.z) < 80)
  if (spot) {
    const look = P(spot.lx, spot.lz)
    return { c: P((spot.x + spot.lx) / 2, (spot.z + spot.lz) / 2), r: 90, kicker: "Scenic view", title: spot.name, text: "One of the photo spots: stop by the camera sign, face the view and press K for your album.",
      sights: [[P(spot.lx, spot.lz, 2), "The view", spot.hint + "."], [P(spot.x, spot.z, 2), "Camera sign", "Brown signs with a camera mark every photo spot."]] , look }
  }
  if (ti >= 0) {
    const t = TOWNS[ti], others = TOWNS.map((o, i) => [o, DIST[ti][i]]).filter(([, d]) => d > 0 && d < Infinity).sort((a, b) => a[1] - b[1]).slice(0, 2)
    return { c: P(t.x, t.z), r: 120, kicker: t.state || "Town", title: t.name, text: `Depot: ${t.depot.replace(/\.$/, "")}. Nearest towns: ${others.map(([o, d]) => `${o.name} ${(d / 1609).toFixed(1)} mi`).join(", ")}.`,
      sights: [[P(t.x, t.z, 6), "The Christmas tree", "Lit every night on the town square. A photo spot."], [P(t.bay.cx, t.bay.cz, 3), t.depot, "Back your trailer into the yellow bay to deliver."], [P(t.fuel.cx, t.fuel.cz, 3), "Fuel station", "Four diesel pumps under the canopy, open 24 hours."]] }
  }
  return null
}
function startTour() {
  if (state.mode !== "drive") return
  if (Math.abs(truck.speed) > 0.7) return hud.toast("Stop the truck for the video tour", 1600)
  const pl = placeHere()
  if (!pl) return hud.toast("No tour here: try a town square, photo spot, truck stop, rest area, weigh station or toll plaza", 3000)
  const start = { pos: camera.position.clone(), look: camera.getWorldDirection(tv1).clone().multiplyScalar(20).add(camera.position) }
  const C = new THREE.Vector3(pl.c.x, pl.c.y, pl.c.z), R = pl.r, H = Math.max(22, R * 0.45)
  const a0 = Math.atan2(camera.position.x - C.x, camera.position.z - C.z)
  const orbitAt = (a) => new THREE.Vector3(C.x + Math.sin(a) * R, C.y + H, C.z + Math.cos(a) * R)
  // Segments: [duration, from pos, to pos (or orbit), from look, to look, caption]
  const seg = []
  seg.push({ d: 3, p0: start.pos, p1: orbitAt(a0), l0: start.look, l1: C })
  seg.push({ d: 14, orbit: [a0, a0 + Math.PI * 2], l0: C, l1: C, cap: [pl.kicker, pl.title, pl.text] })
  let prevP = orbitAt(a0), prevL = C
  for (const [s, title, text] of pl.sights) {
    const S = new THREE.Vector3(s.x, s.y, s.z), dir = new THREE.Vector3(S.x - C.x, 0, S.z - C.z)
    if (dir.lengthSq() < 1) dir.set(Math.sin(a0), 0, Math.cos(a0))
    dir.normalize()
    const close = S.clone().addScaledVector(dir, 16).add(new THREE.Vector3(0, 6, 0))
    seg.push({ d: 2.5, p0: prevP, p1: close, l0: prevL, l1: S })
    seg.push({ d: 3.5, p0: close, p1: close.clone().addScaledVector(dir, -5).add(new THREE.Vector3(0, -1.5, 0)), l0: S, l1: S, cap: [pl.kicker, title, text] })
    prevP = close; prevL = S
  }
  const back = new THREE.Vector3(truck.x - Math.sin(truck.heading) * 16, truck.y + 5, truck.z - Math.cos(truck.heading) * 16)
  seg.push({ d: 3, p0: prevP, p1: back, l0: prevL, l1: new THREE.Vector3(truck.x, truck.y + 1.5, truck.z), cap: ["Back on the road", "Your truck", "Parked where you left it."] })
  tour = { seg, i: 0, t: 0, orbitAt, cap: null }
  state.mode = "tour"; keys.clear()
  $("tour").hidden = false; $("hud").hidden = true
}
function tourCamera(dt) {
  const T = tour, S = T.seg[T.i]
  T.t += dt
  const k = Math.min(1, T.t / S.d), e = k * k * (3 - 2 * k)
  if (S.orbit) camera.position.copy(T.orbitAt(S.orbit[0] + (S.orbit[1] - S.orbit[0]) * k))
  else camera.position.lerpVectors(S.p0, S.p1, e)
  tv2.lerpVectors(S.l0, S.l1, e); camera.lookAt(tv2)
  const capKey = S.cap ? S.cap.join("|") : ""
  if (capKey !== T.cap) {
    T.cap = capKey
    const el = $("tour").querySelector(".tcap")
    el.classList.remove("show")
    if (S.cap) { el.querySelector("small").textContent = S.cap[0]; el.querySelector("b").textContent = S.cap[1]; el.querySelector("p").textContent = S.cap[2]; requestAnimationFrame(() => el.classList.add("show")) }
  }
  if (k >= 1) { T.i++; T.t = 0; if (T.i >= T.seg.length) endTour() }
}
function endTour() {
  tour = null; state.mode = "drive"; state.snapCam = true; keys.clear()
  $("tour").hidden = true; $("tour").querySelector(".tcap").classList.remove("show"); $("hud").hidden = false
}

// --- Menus --------------------------------------------------------------------------------

// In-page yes/no box. The browser's own confirm() can be switched off ("don't show more dialogs")
// or blocked in an embedded browser: it then answers "no" at once and the button seems dead.
function askConfirm(text) {
  return new Promise((done) => {
    $("confirmText").textContent = text; $("confirmBox").hidden = false
    const close = (ok) => { $("confirmBox").hidden = true; $("btnConfirmYes").onclick = $("btnConfirmNo").onclick = null; done(ok) }
    $("btnConfirmYes").onclick = () => close(true); $("btnConfirmNo").onclick = () => close(false)
  })
}
const RESET_Q = "Start a new career? Your money and deliveries will be reset."

let audioActive = true
// Ground check for the telemetry: physics ground (groundAt) vs the visible surface (a ray onto the
// world's ground meshes) under each wheel. Refreshed every few frames while the readout is open.
const groundRay = new THREE.Raycaster(), DOWN = new THREE.Vector3(0, -1, 0)
function groundTele() {
  if (groundFrame++ % 6) return groundText
  if (!groundMeshes) {
    groundMeshes = []
    scene.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && o.geometry && !o.material.transparent) { o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox; if (Math.max(b.max.x - b.min.x, b.max.z - b.min.z) > 6) groundMeshes.push(o) } })
    groundMeshes = groundMeshes.filter((o) => { let p = o; while (p) { if (p === view.group || p === trailerView?.group) return false; p = p.parent } return true })
  }
  const fx = Math.sin(truck.heading), fz = Math.cos(truck.heading), lx = Math.cos(truck.heading), lz = -Math.sin(truck.heading), L = truck.wb || 6.2
  const rows = [["FL", L, 1.02], ["FR", L, -1.02], ["RL", 0, 1.02], ["RR", 0, -1.02]].map(([n, a, sd]) => {
    const x = truck.x + fx * a + lx * sd, z = truck.z + fz * a + lz * sd, g = groundAt(x, z)
    groundRay.set(v1.set(x, g.y + 3, z), DOWN); groundRay.far = 8
    const hit = groundRay.intersectObjects(groundMeshes, false).find((h) => h.face && Math.abs(h.face.normal.y) > 0.5)
    return `${n} ${(g.src || "?").padEnd(10)} hitΔ ${hit ? ((hit.point.y - g.y) * 100).toFixed(1).padStart(5) + " cm" : "   —"}`
  })
  groundText = "\n— ground (physics vs visible) —\n" + rows.join("\n")
  return groundText
}
let session = false   // a career is running (the title menu was opened with Esc)
function startGame(fromSave, home = 0) {
  audio.start()
  const s = fromSave && loadSave()
  if (s) {
    Object.assign(state, { awake: s.awake || 0, tiredWarned: 0, money: s.money, minutes: s.minutes, deliveries: s.deliveries, lastTown: s.lastTown, home: s.home ?? 0, name: s.name || "", company: s.company || "" })
    newTruck(s.lastTown || 0)
    Object.assign(truck, { odo: s.odo || 0, fuel: s.fuel ?? TANK, damage: s.damage || 0 })
  } else {
    Object.assign(state, { awake: 0, tiredWarned: 0, money: 2500, minutes: 8 * 60, deliveries: 0, lastTown: home, home, job: null, name: $("inName").value.trim(), company: $("inCompany").value.trim() })
    newTruck(home)
  }
  setTrailer(null)
  state.job = null
  const cargo = s && s.job && CARGO.find((c) => c.name === s.job.cargo)
  if (cargo) {
    state.job = { ...s.job, cargo }
    const p = s.pos
    if (p && Number.isFinite(p.x) && Number.isFinite(p.z) && !world.blockedAt(p.x, p.z)) {
      Object.assign(truck, { x: p.x, z: p.z, heading: p.heading || 0 })
      truck.y = groundAt(p.x, p.z).y
    } else moveTo(s.job.from)
    setTrailer(cargo)
  }
  state.mode = "drive"
  session = true
  state.snapCam = true
  steerX = innerWidth * 0.5
  $("title").hidden = true
  $("hud").hidden = false
  if (state.job) hud.toast(`Welcome back. Deliver <b>${cargo.name}</b> to <b>${TOWNS[state.job.to].name}</b> by ${clock(state.job.due)}`, 6000)
  else hud.toast(`Welcome to <b>${TOWNS[state.lastTown].name}</b>. You're in the depot yard: press <kbd>${primary("board")}</kbd> for the freight board`, 6000)
  save()
}
// Esc while driving opens the main menu (the title screen); Continue there drives on from the same spot.
function togglePause() {
  if (state.mode === "drive") openMainMenu()
}
function openMainMenu() {
  save(); audio.horn(false); keys.clear(); dragging = false
  state.mode = "title"
  $("hud").hidden = true; $("pause").hidden = true
  $("title").hidden = false
  refreshTitle()
}
function resume() {
  state.mode = "drive"; state.snapCam = true; keys.clear()
  $("title").hidden = true; $("hud").hidden = false
}
$("btnNew").onclick = (e) => { e.stopPropagation(); openHomePicker() }
$("btnContinue").onclick = () => (session ? resume() : startGame(true))
$("btnTowMenu").onclick = () => {
  const ti = townAt(truck.x, truck.z, 1e6)
  resume(); moveTo(ti)
  truck.fuel = Math.max(truck.fuel, TANK * 0.25)
  state.money -= TOW_PRICE; save()
  hud.toast(`Towed to ${TOWNS[ti].name} for ${money(TOW_PRICE)}`)
}

// New career: pick your home base on the US map first. Your region is that town and the five
// nearest ones; picking a town in another region rebuilds the world around it (a page reload).
let homePick = 0, US = null, usPick = -1
const PENDING_KEY = "cascade-haul-pending"
async function openHomePicker() {
  US ||= await fetch("data/us-map.json").then((r) => r.json())
  const T = US.towns
  if (usPick < 0) usPick = Math.max(0, T.findIndex((t) => t.name === TOWNS[0].name && t.state === TOWNS[0].state))
  $("homeMap").setAttribute("viewBox", `0 0 ${US.w} ${US.h}`)
  $("homeMap").innerHTML = US.states.map((st) => `<path class="state" data-state="${st.name}" d="${st.d}"/>`).join("") +
    `<path class="borders" d="${US.borders}"/><path class="nation" d="${US.nation}"/>` +
    T.map((t, i) => `<g class="pin" data-us="${i}" transform="translate(${t.x},${t.y})"><circle r="4.5"/><text y="-8">${t.name}</text></g>`).join("")
  const states = [...new Set(T.map((t) => t.state))].sort()
  $("homeList").innerHTML = states.map((st) => `<div class="label">${st}</div>` + T.map((t, i) => (t.state === st ? `<button data-us="${i}"><b>${t.name}</b><span>${t.depot}</span></button>` : "")).join("")).join("")
  selectUS(usPick, true)
  homeTruck = pick.id; renderHomeTrucks()
  const s = loadSave(); if (s) { $("inName").value ||= s.name || ""; $("inCompany").value ||= s.company || "" }
  $("homePick").hidden = false
}
// Pick the truck you start your career in.
let homeTruck = "aero"
function renderHomeTrucks() {
  $("homeTrucks").innerHTML = TRUCKS.map((t) => `<button data-first="${t.id}" class="${t.id === homeTruck ? "on" : ""}"><img src="${TRUCK_IMG[t.id] || ""}" alt=""><b>${t.name}</b><span>${t.blurb}</span></button>`).join("")
}
$("homeTrucks").addEventListener("click", (e) => { const b = e.target.closest("[data-first]"); if (b) { homeTruck = b.dataset.first; renderHomeTrucks() } })
function regionFor(i) {
  // Home plus the five nearest towns, each put in the game slot whose direction from home fits best.
  const T = US.towns, h = T[i]
  const near = T.map((t, k) => ({ k, d: Math.hypot(t.x - h.x, t.y - h.y) })).filter((o) => o.k !== i).sort((a, b) => a.d - b.d).slice(0, 5).map((o) => o.k)
  const slots = [h], used = new Set()
  for (let j = 1; j < TOWNS.length; j++) {
    const want = Math.atan2(TOWNS[j].z - TOWNS[0].z, TOWNS[j].x - TOWNS[0].x)
    let best = -1, bd = 1e9
    for (const k of near) if (!used.has(k)) { let d = Math.abs(Math.atan2(T[k].y - h.y, T[k].x - h.x) - want); if (d > Math.PI) d = 2 * Math.PI - d; if (d < bd) { bd = d; best = k } }
    used.add(best); slots.push(T[best])
  }
  return slots.map((t) => ({ name: t.name, depot: t.depot, state: t.state }))
}
function selectUS(i, scroll) {
  usPick = i
  const t = US.towns[i]
  for (const el of document.querySelectorAll("[data-us]")) el.classList.toggle("on", +el.dataset.us === i)
  for (const el of document.querySelectorAll("#homeMap .state")) el.classList.toggle("on", el.dataset.state === t.state)
  const region = regionFor(i).slice(1).map((r) => r.name).join(", ")
  $("homeInfo").innerHTML = `<b>${t.name}, ${t.state}</b> · your garage: ${t.depot}<br><span>Towns around you: ${region}</span>`
  if (scroll) document.querySelector(`#homeList [data-us="${i}"]`)?.scrollIntoView({ block: "center" })
}
$("homePick").addEventListener("click", (e) => { const b = e.target.closest("[data-us]"); if (b) selectUS(+b.dataset.us, b.tagName !== "BUTTON") })
$("btnHomeBack").onclick = () => { $("homePick").hidden = true }
$("btnHomeGo").onclick = async () => {
  if ((session || hasSave()) && !(await askConfirm(RESET_Q))) return
  try { localStorage.removeItem(SAVE_KEY) } catch { /* ignore */ }
  if (homeTruck !== pick.id) chooseTruck(homeTruck)
  Object.assign(garage, defaultGarage(TRUCKS, pick.id)); storeGarage(garage); hud.resetDriven(); Object.assign(ch, { photos: {}, claimed: {}, visited: {} }); storeChallenges(ch)
  const region = regionFor(usPick), same = region.every((r, k) => r.name === TOWNS[k].name)
  if (!same) {
    // Another part of the country: save the choice and rebuild the world around it.
    try {
      localStorage.setItem(REGION_KEY, JSON.stringify(region))
      localStorage.setItem(PENDING_KEY, JSON.stringify({ name: $("inName").value.trim(), company: $("inCompany").value.trim() }))
    } catch { /* ignore */ }
    $("homePick").hidden = true; $("loading").hidden = false
    location.reload()
    return
  }
  $("homePick").hidden = true
  startGame(false, 0)
}
// Title menu: each button with › opens its panel beside the menu; a click elsewhere closes it.
for (const d of document.querySelectorAll(".mainmenu .drop")) {
  d.querySelector(".dropbtn").onclick = (e) => {
    e.stopPropagation()
    const open = !d.classList.contains("open")
    for (const o of document.querySelectorAll(".mainmenu .drop.open")) o.classList.remove("open")
    d.classList.toggle("open", open)
  }
  d.querySelector(".dropmenu").onclick = (e) => e.stopPropagation()
}
addEventListener("click", () => { for (const o of document.querySelectorAll(".mainmenu .drop.open")) o.classList.remove("open") })
// After a reload for a new region, the career starts by itself in the new home town.
function pendingStart() {
  let p = null
  try { p = JSON.parse(localStorage.getItem(PENDING_KEY)); localStorage.removeItem(PENDING_KEY) } catch { /* ignore */ }
  if (!p) return
  $("inName").value = p.name || ""; $("inCompany").value = p.company || ""
  startGame(false, 0)
}
const hasSave = () => !!loadSave()
const enterGame = () => (session ? resume() : startGame(hasSave(), homePick))
$("btnQuick").onclick = () => {
  enterGame()
  if (!state.job) { const jobs = makeJobs(state.lastTown); acceptJob(jobs[Math.floor(Math.random() * jobs.length)]) }
}
$("btnBoard").onclick = () => { enterGame(); if (!state.job) openJobs(state.lastTown) }
function renderSteer() { for (const b of document.querySelectorAll("[data-steer]")) b.classList.toggle("on", (b.dataset.steer === "mouse") === MOUSE_STEER) }
$("dropSteer").querySelector(".dropmenu").addEventListener("click", (e) => {
  const b = e.target.closest("[data-steer]"); if (!b) return
  MOUSE_STEER = b.dataset.steer === "mouse"
  try { localStorage.setItem(STEER_KEY, b.dataset.steer) } catch { /* ignore */ }
  renderSteer()
})
renderSteer()
$("btnMuteTitle").onclick = () => { const off = audio.toggleMute(); $("btnMuteTitle").textContent = $("btnMute").textContent = off ? "Sound: off" : "Sound: on" }
$("btnResume").onclick = togglePause
$("btnTow").onclick = () => {
  const ti = townAt(truck.x, truck.z, 1e6)
  moveTo(ti)
  truck.fuel = Math.max(truck.fuel, TANK * 0.25)
  state.money -= TOW_PRICE
  save()
  togglePause()
  hud.toast(`Towed to ${TOWNS[ti].name} for ${money(TOW_PRICE)}`)
}
$("btnMute").onclick = () => { $("btnMute").textContent = $("btnMuteTitle").textContent = audio.toggleMute() ? "Sound: off" : "Sound: on" }
$("btnKeys").onclick = openKeys
$("btnKeysPause").onclick = openKeys
$("btnKeysDone").onclick = closeKeys
$("btnKeysReset").onclick = () => { resetBinds(); capture = null; renderKeyList(); renderControlList() }

function openKeys() { capture = null; $("keys").hidden = false; renderKeyList() }
function closeKeys() { capture = null; $("keys").hidden = true; renderKeyList() }
function renderKeyList() {
  $("keyList").innerHTML = ACTIONS.map((a) => {
    const [a0, a1] = codes(a.id)
    const slot = (i, code) => `<button type="button" class="slot${capture && capture.id === a.id && capture.slot === i ? " wait" : ""}" data-id="${a.id}" data-slot="${i}">${label(code)}</button>`
    return `<div class="keyrow"><span>${a.label}</span>${slot(0, a0)}${slot(1, a1)}</div>`
  }).join("")
  $("keyList").querySelectorAll(".slot").forEach((b) => {
    b.onclick = () => { capture = { id: b.dataset.id, slot: +b.dataset.slot }; renderKeyList() }
  })
}
function kbd(id) { return codes(id).filter(Boolean).map((c) => `<kbd>${label(c)}</kbd>`).join("") }
function renderControlList() {
  const row = (keysHtml, text) => `<div>${keysHtml}<span>${text}</span></div>`
  $("controlList").innerHTML = [
    row(kbd("throttle") + kbd("reverse"), "Drive, brake, reverse"),
    row(kbd("left") + kbd("right"), "Steer"),
    row(kbd("brake"), "Parking brake"),
    row(kbd("board"), "Freight board · deliver"),
    row(kbd("fuel") + " " + kbd("repair"), "Refuel · repair"),
    row(kbd("camera"), "Camera: chase, cab, top"),
    row(kbd("map"), "Map"),
    row(kbd("horn"), "Horn"),
    row("<kbd>Mouse</kbd>", "Drag to look · wheel to zoom"),
    row(kbd("pause"), "Menu"),
  ].join("")
  $("pauseHint").innerHTML = `${primary("throttle")}/${primary("reverse")} drive · ${primary("left")}/${primary("right")} steer · ${primary("brake")} parking brake · ${primary("board")} freight · ${primary("fuel")} refuel · ${primary("repair")} repair · ${primary("camera")} camera · ${primary("map")} map · ${primary("horn")} horn`
}
$("btnReset").onclick = async () => {
  if (!(await askConfirm(RESET_Q))) return
  try { localStorage.removeItem(SAVE_KEY) } catch { /* ignore */ }
  Object.assign(garage, defaultGarage(TRUCKS, pick.id)); storeGarage(garage); hud.resetDriven(); Object.assign(ch, { photos: {}, claimed: {}, visited: {} }); storeChallenges(ch)
  $("pause").hidden = true
  startGame(false)
}
function refreshTitle() {
  const s = loadSave()
  $("btnContinue").hidden = !s
  if (s) $("btnContinue").querySelector("span").textContent = session ? "Resume driving" : s.job ? "Continue · job in progress" : "Continue"
  $("btnTowMenu").hidden = !session
  // Profile card (top right): what's saved, or a fresh start.
  $("profMoney").textContent = money(s ? s.money : 2500)
  $("profDeliv").textContent = s ? s.deliveries : 0
  $("profHome").textContent = TOWNS[s ? s.home ?? s.lastTown : 0].name
  $("profName").textContent = (s && s.name) || (s && s.deliveries > 0 ? "Owner-operator" : "New driver")
  $("profCompany").textContent = (s && s.company) || ""
}
refreshTitle()
function renderProfileTruck() { $("profTruck").textContent = truckSpec(pick.id).name }
renderProfileTruck()
// News carousel (bottom right): turns every 6 s, or pick a dot.
{
  const track = document.querySelector(".newsTrack"), dots = document.querySelector("#news .dots"), n = track.children.length
  let at = 0
  const show = (i) => { at = (i + n) % n; track.style.transform = `translateX(${-100 * at}%)`; [...dots.children].forEach((d, k) => d.classList.toggle("on", k === at)) }
  dots.innerHTML = Array.from({ length: n }, (_, i) => `<button aria-label="News ${i + 1}" data-i="${i}"></button>`).join("")
  dots.onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) show(+b.dataset.i) }
  setInterval(() => { if (state.mode === "title") show(at + 1) }, 6000)
  show(0)
}

// --- Sun, sky and lights --------------------------------------------------------------------

const sunDir = new THREE.Vector3(), cNight = new THREE.Color("#070d16")
const v3 = new THREE.Color(), v3v = new THREE.Vector3()
const sunWarm = new THREE.Color("#ff8a3d"), sunNoon = new THREE.Color("#fff1d4"), moonC = new THREE.Color("#8fa6d8")
let nightF = 0
function updateSky(minutes, focus) {
  const h = (minutes % 1440) / 60
  const el = Math.sin(((h - 6) / 12) * Math.PI) * 1.05, az = ((h - 6) / 12) * Math.PI
  sunDir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el) * 0.8 + 0.25).normalize()
  SU.sunPosition.value.copy(sunDir)
  const day = smooth((el + 0.06) / 0.3)
  nightF = 1 - day
  hemi.intensity = lerp(0.05, 0.22, day)
  scene.environmentIntensity = 0.62
  const above = el > -0.02
  const lightDir = above ? sunDir : new THREE.Vector3(-sunDir.x, Math.max(0.35, -sunDir.y), -sunDir.z).normalize()
  sun.color.copy(above ? sunNoon.clone().lerp(sunWarm, 1 - smooth(el / 0.4)) : moonC)
  sun.intensity = above ? 4.4 * smooth(el / 0.12) : 0.22 * nightF
  // Snap the shadow camera to whole texels across the light's view.
  shadowRight.crossVectors(lightDir, Math.abs(lightDir.y) > 0.99 ? v3v.set(1, 0, 0) : v3v.set(0, 1, 0)).normalize()
  shadowUp.crossVectors(shadowRight, lightDir).normalize()
  const texel = (SHADOW_HALF * 2) / sun.shadow.mapSize.x
  const r = focus.dot(shadowRight), u = focus.dot(shadowUp)
  shadowFocus.copy(focus).addScaledVector(shadowRight, Math.round(r / texel) * texel - r).addScaledVector(shadowUp, Math.round(u / texel) * texel - u)
  sun.position.copy(shadowFocus).addScaledVector(lightDir, 400)
  sun.target.position.copy(shadowFocus)
  renderer.toneMappingExposure = lerp(0.72, 0.68, day)
  stars.material.opacity = smooth((nightF - 0.5) * 2) * 0.9
  stars.position.copy(camera.position)

  // Haze: thick in the valleys and thinner up the slopes, with morning mist over the water.
  const mist = smooth((h - 4.5) / 1.5) * (1 - smooth((h - 6.4) / 1.5))
  Object.assign(fogParams, { x: 0.00017 + mist * 0.0009 + nightF * 0.0001, y: lerp(0.0042, 0.006, mist), z: 0, w: 0.985 })
  fogSunDir.x = lightDir.x; fogSunDir.y = lightDir.y; fogSunDir.z = lightDir.z
  scene.fog.color.copy(fogAway)
  fogSunColor.r = fogToward.r; fogSunColor.g = fogToward.g; fogSunColor.b = fogToward.b
  const sunStrength = sun.intensity / 4.4
  const cu = clouds.uniforms
  cu.sunDir.value.copy(lightDir)
  cu.sunColor.value.copy(sun.color).multiplyScalar(above ? sunStrength * 1.25 : 0.05)
  cu.ambient.value.copy(fogAway).lerp(fogToward, 0.3).multiplyScalar(1.05)
  cu.horizon.value.copy(fogAway)
  clouds.dome.position.copy(camera.position)
  const wu = world.water.uniforms
  wu.sunDirection.value.copy(lightDir)
  wu.sunColor.value.copy(sun.color).multiplyScalar(sunStrength)
  wu.bodyLight.value.copy(sun.color).multiplyScalar(sunStrength * Math.max(lightDir.y, 0) * 0.9).add(v3.copy(fogAway).multiplyScalar(0.55))
  world.setNight(smooth((nightF - 0.2) / 0.5))
  const lights = smooth((nightF - 0.25) / 0.3)
  const braking = truck.brake > 0 || input.handbrake
  for (const b of view.beams) b.intensity = lights * 85
  view.fill.intensity = lights * 36
  view.headMat.emissiveIntensity = lerp(0.15, 5, lights)
  view.tailMat.emissiveIntensity = lerp(0.25, 2.2, lights) + (braking ? 5.5 : 0)
  LIGHT_MATS.head.emissiveIntensity = lerp(0.2, 3.5, lights)
  LIGHT_MATS.tail.emissiveIntensity = lerp(0.3, 2.6, lights)
  LIGHT_MATS.amber.emissiveIntensity = lerp(0.3, 2.4, lights)
  if (Math.abs(minutes - envAt) > 12) {
    envAt = minutes
    const old = envRT
    // Valley floor: forest green-brown, lit by the sun or moon (it never outshines the sky).
    envGround.material.color.setRGB(0.16, 0.19, 0.12).multiplyScalar(0.06 + 0.94 * Math.max(sunStrength, 0.02) * Math.max(lightDir.y, 0.15))
    envClouds.visible = envGround.visible = true
    envRT = pmrem.fromScene(envScene, 0, 0.1, 100)
    envClouds.visible = envGround.visible = false
    scene.environment = envRT.texture
    view.setEnv(envRT.texture)
    if (old) old.dispose()
    // The fog takes the sky's own colours just above the horizon.
    const [toward, away] = horizon.sample(sunDir)
    fogToward.copy(toward).lerp(cNight, nightF * 0.5)
    fogAway.copy(away).lerp(cNight, nightF * 0.5)
  }
}

// --- Camera ------------------------------------------------------------------------------------

let camYaw = 0, shake = 0
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0)
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t
function updateCamera(dt, time) {
  const t = truck, fx = Math.sin(t.heading), fz = Math.cos(t.heading)
  // The cab is furnished from every camera (you see it through the glass); only the cab camera drops the glass.
  const cabView = state.mode !== "title" && state.cam === 1
  view.inside.visible = true
  view.setCabView(cabView)
  camera.up.copy(UP)
  if (state.mode === "title") {
    // Showroom: the truck fills the middle of the screen, seen from its front three-quarter, swaying
    // slowly from side to side; the aim is nudged left so the truck sits clear of the menu.
    const a = t.heading + 0.75 * Math.sin(time * 0.07), cx = t.x + fx * 3.2, cz = t.z + fz * 3.2
    const px = cx + Math.sin(a) * 15, pz = cz + Math.cos(a) * 15
    const rx = -Math.cos(a), rz = Math.sin(a)
    camera.position.set(px, t.y + 3.4, pz)
    camera.lookAt(cx + rx * 3.6, t.y + 1.9, cz + rz * 3.6)
    return
  }
  if (state.mode === "tour" && tour) { tourCamera(dt); return }
  if (!dragging && performance.now() - lastDrag > 1800) { orbitYaw *= Math.exp(-dt * 1.2); orbitPitch *= Math.exp(-dt * 1.2) }
  if (state.cam === 0) {
    if (state.snapCam) { camYaw = t.heading; state.snapCam = false }
    camYaw = lerpAngle(camYaw, t.heading, 1 - Math.exp(-dt * (t.trailer ? 2.2 : 3.2)))
    // Rear three-quarter, the angle the truck-sim videos use, so the hood and the road both show.
    const yaw = camYaw + orbitYaw
    const dist = (t.trailer ? 24 : 16) * zoom, height = (t.trailer ? 7.5 : 4.6) * zoom, side = 5.5 * zoom
    v1.set(t.x + fx * 4, t.y + 1.7, t.z + fz * 4)
    const cp = Math.cos(orbitPitch)
    camera.position.set(
      v1.x - Math.sin(yaw) * dist * cp + Math.cos(yaw) * side,
      v1.y + height + Math.sin(orbitPitch) * dist,
      v1.z - Math.cos(yaw) * dist * cp - Math.sin(yaw) * side,
    )
    camera.position.y = Math.max(camera.position.y, groundAt(camera.position.x, camera.position.z).y + 1.5)
    camera.lookAt(v1.x, v1.y + 1.2, v1.z)
  } else if (state.cam === 1) {
    view.group.updateMatrixWorld()
    const [ex, ey, ez] = view.spec.eye
    // The driver's seat rides on the cab's air springs: a little extra lean, nod and bounce.
    const seat = t.susp ? t.susp.seat : { r: 0, p: 0, y: 0 }
    const P = CAB_PRESETS[cabPreset]
    // Passenger: mirrored across the cab. Sleeper: behind the seats, near the centre line.
    const at = P.name === "passenger" ? [-2 * ex, 0, 0] : P.name === "sleeper" ? [-ex, 0.05, -1.5] : P.at
    const px = ex + at[0], py = ey + at[1] + seat.y, pz = ez + at[2]
    const yaw = Math.atan2(P.look[0], P.look[2]) + orbitYaw, pitch = Math.atan2(P.look[1], Math.hypot(P.look[0], P.look[2])) + orbitPitch
    const eye = view.group.localToWorld(v1.set(px, py, pz))
    const look = view.group.localToWorld(v2.set(px + Math.sin(yaw) * Math.cos(pitch), py + Math.sin(pitch) - seat.p, pz + Math.cos(yaw) * Math.cos(pitch)))
    camera.position.copy(eye)
    camera.up.set(-Math.sin(seat.r), Math.cos(seat.r), 0).applyQuaternion(view.group.quaternion)
    camera.lookAt(look)
  } else {
    const mid = t.trailer ? 6 : 2
    v1.set(t.x - fx * mid, t.y, t.z - fz * mid)
    camera.position.set(v1.x, v1.y + 48 * zoom, v1.z)
    camera.up.set(fx, 0, fz)
    camera.lookAt(v1)
  }
  if (shake > 0) { shake = Math.max(0, shake - dt * 2); camera.position.x += (Math.random() - 0.5) * shake * 0.3; camera.position.y += (Math.random() - 0.5) * shake * 0.3 }
  if (state.cam !== 1 && !truck.paved && Math.abs(truck.speed) > 3) camera.position.y += (Math.random() - 0.5) * 0.06
}

// --- Main loop ----------------------------------------------------------------------------------

let gps = null, gpsTimer = 0, hurtTimer = 0, saveTimer = 0
const timer = new Timer()
function frame(now) {
  timer.update(now)
  const dt = Math.min(timer.getDelta(), 1 / 20), time = timer.getElapsed()
  if (state.mode === "drive") {
    readInput()
    let impact = 0, wade = false
    for (let i = 0; i < 2; i++) { stepTruck(truck, input, dt / 2, world.blockedAt); impact = Math.max(impact, truck.impact); wade = wade || truck.wade }
    truck.impact = impact
    state.minutes += dt
    hurtTimer -= dt
    if (wade && hurtTimer <= 0) { hurtTimer = 2.5; hud.toast("The water is too deep to drive here", 1800) }
    if (truck.impact > 2 && hurtTimer <= 0) { hurtTimer = 0.8; shake = Math.min(1.5, truck.impact * 0.12); audio.bump(truck.impact); hud.toast(`Crash! Damage ${Math.round(truck.damage)}%`, 1600) }
    const hits = traffic.update(dt, truck, hullPoints(truck))
    for (const car of hits) {
      const rel = Math.abs(truck.speed) + car.v * 0.5 + 2
      truck.damage = Math.min(100, truck.damage + rel * 0.6)
      truck.speed *= 0.5
      shake = 1; audio.bump(rel)
      hud.toast(`Collision with traffic! Damage ${Math.round(truck.damage)}%`, 1800)
    }
    if (truck.fuel < TANK * 0.15 && !state.lowFuelWarned) { state.lowFuelWarned = true; hud.toast("Fuel low: stop at a diesel station in any town (<kbd>F</kbd>)", 5000) }
    if (truck.fuel <= 0 && Math.abs(truck.speed) < 0.1 && !state.emptyWarned) { state.emptyWarned = true; hud.toast("Out of fuel. Press <kbd>Esc</kbd> to call a tow truck.", 6000) }
    if (truck.fuel > 0) state.emptyWarned = false
    gpsTimer -= dt
    if (gpsTimer <= 0) { gpsTimer = 0.25; gps = state.job ? route(truck.x, truck.z, state.job.to) : null }
    roadsideTick()
    if (Math.abs(truck.speed) > 0.5) fatigueTick(dt)
    hud.prompt(prompts(context()))
    saveTimer += dt
    if (saveTimer > 20) { saveTimer = 0; save() }
  } else if (state.mode === "title") {
    traffic.update(dt, truck, hullPoints(truck))
  }
  world.updateSites(dt, truck.x, truck.z, traffic.cars, weighed, state.minutes)
  syncTruckView(view, truck, trailerView)
  // Beacons: blue over every depot when you need work, green over your destination.
  world.beacons.forEach((b, i) => {
    const dest = state.job && state.job.to === i
    b.beam.visible = !state.job || dest
    b.beam.material.color.set(dest ? "#4dff88" : "#3da9ff")
    // Fade the beam out up close so it guides from afar without washing out the bay.
    const near = smooth((Math.hypot(camera.position.x - b.beam.position.x, camera.position.z - b.beam.position.z) - 30) / 70)
    b.beam.material.opacity = (0.07 + Math.sin(time * 2) * 0.025) * near
    const pk = dest && state.job.park
    b.fill.visible = !!dest && pk !== "straight"
    b.fill2.visible = !!dest && pk !== "reverse"
  })
  updateCamera(dt, time)
  updateSky(state.minutes, v2.set(truck.x, truck.y, truck.z))
  const soundOn = state.mode !== "title"   // silent in the main menu; the tab being hidden is handled in audio.js
  if (soundOn !== audioActive) { audioActive = soundOn; audio.setActive(soundOn) }
  audio.update({ rpm: truck.rpm, throttle: state.mode === "drive" ? truck.throttle : 0, speed: truck.speed, paved: truck.paved, braking: truck.brake > 0 || input.handbrake, loaded: !!truck.trailer, gear: truck.gear,
    // Reverse gear: actually rolling backwards, or the reverse pedal held from a stop (not braking while rolling forward).
    reversing: state.mode === "drive" && (truck.speed < -0.05 || (truck.throttle < 0 && truck.speed <= 0.3)),
    camDist: camera.position.distanceTo(v3v.set(truck.x, truck.y + 1.5, truck.z)), inCab: state.cam === 1 })
  if (state.mode !== "title") hud.update(state, truck, gps)
  if (!$("tele").hidden && truck.tele) {
    const T = truck.tele, deg = (x) => ((x * 180) / Math.PI).toFixed(2).padStart(7), kN = (x) => (x / 1000).toFixed(1).padStart(7)
    $("tele").textContent = `speed     ${(T.vx * 2.23694).toFixed(1).padStart(7)} mph
steer δ   ${deg(truck.steer)} °
alpha_f   ${deg(T.af)} °     alpha_r ${deg(T.ar)} °
F_yf      ${kN(T.Fyf)} kN    F_yr    ${kN(T.Fyr)} kN
F_zf      ${kN(T.Fzf)} kN    F_zr    ${kN(T.Fzr)} kN
yawRate   ${deg(T.r)} °/s   a_y     ${(truck.ay / 9.81).toFixed(2).padStart(6)} g
K_us      ${(T.K * 180 / Math.PI * 9.81).toFixed(2).padStart(7)} °/g   mu ${T.mu}` + (T.c ? `
— suspension (FL FR RL RR) —
travel    ${T.c.map((c) => (c * 100).toFixed(1).padStart(6)).join("")}  cm
F_z       ${T.Fz.map((f) => (f / 1000).toFixed(1).padStart(6)).join("")}  kN
bodyRoll  ${deg(T.roll)} °     bodyPitch ${deg(T.pitch)} °` : "") + `
— lateral grip —
speed ${(T.vx * 2.23694).toFixed(1)} mph   vFwd ${T.vx.toFixed(2)}  vLat ${(T.vy ?? 0).toFixed(3)} m/s   ratio ${((T.vy ?? 0) / Math.max(0.1, T.vx)).toFixed(4)}
slip β ${deg(T.beta ?? 0)} °   lat impulse req ${((T.reqImp ?? 0) / 1000).toFixed(2)} / applied ${((T.appImp ?? 0) / 1000).toFixed(2)} kN·s per substep
C_eff ${((T.Ceff ?? 0) / 1000).toFixed(0)} kN/rad` + groundTele()
  }
  filmPass.uniforms.time.value = time
  clouds.uniforms.time.value = time
  world.forest.update(camera.position, time)
  world.groundCover.update(camera.position, time)
  world.water.uniforms.time.value = time
  composer.render()
  if (pendingPhoto) capturePhoto()
}
renderer.setAnimationLoop(frame)

addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight)
  composer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
})
Promise.allSettled([view.ready, world.forest.ready, world.groundCover.ready]).then(() => { $("loading").hidden = true; pendingStart() })

// Hooks for the automated smoke test (tests/smoke.mjs).
window.__haul = { openShop, get garage() { return garage }, openPark, choosePark, tourStep: (dt) => tour && tourCamera(dt), SOFTWARE, world, state, get truck() { return truck }, TOWNS, route, makeJobs, acceptJob, deliver, context, moveTo, groundAt, traffic, startGame,
  setTrailer, CARGO, camera, scene, get view() { return view },
  drive(seconds, inp, blocked, hz = 60) { for (let i = 0; i < Math.round(seconds * hz); i++) stepTruck(truck, { throttle: 0, reverse: 0, steer: 0, handbrake: false, ...inp }, 1 / hz, blocked === undefined ? world.blockedAt : blocked) },
  /** Hold the chase camera at an angle (for screenshots and tests). */
  orbit(yaw, pitch = 0, z = 1) { orbitYaw = yaw; orbitPitch = pitch; zoom = z; lastDrag = performance.now() + 1e9 } }
