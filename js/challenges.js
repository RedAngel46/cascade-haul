// Challenges: a photo hunt at scenic spots, plus goals for exploring, visiting roadside places and
// delivering. Rewards are paid once. Progress is kept per career in this browser.
import { TOWNS, EDGES, SITES, edgePoint, terrainAt, WATER, HUB_R } from "./world.js"
import { ROAD_HALF } from "./roads.js"

export const CHALLENGE_KEY = "cascade-haul-challenges-v1"

// Photo spots: every town's Christmas tree, and one lake or valley view along each highway.
export const PHOTO_SPOTS = []
TOWNS.forEach((t, i) => PHOTO_SPOTS.push({ id: "tree" + i, name: `The Christmas tree in ${t.name}`, hint: `Stop at the square in ${t.name} and face the tree`, x: t.x, z: t.z, lx: t.x, lz: t.z, radius: HUB_R + 25, town: i }))
EDGES.forEach((E, e) => {
  let best = null, bw = -1
  for (let s = E.len * 0.2; s < E.len * 0.8; s += 20) {
    const p = edgePoint(e, s)
    for (const side of [1, -1]) {
      const nx = p.tz * side, nz = -p.tx * side
      let wet = 0
      for (let d = 40; d <= 160; d += 30) if (terrainAt(p.x + nx * d, p.z + nz * d) < WATER) wet++
      const near = SITES.some((S) => S.e === e && Math.abs(S.s - s) < 160)
      const score = wet - (near ? 10 : 0)
      if (score > bw) { bw = score; best = { p, nx, nz, s, wet } }
    }
  }
  const { p, nx, nz } = best, A = TOWNS[E.a].name, B = TOWNS[E.b].name
  PHOTO_SPOTS.push({ id: "view" + e, name: best.wet ? `Lake view between ${A} and ${B}` : `Valley view between ${A} and ${B}`,
    hint: `On the road from ${A} to ${B}: stop by the camera sign and look out over the ${best.wet ? "water" : "valley"}`,
    x: p.x + nx * (ROAD_HALF + 4), z: p.z + nz * (ROAD_HALF + 4), lx: p.x + nx * 110, lz: p.z + nz * 110, radius: 45, e, s: best.s, side: nx })
})

export function loadChallenges() {
  try { const c = JSON.parse(localStorage.getItem(CHALLENGE_KEY)); if (c && c.photos && c.claimed) return { visited: {}, ...c } } catch { /* fresh */ }
  return { photos: {}, claimed: {}, visited: {} }
}
export function storeChallenges(c) {
  try { localStorage.setItem(CHALLENGE_KEY, JSON.stringify(c)) } catch {
    // Storage full: keep progress, drop the oldest pictures.
    const ids = Object.keys(c.photos); if (ids.length) { c.photos[ids[0]] = "taken"; storeChallenges(c) }
  }
}

/** Goals besides photos: [key, title, progress 0..1 text, reward]. */
export function goals(c, stats) {
  const sites = SITES.filter((S) => S.kind === "rest" || S.kind === "truckstop")
  const visited = sites.filter((S) => c.visited[S.id]).length
  const photos = PHOTO_SPOTS.filter((p) => c.photos[p.id]).length
  const rev = (c.parks && c.parks.reverse) || 0
  return [
    ["park-rev-15", "Achievement · Reverse pro: 15 reverse parkings", Math.min(1, rev / 15), `${rev} of 15`, 1500],
    ["photo-3", "Achievement · Sightseer: 3 photos", Math.min(1, photos / 3), `${photos} of 3`, 300],
    ["photo-7", "Achievement · Photographer: 7 photos", Math.min(1, photos / 7), `${photos} of 7`, 750],
    ["photo-all", "Achievement · Picture perfect: every spot", photos / PHOTO_SPOTS.length, `${photos} of ${PHOTO_SPOTS.length}`, 2000],
    ["discover-all", "Achievement · Explorer: discover every place", stats.discovered, `${Math.round(stats.discovered * 100)}%`, 1500],
    ["roads-25", "Drive a quarter of all roads", Math.min(1, stats.driven / 0.25), `${Math.round(stats.driven * 100)}%`, 500],
    ["roads-50", "Drive half of all roads", Math.min(1, stats.driven / 0.5), `${Math.round(stats.driven * 100)}%`, 1000],
    ["roads-95", "Drive every road", Math.min(1, stats.driven / 0.95), `${Math.round(stats.driven * 100)}%`, 3000],
    ["stops", "Stop at every rest area and truck stop", visited / sites.length, `${visited} of ${sites.length}`, 600],
    ["deliv-5", "Make 5 deliveries", Math.min(1, stats.deliveries / 5), `${stats.deliveries} of 5`, 500],
    ["deliv-25", "Make 25 deliveries", Math.min(1, stats.deliveries / 25), `${stats.deliveries} of 25`, 2500],
  ]
}
