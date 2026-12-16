// Sound, all synthesised with Web Audio: diesel engine, road and wind noise, horn, air brakes, chimes.
export function createAudio() {
  let ctx = null, master, engGain, filt, osc = [], road, roadGain, wind, windGain, hornGain, muted = false
  let lastSpeed = 0

  function noiseBuffer() {
    const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = b.getChannelData(0)
    let last = 0
    for (let i = 0; i < d.length; i++) { last = last * 0.97 + (Math.random() * 2 - 1) * 0.03; d[i] = last * 6 + (Math.random() * 2 - 1) * 0.15 }
    return b
  }
  function loop(buffer, type, freq, q) {
    const src = ctx.createBufferSource(); src.buffer = buffer; src.loop = true
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q
    const g = ctx.createGain(); g.gain.value = 0
    src.connect(f).connect(g).connect(master); src.start()
    return g
  }

  function start() {
    if (ctx) { ctx.resume(); return }
    ctx = new (window.AudioContext || window.webkitAudioContext)()
    master = ctx.createGain(); master.gain.value = 0.55; master.connect(ctx.destination)
    filt = ctx.createBiquadFilter(); filt.type = "lowpass"; filt.frequency.value = 400; filt.Q.value = 1.5
    engGain = ctx.createGain(); engGain.gain.value = 0
    filt.connect(engGain).connect(master)
    for (const [type, mul, vol] of [["sawtooth", 1, 0.35], ["square", 0.5, 0.25], ["sine", 0.5, 0.7], ["triangle", 2, 0.12]]) {
      const o = ctx.createOscillator(); o.type = type
      const g = ctx.createGain(); g.gain.value = vol
      o.connect(g).connect(filt); o.start()
      osc.push([o, mul])
    }
    const nb = noiseBuffer()
    roadGain = loop(nb, "bandpass", 300, 0.6)
    windGain = loop(nb, "highpass", 900, 0.4)
    hornGain = ctx.createGain(); hornGain.gain.value = 0
    const hf = ctx.createBiquadFilter(); hf.type = "lowpass"; hf.frequency.value = 1800
    hornGain.connect(master); hf.connect(hornGain)
    for (const f of [185, 233, 277]) { const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; o.connect(hf); o.start() }
  }

  function update({ rpm, throttle, speed, paved, braking }) {
    if (!ctx) return
    const t = ctx.currentTime, load = Math.abs(throttle)
    const fire = (rpm / 60) * 3
    for (const [o, mul] of osc) o.frequency.setTargetAtTime(fire * mul * 0.5, t, 0.05)
    filt.frequency.setTargetAtTime(220 + load * 700 + rpm * 0.25, t, 0.08)
    engGain.gain.setTargetAtTime(0.13 + load * 0.16, t, 0.1)
    const sp = Math.abs(speed)
    roadGain.gain.setTargetAtTime(Math.min(0.22, sp * 0.007) * (paved ? 1 : 2.4), t, 0.1)
    windGain.gain.setTargetAtTime(Math.min(0.12, (sp / 30) ** 2 * 0.12), t, 0.2)
    if (lastSpeed > 0.6 && sp < 0.05 && braking) hiss()
    lastSpeed = sp
  }

  function hiss() {
    if (!ctx) return
    const src = ctx.createBufferSource(); src.buffer = noiseBuffer()
    const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 2500
    const g = ctx.createGain(), t = ctx.currentTime
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7)
    src.connect(f).connect(g).connect(master); src.start(); src.stop(t + 0.8)
  }
  function horn(on) { if (ctx) hornGain.gain.setTargetAtTime(on ? 0.18 : 0, ctx.currentTime, 0.02) }
  function chime(notes = [660, 880], gap = 0.12) {
    if (!ctx) return
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * gap
      o.type = "sine"; o.frequency.value = f
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5)
      o.connect(g).connect(master); o.start(t); o.stop(t + 0.6)
    })
  }
  function bump(strength) {
    if (!ctx) return
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime
    o.type = "sine"; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(35, t + 0.3)
    g.gain.setValueAtTime(Math.min(0.6, 0.15 + strength * 0.04), t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35)
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.4)
  }
  function toggleMute() { muted = !muted; if (master) master.gain.value = muted ? 0 : 0.55; return muted }

  return { start, update, horn, hiss, chime, bump, toggleMute }
}
