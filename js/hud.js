// Everything drawn over the 3D view: gauges, minimap, big map, job board, messages.
import { SIZE, HALF, SEG, EDGES, TOWNS, WATER, heights, clamp } from "./world.js"
import { TANK } from "./truck.js"
import { primary } from "./binds.js"

const $ = (id) => document.getElementById(id)
const W2M = 1024 / SIZE
const toMap = (x, z) => [(x + HALF) * W2M, (z + HALF) * W2M]
export const money = (n) => (n < 0 ? "−$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-US")
export const clock = (min) => { const m = Math.floor(min) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}` }

export function createHud(world) {
  // Base map, drawn once: shaded terrain, lake, roads, towns.
  const base = document.createElement("canvas")
  base.width = base.height = 1024
  {
    const N = SEG + 1, small = document.createElement("canvas")
    small.width = small.height = N
    const sg = small.getContext("2d"), img = sg.createImageData(N, N), col = world.colors
    for (let k = 0; k < N * N; k++) {
      const h = heights[k], shade = clamp(1 + (h - heights[Math.max(0, k - N - 1)]) * 0.06, 0.65, 1.3)
      let r = col[k * 3] ** (1 / 2.2), g = col[k * 3 + 1] ** (1 / 2.2), b = col[k * 3 + 2] ** (1 / 2.2)
      if (h < WATER) { r = 0.2; g = 0.38; b = 0.46 }
      img.data[k * 4] = r * 255 * shade; img.data[k * 4 + 1] = g * 255 * shade; img.data[k * 4 + 2] = b * 255 * shade; img.data[k * 4 + 3] = 255
    }
    sg.putImageData(img, 0, 0)
    const g = base.getContext("2d")
    g.drawImage(small, 0, 0, 1024, 1024)
    g.fillStyle = "rgba(10,20,25,0.18)"; g.fillRect(0, 0, 1024, 1024)
    for (const [w, c] of [[7, "#3b3a35"], [4, "#f1ead3"]]) {
      g.strokeStyle = c; g.lineWidth = w; g.lineJoin = g.lineCap = "round"
      for (const E of EDGES) { g.beginPath(); E.pts.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, ...toMap(p.x, p.z))); g.stroke() }
    }
    for (const t of TOWNS) {
      const [x, y] = toMap(t.x, t.z)
      g.fillStyle = "#f1ead3"; g.strokeStyle = "#3b3a35"; g.lineWidth = 3
      g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill(); g.stroke()
    }
  }

  // Minimap.
  const mm = $("minimap"), mg = mm.getContext("2d")
  function drawMinimap(truck, gps, dest) {
    const S = mm.width, R = S / 2, sc = R / 330 / W2M
    mg.clearRect(0, 0, S, S)
    mg.save()
    mg.beginPath(); mg.arc(R, R, R - 4, 0, Math.PI * 2); mg.clip()
    mg.fillStyle = "#24302b"; mg.fillRect(0, 0, S, S)
    mg.translate(R, R); mg.rotate(truck.heading + Math.PI); mg.scale(sc, sc)
    const [px, py] = toMap(truck.x, truck.z)
    mg.translate(-px, -py)
    mg.drawImage(base, 0, 0)
    if (gps) drawRoute(mg, gps, 9 / sc)
    if (dest !== null) { const [dx, dy] = toMap(TOWNS[dest].bay.cx, TOWNS[dest].bay.cz); mg.fillStyle = "#4dff88"; mg.beginPath(); mg.arc(dx, dy, 8 / sc, 0, Math.PI * 2); mg.fill() }
    mg.font = `bold ${22 / sc}px system-ui, sans-serif`; mg.textAlign = "center"
    for (const t of TOWNS) {
      const [x, y] = toMap(t.x, t.z)
      mg.save(); mg.translate(x, y); mg.rotate(-(truck.heading + Math.PI))
      mg.fillStyle = "#fff"; mg.strokeStyle = "rgba(0,0,0,0.7)"; mg.lineWidth = 5 / sc
      mg.strokeText(t.name, 0, -16 / sc); mg.fillText(t.name, 0, -16 / sc)
      mg.restore()
    }
    mg.restore()
    // Player arrow and north marker.
    mg.fillStyle = "#ffcf3d"; mg.strokeStyle = "#000"; mg.lineWidth = 2
    mg.beginPath(); mg.moveTo(R, R - 15); mg.lineTo(R + 10, R + 11); mg.lineTo(R, R + 5); mg.lineTo(R - 10, R + 11); mg.closePath(); mg.fill(); mg.stroke()
    const th = truck.heading + Math.PI, nx = R + Math.sin(th) * (R - 18), ny = R - Math.cos(th) * (R - 18)
    mg.fillStyle = "#e04a3a"; mg.beginPath(); mg.arc(nx, ny, 11, 0, Math.PI * 2); mg.fill()
    mg.fillStyle = "#fff"; mg.font = "bold 13px system-ui"; mg.textAlign = "center"; mg.textBaseline = "middle"; mg.fillText("N", nx, ny + 1)
    mg.textBaseline = "alphabetic"
  }
  function drawRoute(g, gps, w) {
    g.strokeStyle = "rgba(77,210,255,0.95)"; g.lineWidth = w; g.lineJoin = g.lineCap = "round"
    g.beginPath(); gps.line.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, ...toMap(p.x, p.z))); g.stroke()
  }

  // Big map.
  const bm = $("bigmap"), bg = bm.getContext("2d")
  function drawBigMap(truck, gps, dest) {
    const W = (bm.width = innerWidth * devicePixelRatio), H = (bm.height = innerHeight * devicePixelRatio)
    const s = Math.min(W, H) * 0.92 / 1024, ox = (W - 1024 * s) / 2, oy = (H - 1024 * s) / 2
    bg.fillStyle = "rgba(8,12,14,0.85)"; bg.fillRect(0, 0, W, H)
    bg.save(); bg.translate(ox, oy); bg.scale(s, s)
    bg.drawImage(base, 0, 0)
    if (gps) drawRoute(bg, gps, 7)
    bg.font = "bold 24px system-ui, sans-serif"; bg.textAlign = "center"
    TOWNS.forEach((t, i) => {
      const [x, y] = toMap(t.x, t.z)
      if (i === dest) { bg.strokeStyle = "#4dff88"; bg.lineWidth = 5; bg.beginPath(); bg.arc(x, y, 20, 0, Math.PI * 2); bg.stroke() }
      bg.fillStyle = "#fff"; bg.strokeStyle = "rgba(0,0,0,0.8)"; bg.lineWidth = 6
      bg.strokeText(t.name, x, y - 22); bg.fillText(t.name, x, y - 22)
    })
    const [px, py] = toMap(truck.x, truck.z)
    bg.translate(px, py); bg.rotate(Math.PI - truck.heading)
    bg.fillStyle = "#ffcf3d"; bg.strokeStyle = "#000"; bg.lineWidth = 3
    bg.beginPath(); bg.moveTo(0, -20); bg.lineTo(13, 14); bg.lineTo(0, 7); bg.lineTo(-13, 14); bg.closePath(); bg.fill(); bg.stroke()
    bg.restore()
    bg.fillStyle = "#cfd8dc"; bg.font = `${16 * devicePixelRatio}px system-ui`; bg.textAlign = "center"
    bg.fillText("M to close · blue line = your route · green ring = destination", W / 2, H - 20 * devicePixelRatio)
  }

  // Dashboard gauge.
  const gc = $("gauge"), gg = gc.getContext("2d")
  function drawGauge(t) {
    const W = gc.width, H = gc.height, cx = W * 0.32, cy = H * 0.62, r = H * 0.5
    gg.clearRect(0, 0, W, H)
    const a0 = Math.PI * 0.8, a1 = Math.PI * 2.2, mph = Math.abs(t.speed) * 2.23694
    gg.lineCap = "round"
    gg.strokeStyle = "rgba(255,255,255,0.15)"; gg.lineWidth = 10
    gg.beginPath(); gg.arc(cx, cy, r, a0, a1); gg.stroke()
    gg.strokeStyle = mph > 65 ? "#ff6a4d" : "#ffcf3d"
    gg.beginPath(); gg.arc(cx, cy, r, a0, a0 + (a1 - a0) * clamp(mph / 80, 0, 1)); gg.stroke()
    gg.fillStyle = "rgba(255,255,255,0.6)"; gg.font = `${H * 0.07}px system-ui`; gg.textAlign = "center"; gg.textBaseline = "middle"
    for (let v = 0; v <= 80; v += 10) { const a = a0 + (a1 - a0) * (v / 80); gg.fillText(v, cx + Math.cos(a) * (r - H * 0.13), cy + Math.sin(a) * (r - H * 0.13)) }
    gg.fillStyle = "#fff"; gg.font = `600 ${H * 0.24}px system-ui`; gg.fillText(Math.round(mph), cx, cy - H * 0.02)
    gg.font = `${H * 0.07}px system-ui`; gg.fillStyle = "rgba(255,255,255,0.65)"; gg.fillText("mph", cx, cy + H * 0.15)
    // Right column: gear, rpm, fuel, damage.
    const x = W * 0.66, bw = W * 0.3
    const gear = t.speed < -0.1 || t.throttle < 0 ? "R" : Math.abs(t.speed) < 0.1 && t.throttle === 0 ? "N" : "A" + t.gear
    gg.textAlign = "left"; gg.fillStyle = "#fff"; gg.font = `600 ${H * 0.17}px system-ui`; gg.fillText(gear, x, H * 0.2)
    // Steering wheel position: a bar that fills left or right from the centre.
    { const sx = x + bw * 0.42, sw = bw * 0.58, cx2 = sx + sw / 2, sy = H * 0.18, w = clamp(t.wheel || 0, -1, 1)
      gg.fillStyle = "rgba(255,255,255,0.15)"; gg.fillRect(sx, sy, sw, H * 0.045)
      gg.fillStyle = "#ffcf3d"; gg.fillRect(w > 0 ? cx2 - (sw / 2) * w : cx2, sy, (sw / 2) * Math.abs(w), H * 0.045)
      gg.fillStyle = "#fff"; gg.fillRect(cx2 - 1, sy - H * 0.02, 2, H * 0.085)
      gg.fillStyle = "rgba(255,255,255,0.65)"; gg.font = `${H * 0.065}px system-ui`; gg.fillText("STEER", sx, sy - H * 0.06) }
    const bar = (y, label, f, color) => {
      gg.fillStyle = "rgba(255,255,255,0.65)"; gg.font = `${H * 0.065}px system-ui`; gg.fillText(label, x, y - H * 0.06)
      gg.fillStyle = "rgba(255,255,255,0.15)"; gg.fillRect(x, y, bw, H * 0.045)
      gg.fillStyle = color; gg.fillRect(x, y, bw * clamp(f, 0, 1), H * 0.045)
    }
    bar(H * 0.46, `RPM ${Math.round(t.rpm)}`, (t.rpm - 500) / 1600, t.rpm > 1800 ? "#ff6a4d" : "#8fd3ff")
    bar(H * 0.68, `FUEL ${Math.round((t.fuel / TANK) * 100)}%`, t.fuel / TANK, t.fuel / TANK < 0.15 ? "#ff6a4d" : "#7be08a")
    bar(H * 0.9, `DAMAGE ${Math.round(t.damage)}%`, t.damage / 100, "#ff9a4d")
  }

  // Messages.
  let toastTimer = 0
  function toast(html, ms = 3200) {
    const el = $("toast")
    el.innerHTML = html; el.classList.add("show")
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), ms)
  }
  function prompt(html) { const el = $("prompt"); if (el.innerHTML !== html) el.innerHTML = html; el.classList.toggle("show", !!html) }

  function showJobs(town, jobs, onPick, onClose) {
    const el = $("jobs")
    el.innerHTML = `<h2>${town.depot}</h2><p class="sub">Freight board · ${town.name}</p>` +
      jobs.map((j, i) => `<button class="job" data-i="${i}"><span class="key">${i + 1}</span><span class="what"><b>${j.cargo.name}</b>${j.cargo.fragile ? ' <em>fragile</em>' : ""}<br><small>to ${TOWNS[j.to].name} · ${(j.dist / 1609.34).toFixed(1)} mi · due ${clock(j.due)}</small></span><span class="pay">${money(j.pay)}</span></button>`).join("") +
      `<button class="close">Esc · Not now</button>`
    el.classList.add("show")
    el.querySelectorAll(".job").forEach((b) => (b.onclick = () => onPick(jobs[+b.dataset.i])))
    el.querySelector(".close").onclick = onClose
  }
  function hideJobs() { $("jobs").classList.remove("show") }

  function summary(html) {
    const el = $("summary")
    el.innerHTML = html; el.classList.add("show")
    setTimeout(() => el.classList.remove("show"), 6000)
  }

  function update(state, t, gps) {

    drawGauge(t)
    drawMinimap(t, gps, state.job ? state.job.to : null)
    if (state.showMap) drawBigMap(t, gps, state.job ? state.job.to : null)
    $("bigmap").classList.toggle("show", state.showMap)
    $("money").textContent = money(state.money)
    $("clock").textContent = `Day ${Math.floor(state.minutes / 1440) + 1} · ${clock(state.minutes)}`
    const j = state.job
    $("job").innerHTML = j
      ? `<div class="label">Delivering</div><b>${j.cargo.name}</b> → ${TOWNS[j.to].name}<br><span>${gps ? (gps.dist / 1609.34).toFixed(1) : "–"} mi left · due ${clock(j.due)}${state.minutes > j.due ? ' <em class="late">late</em>' : ""}</span>` +
        (gps && gps.inTown >= 0 && gps.inTown !== j.to ? `<div class="next">Take the road to <b>${TOWNS[gps.next].name}</b></div>` : "")
      : `<div class="label">No cargo</div>Find a depot (blue beam) and press <kbd>${primary("board")}</kbd> in its yard`
  }

  return { update, toast, prompt, showJobs, hideJobs, summary }
}
