// Smoke test: serves the game, plays it headless and asserts the core loop works.
// Run: node tests/smoke.mjs <path to playwright-core> <chrome-headless-shell> [shots dir]
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"

const [pwDir, chrome, shots = "/tmp/haul-shots"] = process.argv.slice(2)
const { chromium } = createRequire(path.resolve(pwDir) + "/")("playwright-core")
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(req.url.split("?")[0]).replace(/\/$/, "/index.html"))
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end() }
  res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res)
}).listen(0)
const url = `http://127.0.0.1:${server.address().port}/`
fs.mkdirSync(shots, { recursive: true })

const browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on("pageerror", (e) => errors.push(e.message))
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()) })
const shot = async (name, wait = 1500) => { await page.waitForTimeout(wait); await page.screenshot({ path: `${shots}/${name}.png`, timeout: 120000 }) }
const H = (fn, arg) => page.evaluate(fn, arg)

await page.goto(url, { timeout: 180000 })
await page.waitForFunction(() => window.__haul, null, { timeout: 60000 }).catch((e) => { console.error("page errors:", errors); throw e })
await shot("1-title", 3000)

// Routing and ground sanity across the whole map.
const sanity = await H(() => {
  const { TOWNS, route, groundAt } = window.__haul, out = []
  TOWNS.forEach((a, i) => TOWNS.forEach((b, j) => { if (i !== j) { const r = route(a.x, a.z, j); out.push([i, j, r.dist, r.line.length]) } }))
  let bad = 0
  for (let x = -1700; x <= 1700; x += 50) for (let z = -1700; z <= 1700; z += 50) if (!Number.isFinite(groundAt(x, z).y)) bad++
  return { out, bad }
})
for (const [i, j, d, n] of sanity.out) assert.ok(Number.isFinite(d) && d > 500 && d < 6000 && n > 2, `route ${i}->${j}: ${d}`)
assert.equal(sanity.bad, 0, "ground height must be finite everywhere")

await page.click("#btnNew"); await page.click("#btnHomeGo")
await shot("2-yard")
let s = await H(() => ({ mode: __haul.state.mode, ctx: __haul.context() }))
assert.equal(s.mode, "drive")
assert.deepEqual(errors.filter((e) => !/GPU stall/.test(e)), [], "no errors after starting")
assert.ok(s.ctx.inYard, "new career starts in the depot yard")
assert.match(await page.textContent("#clock"), /^Day 1 · 08:0\d$/, "HUD clock shows the day and time")

await page.keyboard.press("KeyE")
await shot("3-jobs", 2500)
assert.equal(await H(() => __haul.state.mode), "jobs")
await page.keyboard.press("Digit1")
s = await H(() => ({ job: __haul.state.job && { to: __haul.state.job.to, pay: __haul.state.job.pay }, trailer: !!__haul.truck.trailer, money: __haul.state.money }))
assert.ok(s.job && s.trailer, "job accepted with a trailer")
// The job is saved, and Continue brings it back with its trailer.
s = await H(() => { const saved = JSON.parse(localStorage.getItem("cascade-haul-v1")); __haul.startGame(true); return { saved: saved.job && saved.job.to, job: __haul.state.job && __haul.state.job.to, trailer: !!__haul.truck.trailer } })
assert.ok(s.saved === s.job && s.job !== null && s.trailer, "Continue restores the job in progress")
// GPS still counts down inside the destination town (to the bay, not to zero).
assert.ok(await H(() => { const j = __haul.state.job.to, t = __haul.TOWNS[j]; return __haul.route(t.x, t.z, j).dist }) > 50, "GPS distance inside the destination town")
await shot("4-hitched")

// Physics: drive forward out of the yard, steer, brake.
const drove = await H(() => {
  const t = __haul.truck, x0 = t.x, z0 = t.z
  __haul.drive(4, { throttle: 1 })
  const v = t.speed
  __haul.drive(3, { reverse: 1 })
  return { moved: Math.hypot(t.x - x0, t.z - z0), v, stopped: t.speed, art: Math.abs(t.heading - t.trailer.heading) }
})
assert.ok(drove.v > 3, `accelerates (v=${drove.v})`)
assert.ok(drove.moved > 5, `moves (${drove.moved} m)`)
assert.ok(Math.abs(drove.stopped) < 1.5, `brakes (v=${drove.stopped})`)

// Highway views: put the rig on the open road mid-way to the destination.
await H(() => {
  const h = __haul, j = h.state.job, r = h.route(h.TOWNS[j.from].x, h.TOWNS[j.from].z, j.to), p = r.line[Math.floor(r.line.length * 0.4)], q = r.line[Math.floor(r.line.length * 0.4) + 1]
  const t = h.truck, hd = Math.atan2(q.x - p.x, q.z - p.z)
  Object.assign(t, { x: p.x, z: p.z, heading: hd, speed: 18 })
  t.trailer.heading = hd; t.trailer.x = p.x - Math.sin(hd) * 12; t.trailer.z = p.z - Math.cos(hd) * 12
  h.drive(1.5, { throttle: 1 })
  h.state.snapCam = true
})
await shot("5-highway", 2500)
await page.keyboard.press("KeyC")
await shot("6-cab", 2500)
await page.keyboard.press("KeyC")
await shot("7-top", 2500)
await page.keyboard.press("KeyC")
await page.keyboard.press("KeyM")
await shot("8-map", 1500)
await page.keyboard.press("KeyM")

// Deliver: park the rig at the destination yard (its trailer lands in the bay).
s = await H(() => { const h = __haul; h.moveTo(h.state.job.to); return h.context() })
assert.ok(!s.canDeliver && s.atDest && !s.park, "no delivery before a parking choice")
s = await H(() => { const h = __haul; h.openPark(); const open = h.state.mode === "park"; h.choosePark(2); return { ...h.context(), open } })
assert.ok(s.open && s.park === "reverse", "parking screen opens and reverse can be chosen")
assert.ok(s.canDeliver, "trailer parked in the destination bay can deliver")
s = await H(() => { const tr = __haul.truck.trailer, h0 = tr.heading; tr.heading += 0.7; const c = __haul.context(); tr.heading = h0; return c })
assert.ok(!s.canDeliver, "a trailer sticking out of the bay can't deliver")
await shot("9-bay", 2500)
const before = await H(() => __haul.state.money)
await page.keyboard.press("KeyE")
await shot("10-delivered", 2500)
s = await H(() => ({ money: __haul.state.money, job: __haul.state.job, deliveries: __haul.state.deliveries, trailer: !!__haul.truck.trailer }))
assert.ok(s.money > before && !s.job && !s.trailer && s.deliveries === 1, "delivery pays and frees the truck")

// Dusk and night.
await H(() => { __haul.state.minutes = 17 * 60 + 30; __haul.drive(0.1, {}) })
await shot("11-dusk", 3000)
await H(() => { __haul.state.minutes = 22 * 60 + 30; const h = __haul; h.drive(0.1, {}) })
await shot("12-night", 3000)

// Traffic is moving.
const tr = await H(() => __haul.traffic.cars.map((c) => [c.x, c.z]))
await page.waitForTimeout(3000)
const tr2 = await H(() => __haul.traffic.cars.map((c) => [c.x, c.z]))
assert.ok(tr.filter((p, i) => Math.hypot(p[0] - tr2[i][0], p[1] - tr2[i][1]) > 1).length > 5, "traffic moves")

const fps = await H(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res(n / 2) }; requestAnimationFrame(f) }))
console.log("software-GL fps:", fps)
const real = errors.filter((e) => !/GPU stall|favicon/.test(e))
assert.deepEqual(real, [], "no page errors")
console.log("PASS — screenshots in", shots)
await browser.close(); server.close()
