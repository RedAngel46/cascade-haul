// Keyboard bindings. Two keys per action, saved in this browser. Defaults match the original layout.

const STORE = "cascade-haul-binds-v1"

export const ACTIONS = [
  { id: "throttle", label: "Drive" },
  { id: "reverse", label: "Brake and reverse" },
  { id: "left", label: "Steer left" },
  { id: "right", label: "Steer right" },
  { id: "brake", label: "Parking brake" },
  { id: "board", label: "Freight board and deliver" },
  { id: "fuel", label: "Refuel" },
  { id: "repair", label: "Repair" },
  { id: "garage", label: "Your garage (at home)" },
  { id: "photo", label: "Take a photo" },
  { id: "tour", label: "Video tour of this place" },
  { id: "camera", label: "Camera" },
  { id: "map", label: "Map" },
  { id: "horn", label: "Horn" },
  { id: "pause", label: "Menu" },
]

const DEFAULTS = {
  throttle: ["KeyW", "ArrowUp"],
  reverse: ["KeyS", "ArrowDown"],
  left: ["KeyA", "ArrowLeft"],
  right: ["KeyD", "ArrowRight"],
  brake: ["Space", ""],
  board: ["KeyE", ""],
  fuel: ["KeyF", ""],
  repair: ["KeyR", ""],
  garage: ["KeyG", ""],
  photo: ["KeyK", ""],
  tour: ["KeyV", ""],
  camera: ["KeyC", ""],
  map: ["KeyM", ""],
  horn: ["KeyH", ""],
  pause: ["Escape", "KeyP"],
}

const NAMES = {
  Space: "Space", Escape: "Esc", ShiftLeft: "Shift", ShiftRight: "R-Shift",
  ControlLeft: "Ctrl", ControlRight: "R-Ctrl", AltLeft: "Alt", AltRight: "R-Alt",
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→",
  Enter: "Enter", Backspace: "Bksp", Tab: "Tab",
}

const binds = {}
for (const id of Object.keys(DEFAULTS)) binds[id] = DEFAULTS[id].slice()

export function loadBinds() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "null")
    if (saved) for (const id of Object.keys(DEFAULTS)) {
      const row = saved[id]
      if (Array.isArray(row) && row.length === 2 && row.every((c) => c === "" || typeof c === "string")) binds[id] = row.slice()
    }
  } catch { /* keep defaults */ }
}

function persist() {
  try { localStorage.setItem(STORE, JSON.stringify(binds)) } catch { /* private mode */ }
}

export function resetBinds() {
  for (const id of Object.keys(DEFAULTS)) binds[id] = DEFAULTS[id].slice()
  persist()
}

export function codes(id) { return binds[id] }
export function held(id, keys) { return binds[id].some((c) => c && keys.has(c)) }
export function hit(id, code) { return binds[id].includes(code) }

export function label(code) {
  if (!code) return "—"
  if (NAMES[code]) return NAMES[code]
  if (code.startsWith("Key")) return code.slice(3)
  if (code.startsWith("Digit")) return code.slice(5)
  if (code.startsWith("Numpad")) return "Num " + code.slice(6)
  return code.replace(/([a-z])([A-Z])/g, "$1 $2")
}

export function primary(id) { return label(binds[id].find(Boolean) || "") }

/** Put `code` in this slot and take it off every other action. */
export function setSlot(id, slot, code) {
  for (const k of Object.keys(binds)) binds[k] = binds[k].map((c) => (c === code ? "" : c))
  binds[id][slot] = code
  if (!binds[id].some(Boolean)) binds[id][slot] = code
  persist()
}
