// Your garage at home: parking spaces for the trucks you own. You start with 3 spaces and the truck you picked,
// can expand to 5 spaces, buy more trucks into empty spaces, sell one, repaint and pick which one you drive.
// Each truck keeps its own fuel, damage and miles.

export const GARAGE_KEY = "cascade-haul-garage-v1"
export const GARAGE = { start: 3, max: 5, expandPrice: 5000, truckPrice: 6000, sellBack: 0.5 }
export const IMG = { aero: "images/truck-aero.jpg", longhood: "images/truck-longhood.jpg", longnose: "images/truck-longnose.jpg" }

export function defaultGarage(TRUCKS, pickId) {
  // A new career starts with one truck: the one you picked. Buy more at a dealer.
  const t = TRUCKS.find((s) => s.id === pickId) || TRUCKS[0]
  return { spaces: GARAGE.start, trucks: [{ id: t.id, paint: t.paint, fuel: null, damage: 0, odo: 0 }], driving: 0 }
}
export function loadGarage(TRUCKS, pickId) {
  try {
    const g = JSON.parse(localStorage.getItem(GARAGE_KEY))
    if (g && Array.isArray(g.trucks) && g.trucks.length) {
      g.trucks = g.trucks.filter((t) => TRUCKS.some((s) => s.id === t.id))
      g.spaces = Math.min(GARAGE.max, Math.max(GARAGE.start, g.spaces | 0))
      g.driving = Math.min(g.trucks.length - 1, Math.max(0, g.driving | 0))
      if (g.trucks.length) return g
    }
  } catch { /* fall through */ }
  return defaultGarage(TRUCKS, pickId)
}
export function storeGarage(g) { try { localStorage.setItem(GARAGE_KEY, JSON.stringify(g)) } catch { /* ignore */ } }

/**
 * The garage screen. `api` connects it to the game:
 *   money(), spend(n), fmt(n), home() → town name, tank → full tank,
 *   swap(entry) → error text or null (moves you to the garage if needed and swaps the truck),
 *   repaint(entry), changed(), closed().
 */
export function createGarageScreen(root, g, { TRUCKS, PAINTS, truckSpec }, api) {
  let buying = -1
  const pct = (v) => `${Math.round(v)}%`
  function tile(i) {
    if (i >= g.spaces) {
      const first = i === g.spaces
      return `<div class="gspace locked"><div class="glock">🔒</div><b>Locked space</b>
        ${first ? `<button data-act="expand" class="primary">Expand to ${GARAGE.max} spaces · ${api.fmt(GARAGE.expandPrice)}</button>` : "<span>Comes with the expansion</span>"}</div>`
    }
    const e = g.trucks[i]
    if (!e) {
      if (buying === i) return `<div class="gspace empty buying"><b>Buy a truck</b>
        ${TRUCKS.map((t) => `<button data-act="buy" data-id="${t.id}"><b>${t.name}</b><span>${api.fmt(GARAGE.truckPrice)}</span></button>`).join("")}
        <button data-act="cancel" class="ghost">Cancel</button></div>`
      return `<div class="gspace empty"><b>Empty space</b><span>Park another truck here</span><button data-act="shop" data-i="${i}">Buy a truck</button></div>`
    }
    const s = truckSpec(e.id), on = i === g.driving
    const fuel = e.fuel == null ? 100 : (e.fuel / api.tank) * 100
    return `<div class="gspace truck${on ? " on" : ""}">
      <div class="gimg" style="background-image:url(${IMG[e.id] || IMG.aero})"><i style="background:${e.paint}"></i>${on ? "<em>Driving</em>" : ""}</div>
      <b>${s.name}</b><span>${s.blurb}</span>
      <div class="gstats"><span>Fuel ${pct(fuel)}</span><span>Damage ${pct(e.damage || 0)}</span><span>${Math.round((e.odo || 0) / 1609)} mi</span></div>
      <div class="paints small">${PAINTS.map((c) => `<button data-act="paint" data-i="${i}" data-paint="${c}" title="${c}" class="${c === e.paint ? "on" : ""}" style="background:${c}"></button>`).join("")}</div>
      <div class="gbtns">${on ? `<button disabled>In use</button>` : `<button data-act="drive" data-i="${i}" data-truck="${e.id}" class="primary">Drive this truck</button>`}
      ${on || g.trucks.length < 2 ? "" : `<button data-act="sell" data-i="${i}" class="ghost">Sell · ${api.fmt(GARAGE.truckPrice * GARAGE.sellBack)}</button>`}</div></div>`
  }
  function render(msg = "") {
    const used = g.trucks.length
    root.innerHTML = `<div class="card garage-card">
      <div class="ghead"><div><div class="brand small-brand">Your garage</div><p class="tag">${api.home()} · ${used} of ${g.spaces} spaces used · balance <b>${api.fmt(api.money())}</b></p></div>
      <button data-act="close" class="ghost">Close</button></div>
      <div class="ggrid">${Array.from({ length: GARAGE.max }, (_, i) => tile(i)).join("")}</div>
      <p class="gmsg">${msg || "Pick the truck you want to drive. Swapping happens at your garage: if you're on the road, we bring you there."}</p></div>`
  }
  root.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-act]"); if (!b) return
    const act = b.dataset.act, i = +b.dataset.i
    let msg = ""
    if (act === "close") { root.hidden = true; buying = -1; return api.closed() }
    if (act === "shop") buying = i
    if (act === "cancel") buying = -1
    if (act === "expand") {
      if (api.money() < GARAGE.expandPrice) msg = `You need ${api.fmt(GARAGE.expandPrice)} to expand. Haul a few more loads first.`
      else { api.spend(GARAGE.expandPrice); g.spaces = GARAGE.max; msg = `Garage expanded: ${GARAGE.max} spaces.` }
    }
    if (act === "buy") {
      if (api.money() < GARAGE.truckPrice) msg = `You need ${api.fmt(GARAGE.truckPrice)} for a new truck.`
      else if (g.trucks.length >= g.spaces) msg = "No free space. Expand the garage or sell a truck."
      else { const s = truckSpec(b.dataset.id); api.spend(GARAGE.truckPrice); g.trucks.push({ id: s.id, paint: s.paint, fuel: null, damage: 0, odo: 0 }); buying = -1; msg = `${s.name} parked in your garage.` }
    }
    if (act === "sell" && i !== g.driving && g.trucks[i]) {
      const [e] = g.trucks.splice(i, 1); if (i < g.driving) g.driving--
      api.spend(-GARAGE.truckPrice * GARAGE.sellBack); msg = `${truckSpec(e.id).name} sold.`
    }
    if (act === "paint" && g.trucks[i]) { g.trucks[i].paint = b.dataset.paint; if (i === g.driving) api.repaint(g.trucks[i]) }
    if (act === "drive" && g.trucks[i]) {
      const err = api.swap(i)
      msg = err || `You're now driving the ${truckSpec(g.trucks[i].id).name}.`
    }
    storeGarage(g); api.changed(); render(msg)
  })
  return {
    open() { buying = -1; render(); root.hidden = false },
    get isOpen() { return !root.hidden },
    render,
  }
}
