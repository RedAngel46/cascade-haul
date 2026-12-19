// Truck Center: workshop (repair, paint, engine, gearbox, axles, rims, cab extras) and, in some towns,
// a dealer with new trucks and used ones (more miles and wear, sometimes upgraded, cheaper).
// Every town has a Truck Center workshop; highway truck stops have a workshop too.
// Upgrades live on each garage truck as `tune`; the physics reads them from truck.tune.

export const PARTS = {
  engine: { label: "Engine", items: [
    { name: "Stock 450 hp", note: "Factory engine", price: 0, power: 1, fuel: 1 },
    { name: "Tuned 500 hp", note: "+12% pull, a little thirstier", price: 4000, power: 1.12, fuel: 1.04 },
    { name: "Big-bore 565 hp", note: "+25% pull for heavy loads and hills", price: 9000, power: 1.25, fuel: 1.1 },
  ] },
  gearbox: { label: "Transmission", items: [
    { name: "10-speed", note: "Slower shifts, cheap", price: 1200, shift: 0.34, pull: 0.97 },
    { name: "12-speed automated", note: "Factory gearbox", price: 0, shift: 0.22, pull: 1 },
    { name: "18-speed", note: "Quick, close shifts: +6% pull from a stop", price: 3500, shift: 0.13, pull: 1.06 },
  ] },
  axle: { label: "Rear axles", items: [
    { name: "Tall 3.36 ratio", note: "Higher top speed, saves fuel, less pull", price: 1800, top: 1.06, pull: 0.94, fuel: 0.95 },
    { name: "Standard 3.55 ratio", note: "Factory axles", price: 0, top: 1, pull: 1, fuel: 1 },
    { name: "Heavy-haul 3.90 ratio", note: "+10% pull, lower top speed", price: 1800, top: 0.92, pull: 1.1, fuel: 1.05 },
  ] },
  rims: { label: "Wheels", items: [
    { name: "Factory rims", note: "As delivered", price: 0, color: null },
    { name: "Polished aluminium", note: "Mirror shine", price: 900, color: "#f2f4f6" },
    { name: "Gloss black", note: "Dark and mean", price: 700, color: "#17191b" },
    { name: "White steel", note: "Old-school work truck", price: 400, color: "#e9e6dd" },
    { name: "Gold", note: "Show truck", price: 1500, color: "#d4a640" },
  ] },
  freshener: { label: "Air freshener", items: [
    { name: "None", note: "", price: 0, color: null },
    { name: "Pine tree", note: "Green, hangs from the mirror", price: 15, color: "#2f8a3e" },
    { name: "Vanilla", note: "Cream", price: 15, color: "#efe0b4" },
    { name: "Cherry", note: "Red", price: 15, color: "#c8243a" },
    { name: "New car", note: "Black", price: 15, color: "#1f2226" },
  ] },
  pillow: { label: "Pillows", items: [
    { name: "None", note: "", price: 0, color: null },
    { name: "Grey pillow", note: "On the passenger seat and the bed", price: 40, color: "#8d9399" },
    { name: "Red pillow", note: "On the passenger seat and the bed", price: 40, color: "#a8262c" },
    { name: "Blue pillow", note: "On the passenger seat and the bed", price: 40, color: "#2c5aa0" },
    { name: "Cream pillow", note: "On the passenger seat and the bed", price: 40, color: "#e8dcc2" },
  ] },
}
export const STOCK = { engine: 0, gearbox: 1, axle: 1, rims: 0, freshener: 0, pillow: 0 }
export const tuneOf = (e) => ({ ...STOCK, ...(e && e.tune) })
/** Multipliers the physics uses. */
export function tuneEffects(tune) {
  const t = { ...STOCK, ...tune }, E = PARTS.engine.items[t.engine], G = PARTS.gearbox.items[t.gearbox], A = PARTS.axle.items[t.axle]
  return { power: E.power * G.pull * A.pull, top: A.top, fuel: E.fuel * A.fuel, shift: G.shift }
}
export const NEW_PRICE = { aero: 7500, longhood: 7000, longnose: 6500 }
const PERF = ["engine", "gearbox", "axle"]

/** Used trucks for sale at a dealer today: the same each time you visit that day. */
export function usedOffers(TRUCKS, PAINTS, ti, day) {
  let s = (ti * 7919 + day * 104729) >>> 0
  const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
  return Array.from({ length: 3 }, () => {
    const spec = TRUCKS[Math.floor(r() * TRUCKS.length)]
    const miles = Math.round(120000 + r() * 580000), damage = Math.round(5 + r() * 30)
    const tune = { ...STOCK }
    if (r() < 0.35) tune.engine = 1 + Math.floor(r() * 2)
    if (r() < 0.25) tune.gearbox = r() < 0.5 ? 0 : 2
    if (r() < 0.25) tune.axle = r() < 0.5 ? 0 : 2
    if (r() < 0.4) tune.rims = 1 + Math.floor(r() * 4)
    const extra = PERF.reduce((n, k) => n + PARTS[k].items[tune[k]].price, 0) * 0.5
    const price = Math.round(((NEW_PRICE[spec.id] || 7000) * (0.78 - miles / 1600000) * (1 - damage / 200) + extra) / 50) * 50
    return { id: spec.id, paint: PAINTS[Math.floor(r() * PAINTS.length)], miles, damage, tune, price }
  })
}

/**
 * The Truck Center screen. api:
 *   money(), spend(n), fmt(n), entry() → garage entry you drive, truck() → live truck,
 *   repairPrice, place() → { name, dealer, ti, day }, hasTrailer(),
 *   applied(entry) (look and physics), bought(entry) → message, freeSpace() → bool, closed().
 */
export function createShopScreen(root, { TRUCKS, PAINTS, truckSpec, IMG }, api) {
  let tab = "work", msg = ""
  const P = (n) => (n ? api.fmt(n) : "Free")
  function workTab() {
    const e = api.entry(), t = api.truck(), tune = tuneOf(e), dmg = Math.round(t.damage)
    const part = (k) => `<div class="sh-part"><h4>${PARTS[k].label}</h4>${PARTS[k].items.map((it, i) => {
      const on = tune[k] === i
      const sw = it.color ? `<i style="background:${it.color}"></i>` : ""
      return `<button data-act="part" data-k="${k}" data-i="${i}" class="${on ? "on" : ""}">${sw || "<i class='none'></i>"}<span class="nm"><b>${it.name}</b>${it.note ? `<small>${it.note}</small>` : ""}</span><em>${on ? "Fitted" : P(it.price)}</em></button>`
    }).join("")}</div>`
    return `<div class="sh-row">
        <div class="sh-box"><h4>Repair</h4><p>${dmg ? `Damage ${dmg}%` : "No damage"}</p>
          ${dmg ? `<button data-act="repair" class="primary">Repair all · ${api.fmt(dmg * api.repairPrice)}</button>` : ""}</div>
        <div class="sh-box"><h4>Paint · ${api.fmt(600)}</h4><div class="paints">${PAINTS.map((c) => `<button data-act="paint" data-paint="${c}" class="${c === e.paint ? "on" : ""}" style="background:${c}" title="${c}"></button>`).join("")}</div></div>
      </div>
      <div class="sh-parts">${["engine", "gearbox", "axle", "rims", "freshener", "pillow"].map(part).join("")}</div>`
  }
  function dealerTab() {
    const pl = api.place(), used = usedOffers(TRUCKS, PAINTS, pl.ti, pl.day)
    const card = (o, kind, i) => {
      const s = truckSpec(o.id), ups = PERF.filter((k) => o.tune[k] !== STOCK[k]).map((k) => PARTS[k].items[o.tune[k]].name)
      return `<div class="sh-truck"><div class="gimg" style="background-image:url(${IMG[o.id] || ""})"><i style="background:${o.paint}"></i>${kind === "used" ? "<em>Used</em>" : "<em class='new'>New</em>"}</div>
        <b>${s.name}</b><span>${kind === "used" ? `${Math.round(o.miles / 1000)}k mi · damage ${o.damage}%` : s.blurb}</span>
        ${ups.length ? `<span class="ups">${ups.join(" · ")}</span>` : ""}
        <button data-act="buy" data-kind="${kind}" data-i="${i}" class="primary">Buy · ${api.fmt(o.price)}</button></div>`
    }
    return `<h4>New trucks</h4><div class="sh-trucks">${TRUCKS.map((s, i) => card({ id: s.id, paint: s.paint, tune: STOCK, price: NEW_PRICE[s.id] || 7000 }, "new", i)).join("")}</div>
      <h4>Used trucks · today's offers</h4><div class="sh-trucks">${used.map((o, i) => card(o, "used", i)).join("")}</div>
      <p class="gmsg">Your new truck goes into your garage, and you drive it away from here when you're not hauling a trailer.</p>`
  }
  function render() {
    const pl = api.place()
    root.innerHTML = `<div class="card shop-card">
      <div class="ghead"><div><div class="brand small-brand">${pl.name}</div><p class="tag">Balance <b>${api.fmt(api.money())}</b> · ${truckSpec(api.entry().id).name}</p></div>
      <button data-act="close" class="ghost">Esc · Close</button></div>
      <div class="sh-tabs"><button data-act="tab" data-t="work" class="${tab === "work" ? "on" : ""}">Workshop</button>${pl.dealer ? `<button data-act="tab" data-t="dealer" class="${tab === "dealer" ? "on" : ""}">Dealer</button>` : ""}</div>
      ${tab === "dealer" && pl.dealer ? dealerTab() : workTab()}
      <p class="gmsg sh-msg">${msg}</p></div>`
  }
  root.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-act]"); if (!b) return
    const act = b.dataset.act, e = api.entry(), t = api.truck()
    msg = ""
    if (act === "close") return close()
    if (act === "tab") tab = b.dataset.t
    if (act === "repair") {
      const cost = Math.round(t.damage) * api.repairPrice
      if (api.money() < cost) msg = `You need ${api.fmt(cost)} for the repair.`
      else { api.spend(cost); api.repaired(); msg = "Repaired: good as new." }
    }
    if (act === "paint" && b.dataset.paint !== e.paint) {
      if (api.money() < 600) msg = "Paint costs $600."
      else { api.spend(600); e.paint = b.dataset.paint; api.applied(e); msg = "Fresh paint." }
    }
    if (act === "part") {
      const k = b.dataset.k, i = +b.dataset.i, it = PARTS[k].items[i], tune = tuneOf(e)
      if (tune[k] !== i) {
        if (api.money() < it.price) msg = `You need ${api.fmt(it.price)} for the ${it.name}.`
        else { api.spend(it.price); e.tune = { ...tune, [k]: i }; api.applied(e); msg = `${it.name} fitted.` }
      }
    }
    if (act === "buy") {
      const pl = api.place(), i = +b.dataset.i
      const o = b.dataset.kind === "new" ? { id: TRUCKS[i].id, paint: TRUCKS[i].paint, miles: 0, damage: 0, tune: { ...STOCK }, price: NEW_PRICE[TRUCKS[i].id] || 7000 } : usedOffers(TRUCKS, PAINTS, pl.ti, pl.day)[i]
      if (api.money() < o.price) msg = `You need ${api.fmt(o.price)} for this truck.`
      else if (!api.freeSpace()) msg = "Your garage is full. Expand it or sell a truck first."
      else { api.spend(o.price); msg = api.bought({ id: o.id, paint: o.paint, fuel: null, damage: o.damage, odo: o.miles * 1609, tune: o.tune }) }
    }
    render()
  })
  function close() { root.hidden = true; api.closed() }
  return { open() { tab = "work"; msg = ""; render(); root.hidden = false }, close, get isOpen() { return !root.hidden } }
}
