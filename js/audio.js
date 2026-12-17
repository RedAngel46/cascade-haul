// Engine bed is a recording of a diesel semi with a trailer.
// Idle: Freesound 637916, kyles, CC0. Pulling away: Freesound 405085, kyles, CC0.
// The recordings carry their own pitch, so they stay nearly at the recorded speed.
// The firing note is noise pulsed at three beats a turn (an inline-six), from
// 30 Hz at 600 rpm to 105 Hz at 2,100. That chug follows the revs. A sped-up
// sample is what sounded like a tone.
// Road, wind, horn, turbo, air brakes and the engine brake sit around it.
export function createAudio() {
  let ctx = null, master, muted = false, lastRpm = 650, lastBrake = false, dipUntil = 0
  let engGain, filt, shelf
  let idleGain, haulGain, idleSrc, haulSrc
  let turboGain, turboFilt
  let roadGain, roadFilt, windGain, hornGain
  let fireOsc, fireFilt, fireLevel

  function noiseBuffer() {
    const b = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), d = b.getChannelData(0)
    let last = 0
    for (let i = 0; i < d.length; i++) { last = last * 0.98 + (Math.random() * 2 - 1) * 0.02; d[i] = last * 8 + (Math.random() * 2 - 1) * 0.08 }
    return b
  }

  // One spike at the top of each sawtooth cycle. The rest stays near zero,
  // so the noise becomes a thump instead of a hiss.
  function pulseCurve() {
    const n = 256, c = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1
      c[i] = Math.exp(-(((x - 0.92) * 7) ** 2))
    }
    return c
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

    // Firing note. Noise, gated once per combustion, then low-passed so it booms.
    const fireSrc = ctx.createBufferSource(); fireSrc.buffer = noiseBuffer(); fireSrc.loop = true
    fireFilt = ctx.createBiquadFilter(); fireFilt.type = "lowpass"; fireFilt.frequency.value = 240; fireFilt.Q.value = 0.7
    const fireGain = ctx.createGain(); fireGain.gain.value = 0
    fireLevel = ctx.createGain(); fireLevel.gain.value = 0.42
    const shaper = ctx.createWaveShaper(); shaper.curve = pulseCurve()
    fireOsc = ctx.createOscillator(); fireOsc.type = "sawtooth"; fireOsc.frequency.value = 30
    fireOsc.connect(shaper); shaper.connect(fireGain.gain)
    fireSrc.connect(fireFilt).connect(fireGain).connect(fireLevel).connect(engGain)
    fireSrc.start(); fireOsc.start()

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
      // Barely move the recordings. The pulse below carries the rev change.
      const rate = Math.min(1.06, 0.99 + Math.max(0, rpm - 640) / 18000)
      idleSrc.playbackRate.setTargetAtTime(rate, t, 0.15)
      haulSrc.playbackRate.setTargetAtTime(Math.min(1.08, rate * 1.02), t, 0.12)
      const heavy = loaded ? 1 : 0
      idleGain.gain.setTargetAtTime(0.62 * (1 - load * 0.55), t, 0.1)
      haulGain.gain.setTargetAtTime((0.04 + load * 0.7) * (heavy ? 1.15 : 0.7), t, 0.12)
      shelf.gain.setTargetAtTime(heavy ? 6 : 2.5, t, 0.2)
      filt.frequency.setTargetAtTime(340 + load * 420 - heavy * 40, t, 0.12)
      const fires = Math.min(105, Math.max(28, (rpm / 60) * 3))
      fireOsc.frequency.setTargetAtTime(fires, t, 0.05)
      // Engine brake: throttle shut, still turning fast. Sharper, emptier rap.
      const jake = load < 0.06 && rpm > 1300 && sp > 5
      fireFilt.type = jake ? "bandpass" : "lowpass"
      fireFilt.frequency.setTargetAtTime(jake ? 720 : 210 + load * 80, t, 0.08)
      fireFilt.Q.setTargetAtTime(jake ? 1.6 : 0.65, t, 0.08)
      fireLevel.gain.setTargetAtTime(jake ? 0.7 : 0.38 + load * 0.22, t, 0.08)
      // A rising rpm that suddenly falls, while the truck is still rolling, is a gear.
      if (lastRpm - rpm > 80 && sp > 3 && load > 0.12) dipUntil = t + 0.32
      const dipping = t < dipUntil
      const coast = sp > 3 && load < 0.08
      engGain.gain.setTargetAtTime((coast ? 0.4 : 0.78 + load * 0.2) * (dipping ? 0.42 : 1), t, dipping ? 0.04 : 0.1)
      const spool = Math.min(1, Math.max(0, (rpm - 900) / 800)) * (jake ? 0.35 : load)
      turboFilt.frequency.setTargetAtTime(900 + rpm * 0.45, t, 0.4)
      turboGain.gain.setTargetAtTime(spool * 0.05, t, spool > 0.15 ? 0.5 : 0.2)
      lastRpm = rpm
    }
    roadFilt.frequency.setTargetAtTime(paved ? 220 + sp * 9 : 140, t, 0.2)
    roadGain.gain.setTargetAtTime(Math.min(0.16, sp * 0.0055) * (paved ? 1 : 2.2) * (loaded ? 1.35 : 1), t, 0.12)
    windGain.gain.setTargetAtTime(sp > 10 ? Math.min(0.09, ((sp - 10) / 22) ** 2 * 0.09) : 0, t, 0.25)
    // Air dumps when the pedal comes back up. Applying the brakes is a shorter puff.
    if (lastBrake && !braking) hiss(0.22)
    else if (!lastBrake && braking && sp > 1) hiss(0.08)
    lastBrake = !!braking
  }

  function hiss(level = 0.22) {
    if (!ctx) return
    const src = ctx.createBufferSource(); src.buffer = noiseBuffer()
    const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 1800
    const g = ctx.createGain(), t = ctx.currentTime
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(Math.max(0.02, level), t + 0.03)
    g.gain.exponentialRampToValueAtTime(0.0001, t + (level > 0.12 ? 0.9 : 0.35))
    src.connect(f).connect(g).connect(master); src.start(); src.stop(t + 1.0)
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
