// Truck sound. One persistent Web Audio graph per truck; nothing is built per frame.
//
// Engine = three layers faded by rpm and load with equal-power curves:
//   idle   - Freesound 637916 (kyles, CC0), a steady 700 rpm diesel idle, looped seamlessly.
//   mid    - Freesound 405085 (kyles, CC0), the steadier second half of a pull-away, looped seamlessly.
//   cruise - built here from the firing rate (three firings a turn, an inline-six): crank rumble,
//            firing order harmonics and exhaust noise, with slow non-repeating drift.
// On top: the firing pulse (noise gated at the firing rate), turbo, engine brake, and one-shot
// accents for gear changes and lifting off. Road, wind, horn, air brakes and bumps sit around it.
// Everything ends in a limiter, so a loaded truck at full throttle can't clip.

/** Tuning. Levels are linear gain; rpm values are engine rpm; times are seconds. */
export const ENGINE_AUDIO_CONFIG = {
  master: 0.42,             // overall volume before the limiter
  ramp: 0.012,              // time constant of every level/filter change (~95 % in 36 ms)
  idleLevel: 0.55,          // idle recording
  midLevel: 0.6,            // pull-away recording
  cruiseLevel: 0.42,        // synthesized cruise drone
  bedFloor: 0.18,           // idle recording kept underneath at any rpm, for texture
  fireLevel: 0.34,          // firing pulse (the chug that follows the revs)
  idleToMid: [760, 1150],   // rpm where idle hands over to driving
  midToCruise: [1450, 1900],// rpm where the pull-away hands over to the steady drone
  cutoffMin: 320,           // lowpass Hz when coasting
  cutoffMax: 1250,          // lowpass Hz at full load and high rpm
  drift: 0.012,             // random pitch drift of the drone and recordings (fraction)
  driftLevel: 0.12,         // random level drift (fraction)
  trailerBassDb: 3,         // low-shelf boost with a trailer
  limiterDb: -8,            // limiter threshold
  shiftDip: 0.45,           // engine level during a gear change (fraction)
  shiftTime: 0.28,          // length of the gear-change dip
  maxOneShots: 6,           // voice budget for hisses, bumps, chimes and accents
  fadeOut: 0.04,            // fade when the game pauses or the tab is hidden
  beeperFreq: 1030,         // Hz, reverse warning beeper
  beeperLevel: 0.11,        // at 10 m from the camera, outside
  beeperOn: 0.5, beeperOff: 0.5, // s
  beeperCabCut: 900,        // Hz lowpass and level factor heard from inside the cab
  beeperCabLevel: 0.35,
}

export function createAudio(C = ENGINE_AUDIO_CONFIG) {
  let ctx = null, out, master, limiter, muted = false, active = true, suspendTimer = 0
  let engBus, shelf, filt, idleGain, midGain, cruiseGain, idleSrc, midSrc
  let fireOsc, fireGain, jakeGain, cruiseOscs = [], cruiseFilt
  let turboGain, turboFilt, roadGain, roadFilt, windGain, hornGain
  let noise = null, oneShots = 0
  let beepGate, beepFilt, beepLevel, beepNext = 0, beeping = false
  let lastLoad = 0, lastGear = 0, lastBrake = false, lastT = 0, wander = 0, wanderL = 0

  const smooth = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
  const set = (param, v, tau = C.ramp) => param.setTargetAtTime(v, ctx.currentTime, tau)

  // One shared noise buffer, made once: pink-ish noise for road, wind, turbo, fire and hisses.
  function noiseBuffer() {
    const b = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), d = b.getChannelData(0)
    let last = 0
    for (let i = 0; i < d.length; i++) { last = last * 0.98 + (Math.random() * 2 - 1) * 0.02; d[i] = last * 8 + (Math.random() * 2 - 1) * 0.08 }
    // Cross-fade the ends so the loop has no seam.
    const xf = Math.floor(ctx.sampleRate * 0.05), n = d.length
    for (let i = 0; i < xf; i++) { const t = i / xf; d[i] = d[i] * Math.sin(t * Math.PI / 2) + d[n - xf + i] * Math.cos(t * Math.PI / 2) }
    const b2 = ctx.createBuffer(1, n - xf, ctx.sampleRate); b2.copyToChannel(d.subarray(0, n - xf), 0)
    return b2
  }

  /** A loop from [from, to) seconds of a recording, its tail cross-faded (equal power) into its head. */
  function seamless(buf, from, to, xfade) {
    const sr = buf.sampleRate, src = buf.getChannelData(0)
    const a = Math.floor(from * sr), b = Math.min(src.length, Math.floor(to * sr)), xf = Math.floor(xfade * sr)
    const seg = src.subarray(a, b), L = seg.length - xf
    let mean = 0; for (let i = 0; i < seg.length; i++) mean += seg[i]; mean /= seg.length
    const o = new Float32Array(L)
    for (let i = 0; i < L; i++) o[i] = seg[i] - mean
    for (let i = 0; i < xf; i++) { const t = i / xf; o[i] = (seg[i] - mean) * Math.sin(t * Math.PI / 2) + (seg[L + i] - mean) * Math.cos(t * Math.PI / 2) }
    const ob = ctx.createBuffer(1, L, sr); ob.copyToChannel(o, 0)
    return ob
  }

  function loopSource(buffer, dest, offset = 0) {
    const s = ctx.createBufferSource(); s.buffer = buffer; s.loop = true; s.connect(dest); s.start(ctx.currentTime, offset)
    return s
  }

  // Slow, incommensurate wobbles: summed, they never line up the same way twice.
  function wobble(param, depth, rates) {
    for (const r of rates) {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.frequency.value = r; g.gain.value = depth / rates.length
      o.connect(g).connect(param); o.start()
    }
  }

  async function loadEngine() {
    const files = ["../audio/engine-idle.wav", "../audio/engine-haul.wav"]
    const [idle, haul] = await Promise.all(files.map(async (file) => {
      const res = await fetch(new URL(file, import.meta.url))
      if (!res.ok) throw new Error(file)
      return ctx.decodeAudioData(await res.arrayBuffer())
    }))
    // Idle: almost all of it; pull-away: only the steadier second half, without the rising sweep.
    idleSrc = loopSource(seamless(idle, 0.05, 6.0, 0.4), idleGain)
    midSrc = loopSource(seamless(haul, 1.2, 2.95, 0.45), midGain, 0.3)
    wobble(idleSrc.detune, 1200 * Math.log2(1 + C.drift), [0.11, 0.29])
    wobble(midSrc.detune, 1200 * Math.log2(1 + C.drift), [0.13, 0.37])
  }

  function start(context) {
    if (ctx) { ctx.resume(); return }
    ctx = context || new (window.AudioContext || window.webkitAudioContext)()
    noise = noiseBuffer()

    // Output: mute/pause gain → master → limiter → speakers.
    limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = C.limiterDb; limiter.knee.value = 4; limiter.ratio.value = 20
    limiter.attack.value = 0.003; limiter.release.value = 0.2
    master = ctx.createGain(); master.gain.value = C.master
    out = ctx.createGain(); out.gain.value = muted ? 0 : 1
    out.connect(master).connect(limiter).connect(ctx.destination)

    // Engine bus: layers → trailer shelf → load lowpass → engine level.
    shelf = ctx.createBiquadFilter(); shelf.type = "lowshelf"; shelf.frequency.value = 150; shelf.gain.value = 0
    filt = ctx.createBiquadFilter(); filt.type = "lowpass"; filt.frequency.value = 600; filt.Q.value = 0.5
    engBus = ctx.createGain(); engBus.gain.value = 0.8
    shelf.connect(filt).connect(engBus).connect(out)
    idleGain = ctx.createGain(); idleGain.gain.value = C.idleLevel
    midGain = ctx.createGain(); midGain.gain.value = 0
    cruiseGain = ctx.createGain(); cruiseGain.gain.value = 0
    idleGain.connect(shelf); midGain.connect(shelf); cruiseGain.connect(shelf)

    // Cruise drone: half-order rumble, firing order, and its second harmonic, roughened by
    // slow noise on the amplitude so it reads as an engine, not a tone.
    cruiseFilt = ctx.createBiquadFilter(); cruiseFilt.type = "lowpass"; cruiseFilt.frequency.value = 420; cruiseFilt.Q.value = 0.6
    const grit = ctx.createWaveShaper(), gc = new Float32Array(512)
    for (let i = 0; i < 512; i++) { const x = (i / 511) * 2 - 1; gc[i] = Math.tanh(x * 2.2) / Math.tanh(2.2) }
    grit.curve = gc
    const rough = ctx.createGain(); rough.gain.value = 0.75
    const roughNoise = ctx.createBufferSource(); roughNoise.buffer = noise; roughNoise.loop = true
    const roughLP = ctx.createBiquadFilter(); roughLP.type = "lowpass"; roughLP.frequency.value = 35
    const roughDepth = ctx.createGain(); roughDepth.gain.value = 0.45
    roughNoise.connect(roughLP).connect(roughDepth).connect(rough.gain); roughNoise.start()
    for (const [mult, type, level] of [[0.5, "sine", 0.35], [1, "triangle", 0.5], [2, "sine", 0.18], [3, "sine", 0.07]]) {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.type = type; o.frequency.value = 35 * mult; g.gain.value = level
      o.connect(g).connect(grit); o.start()
      wobble(o.detune, 1200 * Math.log2(1 + C.drift), [0.07 + mult * 0.031, 0.23])
      cruiseOscs.push({ o, mult })
    }
    grit.connect(rough).connect(cruiseFilt).connect(cruiseGain)
    // Exhaust breath under the drone.
    const exSrc = ctx.createBufferSource(); exSrc.buffer = noise; exSrc.loop = true
    const exFilt = ctx.createBiquadFilter(); exFilt.type = "lowpass"; exFilt.frequency.value = 160
    const exGain = ctx.createGain(); exGain.gain.value = 0.35
    exSrc.connect(exFilt).connect(exGain).connect(cruiseGain); exSrc.start(ctx.currentTime, 1.7)

    // Firing pulse: noise gated once per combustion. Two parallel paths, normal and engine brake,
    // cross-faded with gains (switching a filter's type is what used to pop).
    const shaper = ctx.createWaveShaper(), pc = new Float32Array(256)
    for (let i = 0; i < 256; i++) { const x = (i / 255) * 2 - 1; pc[i] = Math.exp(-(((x - 0.92) * 7) ** 2)) }
    shaper.curve = pc
    fireOsc = ctx.createOscillator(); fireOsc.type = "sawtooth"; fireOsc.frequency.value = 35
    const gate = ctx.createGain(); gate.gain.value = 0
    fireOsc.connect(shaper).connect(gate.gain); fireOsc.start()
    const fireSrc = ctx.createBufferSource(); fireSrc.buffer = noise; fireSrc.loop = true
    fireSrc.connect(gate); fireSrc.start(ctx.currentTime, 0.9)
    const fireLP = ctx.createBiquadFilter(); fireLP.type = "lowpass"; fireLP.frequency.value = 230; fireLP.Q.value = 0.65
    const jakeBP = ctx.createBiquadFilter(); jakeBP.type = "bandpass"; jakeBP.frequency.value = 720; jakeBP.Q.value = 1.6
    fireGain = ctx.createGain(); fireGain.gain.value = C.fireLevel
    jakeGain = ctx.createGain(); jakeGain.gain.value = 0
    gate.connect(fireLP).connect(fireGain).connect(engBus)
    gate.connect(jakeBP).connect(jakeGain).connect(out)
    fireLP.frequency.value = 230
    fireGain.lp = fireLP

    // Turbo: a band of noise that lags the throttle.
    const turboSrc = ctx.createBufferSource(); turboSrc.buffer = noise; turboSrc.loop = true
    turboFilt = ctx.createBiquadFilter(); turboFilt.type = "bandpass"; turboFilt.frequency.value = 1400; turboFilt.Q.value = 4
    turboGain = ctx.createGain(); turboGain.gain.value = 0
    turboSrc.connect(turboFilt).connect(turboGain).connect(out); turboSrc.start(ctx.currentTime, 2.3)

    const roadSrc = ctx.createBufferSource(); roadSrc.buffer = noise; roadSrc.loop = true
    roadFilt = ctx.createBiquadFilter(); roadFilt.type = "bandpass"; roadFilt.frequency.value = 240; roadFilt.Q.value = 0.7
    roadGain = ctx.createGain(); roadGain.gain.value = 0
    roadSrc.connect(roadFilt).connect(roadGain).connect(out); roadSrc.start()
    const windSrc = ctx.createBufferSource(); windSrc.buffer = noise; windSrc.loop = true
    const windFilt = ctx.createBiquadFilter(); windFilt.type = "highpass"; windFilt.frequency.value = 700
    windGain = ctx.createGain(); windGain.gain.value = 0
    windSrc.connect(windFilt).connect(windGain).connect(out); windSrc.start(ctx.currentTime, 3.1)

    hornGain = ctx.createGain(); hornGain.gain.value = 0
    const hf = ctx.createBiquadFilter(); hf.type = "lowpass"; hf.frequency.value = 1600
    hf.connect(hornGain).connect(out)
    for (const f of [185, 233, 277]) { const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; o.connect(hf); o.start() }

    // Reverse beeper: a ~1 kHz tone with a little third harmonic, gated 0.5 s on / 0.5 s off with
    // 6 ms attack and release (no clicks), through a lowpass that closes when you're in the cab.
    beepGate = ctx.createGain(); beepGate.gain.value = 0
    beepFilt = ctx.createBiquadFilter(); beepFilt.type = "lowpass"; beepFilt.frequency.value = 8000; beepFilt.Q.value = 0.5
    beepLevel = ctx.createGain(); beepLevel.gain.value = 0
    for (const [mul, lvl] of [[1, 1], [3, 0.12], [2, 0.05]]) {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.type = "sine"; o.frequency.value = C.beeperFreq * mul; g.gain.value = lvl
      o.connect(g).connect(beepGate); o.start()
    }
    beepGate.connect(beepFilt).connect(beepLevel).connect(out)

    document.addEventListener?.("visibilitychange", () => setActive(active))
    return loadEngine().catch(() => {})
  }

  /** Short one-shot through an envelope, within the voice budget. */
  function oneShot(build, length) {
    if (!ctx || oneShots >= C.maxOneShots) return
    oneShots++
    const t = ctx.currentTime, g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    build(g, t)
    g.connect(out)
    setTimeout(() => { oneShots--; g.disconnect() }, (length + 0.1) * 1000)
  }
  function noiseBurst(type, freq, q, level, attack, decay, offset = Math.random() * 3) {
    oneShot((g, t) => {
      const s = ctx.createBufferSource(); s.buffer = noise
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q
      g.gain.linearRampToValueAtTime(level, t + attack)
      g.gain.setTargetAtTime(0, t + attack, decay / 4)
      s.connect(f).connect(g); s.start(t, offset); s.stop(t + attack + decay + 0.05)
    }, attack + decay)
  }

  function update({ rpm, throttle, speed, paved, braking, loaded, gear, reversing = false, camDist = 10, inCab = false }) {
    if (!ctx) return
    const t = ctx.currentTime, dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t
    const load = Math.min(1, Math.abs(throttle)), sp = Math.abs(speed)
    const rpmN = Math.min(1, Math.max(0, (rpm - 650) / 1450))
    // Slow random walk for level drift (never repeats).
    wander += ((Math.random() * 2 - 1) * 2 - wander * 0.8) * dt
    wanderL = 1 + Math.max(-1, Math.min(1, wander)) * C.driftLevel

    // Equal-power layer weights.
    const x = smooth(rpm, C.idleToMid[0], C.idleToMid[1]) * Math.max(load, Math.min(1, sp / 6))
    const y = smooth(rpm, C.midToCruise[0], C.midToCruise[1])
    const gIdle = Math.cos(x * Math.PI / 2), gDrive = Math.sin(x * Math.PI / 2)
    const gMid = gDrive * Math.cos(y * Math.PI / 2), gCruise = gDrive * Math.sin(y * Math.PI / 2)
    const fires = (rpm / 60) * 3
    if (idleSrc) {
      set(idleSrc.playbackRate, Math.min(1.12, 0.98 + Math.max(0, rpm - 650) / 14000), 0.1)
      set(midSrc.playbackRate, Math.min(1.12, 0.94 + rpmN * 0.16), 0.1)
      set(idleGain.gain, C.idleLevel * Math.max(C.bedFloor, gIdle))
      set(midGain.gain, C.midLevel * gMid * (0.55 + 0.45 * load) * wanderL)
    }
    set(cruiseGain.gain, C.cruiseLevel * gCruise * (0.6 + 0.4 * load) * wanderL)
    for (const { o, mult } of cruiseOscs) set(o.frequency, fires * mult, 0.05)
    set(cruiseFilt.frequency, 260 + load * 380 + rpmN * 200)
    set(fireOsc.frequency, Math.min(110, Math.max(28, fires)), 0.05)
    set(shelf.gain, loaded ? C.trailerBassDb : 0, 0.2)
    set(filt.frequency, C.cutoffMin + (C.cutoffMax - C.cutoffMin) * (0.25 + 0.75 * load) * (0.6 + 0.4 * rpmN))

    // Engine brake: throttle shut, still turning fast. Faded in, never switched.
    const jake = load < 0.06 && rpm > 1300 && sp > 5 ? 1 : 0
    set(jakeGain.gain, jake * 0.5, 0.03)
    set(fireGain.gain, C.fireLevel * (1 - jake * 0.7) * (0.75 + 0.45 * load))
    set(fireGain.lp.frequency, 210 + load * 90)

    // Accents, separate from the continuous layers.
    const now = performance.now() / 1000
    if (gear && lastGear && gear !== lastGear && sp > 2) {
      // Gear change: the engine drops out briefly, then a low chuff as the clutch takes up.
      engBus.gain.cancelScheduledValues(t)
      engBus.gain.setTargetAtTime(C.shiftDip, t, 0.02)
      engBus.gain.setTargetAtTime(0.8, t + C.shiftTime, 0.06)
      if (gear > lastGear) noiseBurst("lowpass", 260, 0.8, 0.12, 0.02, 0.25)
    } else if (!(engBus.shiftUntil > now)) {
      const coast = sp > 3 && load < 0.08
      set(engBus.gain, coast ? 0.5 : 0.7 + load * 0.15, 0.08)
    }
    if (gear !== lastGear && gear) engBus.shiftUntil = now + C.shiftTime + 0.1
    // Lifting off sharply at revs: a short exhaust/air release.
    if (lastLoad > 0.5 && load < 0.1 && rpm > 1150) noiseBurst("bandpass", 900, 1.2, 0.07, 0.01, 0.35)
    lastGear = gear || 0; lastLoad = load

    const spool = Math.min(1, Math.max(0, (rpm - 900) / 800)) * (jake ? 0.35 : load)
    set(turboFilt.frequency, 900 + rpm * 0.45, 0.4)
    set(turboGain.gain, spool * 0.05, spool > 0.15 ? 0.5 : 0.2)
    set(roadFilt.frequency, paved ? 220 + sp * 9 : 140, 0.2)
    set(roadGain.gain, Math.min(0.16, sp * 0.0055) * (paved ? 1 : 2.2) * (loaded ? 1.35 : 1), 0.12)
    set(windGain.gain, sp > 10 ? Math.min(0.09, ((sp - 10) / 22) ** 2 * 0.09) : 0, 0.25)
    // Reverse beeper: scheduled ahead on the audio clock, so its rhythm never depends on the frame rate.
    set(beepFilt.frequency, inCab ? C.beeperCabCut : 8000, 0.05)
    set(beepLevel.gain, C.beeperLevel * (inCab ? C.beeperCabLevel : Math.min(1.6, 10 / Math.max(4, camDist))), 0.05)
    if (reversing) {
      if (!beeping) { beeping = true; beepNext = t + 0.02 }
      while (beepNext < t + 0.25) {
        const g = beepGate.gain
        g.setTargetAtTime(1, beepNext, 0.006)
        g.setTargetAtTime(0, beepNext + C.beeperOn, 0.006)
        beepNext += C.beeperOn + C.beeperOff
      }
    } else if (beeping) {
      beeping = false
      beepGate.gain.cancelScheduledValues(t); beepGate.gain.setTargetAtTime(0, t, 0.006)
    }
    // Air dumps when the pedal comes back up. Applying the brakes is a shorter puff.
    if (lastBrake && !braking) hiss(0.22)
    else if (!lastBrake && braking && sp > 1) hiss(0.08)
    lastBrake = !!braking
  }

  function hiss(level = 0.22) { if (ctx) noiseBurst("highpass", 1800, 0.7, Math.max(0.02, level), 0.03, level > 0.12 ? 0.85 : 0.3) }
  function horn(on) { if (ctx) set(hornGain.gain, on ? 0.16 : 0, 0.03) }
  function chime(notes = [660, 880], gap = 0.12) {
    if (!ctx) return
    notes.forEach((f, i) => oneShot((g, t0) => {
      const o = ctx.createOscillator(), t = t0 + i * gap
      o.type = "sine"; o.frequency.value = f
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + 0.02); g.gain.setTargetAtTime(0, t + 0.02, 0.1)
      o.connect(g); o.start(t); o.stop(t + 0.55)
    }, 0.6 + i * gap))
  }
  function bump(strength) {
    oneShot((g, t) => {
      const o = ctx.createOscillator()
      o.type = "sine"; o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(32, t + 0.28)
      g.gain.linearRampToValueAtTime(Math.min(0.5, 0.12 + strength * 0.035), t + 0.01); g.gain.setTargetAtTime(0, t + 0.01, 0.08)
      o.connect(g); o.start(t); o.stop(t + 0.36)
    }, 0.4)
  }

  /** Fade out and suspend while paused, in the menu or with the tab hidden; fade back in after. */
  function setActive(on) {
    active = on
    if (!ctx || (window.OfflineAudioContext && ctx instanceof OfflineAudioContext)) return
    const live = on && !document.hidden
    clearTimeout(suspendTimer)
    if (live) { ctx.resume(); set(out.gain, muted ? 0 : 1, C.fadeOut / 3) }
    else { set(out.gain, 0, C.fadeOut / 3); suspendTimer = setTimeout(() => ctx.state === "running" && ctx.suspend(), C.fadeOut * 1000 + 120) }
  }
  function toggleMute() { muted = !muted; if (ctx) set(out.gain, muted || !active ? 0 : 1, 0.02); return muted }
  function dispose() { if (ctx) { clearTimeout(suspendTimer); ctx.close?.(); ctx = null } }

  return { start, update, horn, hiss, chime, bump, toggleMute, setActive, dispose, get ctx() { return ctx } }
}
