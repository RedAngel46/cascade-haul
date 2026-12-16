// Sound, synthesised with Web Audio. The engine is a six-cylinder diesel:
// a low firing pulse, a muffled exhaust overtone, a light knock, and a turbo
// whistle that lags behind the throttle. Road, wind, horn and air brakes sit around it.
export function createAudio() {
  let ctx = null, master, muted = false, lastSpeed = 0
  let engGain, filt, rumble, body, knock, knockGain, turbo, turboGain, lfo, lfoDepth
  let roadGain, roadFilt, windGain, hornGain

  function noiseBuffer() {
    const b = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), d = b.getChannelData(0)
    let last = 0
    for (let i = 0; i < d.length; i++) { last = last * 0.98 + (Math.random() * 2 - 1) * 0.02; d[i] = last * 8 + (Math.random() * 2 - 1) * 0.08 }
    return b
  }
  function tone(type, vol) {
    const o = ctx.createOscillator(); o.type = type
    const g = ctx.createGain(); g.gain.value = vol
    o.connect(g); o.start()
    return [o, g]
  }

  function start() {
    if (ctx) { ctx.resume(); return }
    ctx = new (window.AudioContext || window.webkitAudioContext)()
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.42; master.connect(ctx.destination)

    filt = ctx.createBiquadFilter(); filt.type = "lowpass"; filt.frequency.value = 200; filt.Q.value = 0.6
    engGain = ctx.createGain(); engGain.gain.value = 0
    filt.connect(engGain).connect(master)

    ;[rumble] = [tone("sine", 0.7)].map(([o, g]) => { g.connect(filt); return o })
    ;[body] = [tone("triangle", 0.28)].map(([o, g]) => { g.connect(filt); return o })
    const knockFilt = ctx.createBiquadFilter(); knockFilt.type = "highpass"; knockFilt.frequency.value = 420
    knockGain = ctx.createGain(); knockGain.gain.value = 0.04
    ;[knock] = [tone("square", 1)].map(([o, g]) => { g.gain.value = 0.2; g.connect(knockFilt).connect(knockGain).connect(engGain); return o })

    turboGain = ctx.createGain(); turboGain.gain.value = 0
    ;[turbo] = [tone("sine", 1)].map(([o, g]) => { g.connect(turboGain).connect(master); return o })

    // A slow wobble on the firing rate, only really there at idle.
    lfo = ctx.createOscillator(); lfo.type = "sine"; lfo.frequency.value = 2.2
    lfoDepth = ctx.createGain(); lfoDepth.gain.value = 0
    lfo.connect(lfoDepth).connect(rumble.frequency); lfo.start()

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
  }

  function update({ rpm, throttle, speed, paved, braking }) {
    if (!ctx) return
    const t = ctx.currentTime, load = Math.min(1, Math.abs(throttle)), sp = Math.abs(speed)
    const fire = Math.max(26, (rpm / 60) * 3)
    rumble.frequency.setTargetAtTime(fire, t, 0.045)
    body.frequency.setTargetAtTime(fire * 2, t, 0.045)
    knock.frequency.setTargetAtTime(fire, t, 0.03)
    filt.frequency.setTargetAtTime(150 + load * 480 + (rpm - 600) * 0.2, t, 0.1)
    const coast = sp > 3 && load < 0.08 ? 0.05 : 0
    engGain.gain.setTargetAtTime(0.055 + load * 0.2 + coast, t, 0.09)
    knockGain.gain.setTargetAtTime(0.025 + load * 0.08, t, 0.08)
    const spool = load * Math.min(1, Math.max(0, (rpm - 1050) / 650))
    turbo.frequency.setTargetAtTime(820 + rpm * 0.65, t, 0.22)
    turboGain.gain.setTargetAtTime(spool * 0.04, t, spool > 0.15 ? 0.4 : 0.15)
    const idle = rpm < 860 && load < 0.12
    lfo.frequency.setTargetAtTime(idle ? 2.3 : 0.4, t, 0.3)
    lfoDepth.gain.setTargetAtTime(idle ? 5 : 0, t, 0.25)
    roadFilt.frequency.setTargetAtTime(paved ? 220 + sp * 9 : 140, t, 0.2)
    roadGain.gain.setTargetAtTime(Math.min(0.16, sp * 0.0055) * (paved ? 1 : 2.2), t, 0.12)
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
  function toggleMute() { muted = !muted; if (master) master.gain.value = muted ? 0 : 0.42; return muted }

  return { start, update, horn, hiss, chime, bump, toggleMute }
}
