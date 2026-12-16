// Engine is a recording of a diesel semi with a trailer, not a tone.
// Idle: Freesound 637916, kyles, CC0. Pulling away: Freesound 405085, kyles, CC0.
// Rate only nudges with rpm. Throttle and a loaded trailer change the mix.
// Road, wind, horn and air brakes stay around it.
export function createAudio() {
  let ctx = null, master, muted = false, lastSpeed = 0
  let engGain, filt, shelf
  let idleGain, haulGain, idleSrc, haulSrc
  let turboGain, turboFilt
  let roadGain, roadFilt, windGain, hornGain

  function noiseBuffer() {
    const b = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), d = b.getChannelData(0)
    let last = 0
    for (let i = 0; i < d.length; i++) { last = last * 0.98 + (Math.random() * 2 - 1) * 0.02; d[i] = last * 8 + (Math.random() * 2 - 1) * 0.08 }
    return b
  }

  function loop(buffer, gainNode) {
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.loop = true
    src.connect(gainNode)
    src.start()
    return src
  }

  async function loadEngine() {
    const files = ["../audio/engine-idle.wav", "../audio/engine-haul.wav"]
    const buffers = await Promise.all(files.map(async (file) => {
      const res = await fetch(new URL(file, import.meta.url))
      if (!res.ok) throw new Error(file)
      return ctx.decodeAudioData(await res.arrayBuffer())
    }))
    idleGain = ctx.createGain(); idleGain.gain.value = 0
    haulGain = ctx.createGain(); haulGain.gain.value = 0
    idleGain.connect(shelf)
    haulGain.connect(shelf)
    idleSrc = loop(buffers[0], idleGain)
    haulSrc = loop(buffers[1], haulGain)
  }

  function start() {
    if (ctx) { ctx.resume(); return }
    ctx = new (window.AudioContext || window.webkitAudioContext)()
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.55; master.connect(ctx.destination)

    filt = ctx.createBiquadFilter(); filt.type = "lowpass"; filt.frequency.value = 900; filt.Q.value = 0.5
    shelf = ctx.createBiquadFilter(); shelf.type = "lowshelf"; shelf.frequency.value = 160; shelf.gain.value = 0
    engGain = ctx.createGain(); engGain.gain.value = 0
    shelf.connect(filt).connect(engGain).connect(master)

    // Turbo is a band of noise, not a whistle tone. It lags the throttle.
    const turboSrc = ctx.createBufferSource(); turboSrc.buffer = noiseBuffer(); turboSrc.loop = true
    turboFilt = ctx.createBiquadFilter(); turboFilt.type = "bandpass"; turboFilt.frequency.value = 1400; turboFilt.Q.value = 4
    turboGain = ctx.createGain(); turboGain.gain.value = 0
    turboSrc.connect(turboFilt).connect(turboGain).connect(master); turboSrc.start()

    const nb = noiseBuffer()
    const roadSrc = ctx.createBufferSource(); roadSrc.buffer = nb; roadSrc.loop = true
    roadFilt = ctx.createBiquadFilter(); roadFilt.type = "bandpass"; roadFilt.frequency.value = 240; roadFilt.Q.value = 0.7
    roadGain = ctx.createGain(); roadGain.gain.value = 0
    roadSrc.connect(roadFilt).connect(roadGain).connect(master); roadSrc.start()
    const windSrc = ctx.createBufferSource(); windSrc.buffer = nb; windSrc.loop = true
    const windFilt = ctx.createBiquadFilter(); windFilt.type = "highpass"; windFilt.frequency.value = 700
    windGain = ctx.createGain(); windGain.gain.value = 0
    windSrc.connect(windFilt).connect(windGain).connect(master); windSrc.start()

    hornGain = ctx.createGain(); hornGain.gain.value = 0
    const hf = ctx.createBiquadFilter(); hf.type = "lowpass"; hf.frequency.value = 1600
    hornGain.connect(master); hf.connect(hornGain)
    for (const f of [185, 233, 277]) { const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; o.connect(hf); o.start() }

    loadEngine().catch(() => {})
  }

  function update({ rpm, throttle, speed, paved, braking, loaded }) {
    if (!ctx) return
    const t = ctx.currentTime, load = Math.min(1, Math.abs(throttle)), sp = Math.abs(speed)
    if (idleSrc) {
      // Stay near the recorded speed. A big pitch shift is what made it sound like a tone.
      const rate = Math.min(1.22, 0.98 + Math.max(0, rpm - 640) / 7000)
      idleSrc.playbackRate.setTargetAtTime(rate, t, 0.12)
      haulSrc.playbackRate.setTargetAtTime(Math.min(1.28, rate * 1.05), t, 0.1)
      const heavy = loaded ? 1 : 0
      idleGain.gain.setTargetAtTime(0.85 * (1 - load * 0.45), t, 0.1)
      haulGain.gain.setTargetAtTime((0.05 + load * 0.95) * (heavy ? 1.2 : 0.72), t, 0.12)
      shelf.gain.setTargetAtTime(heavy ? 7 : 1.5, t, 0.2)
      filt.frequency.setTargetAtTime(520 + load * 1400 + (rpm - 600) * 0.15 - heavy * 80, t, 0.12)
      const coast = sp > 3 && load < 0.08
      engGain.gain.setTargetAtTime(coast ? 0.28 : 0.72 + load * 0.35, t, 0.1)
      const spool = load * Math.min(1, Math.max(0, (rpm - 1100) / 700))
      turboFilt.frequency.setTargetAtTime(1100 + rpm * 0.55, t, 0.35)
      turboGain.gain.setTargetAtTime(spool * 0.045, t, spool > 0.15 ? 0.45 : 0.18)
    }
    roadFilt.frequency.setTargetAtTime(paved ? 220 + sp * 9 : 140, t, 0.2)
    roadGain.gain.setTargetAtTime(Math.min(0.16, sp * 0.0055) * (paved ? 1 : 2.2) * (loaded ? 1.35 : 1), t, 0.12)
    windGain.gain.setTargetAtTime(sp > 10 ? Math.min(0.09, ((sp - 10) / 22) ** 2 * 0.09) : 0, t, 0.25)
    if (lastSpeed > 0.6 && sp < 0.05 && braking) hiss()
    lastSpeed = sp
  }

  function hiss() {
    if (!ctx) return
    const src = ctx.createBufferSource(); src.buffer = noiseBuffer()
    const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 2200
    const g = ctx.createGain(), t = ctx.currentTime
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.04); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.85)
    src.connect(f).connect(g).connect(master); src.start(); src.stop(t + 0.9)
  }
  function horn(on) { if (ctx) hornGain.gain.setTargetAtTime(on ? 0.16 : 0, ctx.currentTime, 0.03) }
  function chime(notes = [660, 880], gap = 0.12) {
    if (!ctx) return
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * gap
      o.type = "sine"; o.frequency.value = f
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45)
      o.connect(g).connect(master); o.start(t); o.stop(t + 0.55)
    })
  }
  function bump(strength) {
    if (!ctx) return
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime
    o.type = "sine"; o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(32, t + 0.28)
    g.gain.setValueAtTime(Math.min(0.5, 0.12 + strength * 0.035), t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32)
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.36)
  }
  function toggleMute() { muted = !muted; if (master) master.gain.value = muted ? 0 : 0.55; return muted }

  return { start, update, horn, hiss, chime, bump, toggleMute }
}
