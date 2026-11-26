/**
 * Procedural Tactical Soundscape & Ballistic Audio Engine
 * Synthesizes a unique canyon ridge wind, haunting tactical drone,
 * dynamic alert tension, speed-of-sound delayed impacts, bolt mechanics,
 * and supersonic weapon acoustics via Web Audio API.
 */
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.ambientGain = null;
    this.sfxGain = null;
    this.noiseBuffer = null;
    this.initialized = false;
    this.muted = false;
    this.volume = 0.85;

    // Continuous ambient nodes
    this.windFilterL = null;
    this.windFilterR = null;
    this.windGain = null;
    this.tensionGain = null;
    this.droneFilter = null;
    this.nextRadioTime = 0;
    this.nextWireCreakTime = 0;
  }

  init() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.volume;

    // Subtle master compressor to keep loud sniper cracks & explosions punchy without clipping
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 18;
    comp.ratio.value = 6;
    comp.attack.value = 0.002;
    comp.release.value = 0.18;

    this.ambientGain = this.ctx.createGain();
    this.ambientGain.gain.value = 0.55;

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.9;

    this.ambientGain.connect(comp);
    this.sfxGain.connect(comp);
    comp.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    this.noiseBuffer = this._createNoiseBuffer(4.0);
    this._setupUniqueBackgroundSoundscape();
    this.initialized = true;
  }

  _createNoiseBuffer(seconds) {
    const sampleRate = this.ctx.sampleRate;
    const length = Math.floor(sampleRate * seconds);
    const buffer = this.ctx.createBuffer(2, length, sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        // Pinkish-brown weighted noise for rich organic wind & explosions
        lastOut = (lastOut + 0.04 * white) / 1.04;
        data[i] = lastOut * 2.4 + white * 0.18;
      }
    }
    return buffer;
  }

  _setupUniqueBackgroundSoundscape() {
    const now = this.ctx.currentTime;

    // 1. Stereo Canyon Ridge Wind (two detuned swept bandpass filters)
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;

    this.windFilterL = this.ctx.createBiquadFilter();
    this.windFilterL.type = 'bandpass';
    this.windFilterL.frequency.value = 340;
    this.windFilterL.Q.value = 2.6;

    this.windFilterR = this.ctx.createBiquadFilter();
    this.windFilterR.type = 'bandpass';
    this.windFilterR.frequency.value = 460;
    this.windFilterR.Q.value = 2.2;

    const merger = this.ctx.createChannelMerger(2);
    const windGainL = this.ctx.createGain();
    const windGainR = this.ctx.createGain();
    windGainL.gain.value = 0.45;
    windGainR.gain.value = 0.45;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.25;

    windSrc.connect(this.windFilterL);
    windSrc.connect(this.windFilterR);
    this.windFilterL.connect(windGainL);
    this.windFilterR.connect(windGainR);
    windGainL.connect(merger, 0, 0);
    windGainR.connect(merger, 0, 1);
    merger.connect(this.windGain);
    this.windGain.connect(this.ambientGain);
    windSrc.start(now);

    // Slow gust LFO modulating wind pitch
    const gustLfo = this.ctx.createOscillator();
    const gustDepth = this.ctx.createGain();
    gustLfo.frequency.value = 0.11;
    gustDepth.gain.value = 140;
    gustLfo.connect(gustDepth);
    gustDepth.connect(this.windFilterL.frequency);
    gustDepth.connect(this.windFilterR.frequency);
    gustLfo.start(now);

    // 2. Unique Haunting Tactical Drone (D1 + A1 + F2 minor harmonic bed with slow shimmer)
    const droneFreqs = [36.71, 55.0, 87.31, 110.0];
    this.droneFilter = this.ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 260;
    this.droneFilter.Q.value = 1.4;

    const droneGain = this.ctx.createGain();
    droneGain.gain.value = 0.14;

    droneFreqs.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.value = f;
      osc.detune.value = (idx - 1.5) * 6;
      const g = this.ctx.createGain();
      g.gain.value = idx === 0 ? 0.45 : 0.2;
      osc.connect(g);
      g.connect(this.droneFilter);
      osc.start(now);
    });

    const droneLfo = this.ctx.createOscillator();
    const droneLfoDepth = this.ctx.createGain();
    droneLfo.frequency.value = 0.06;
    droneLfoDepth.gain.value = 95;
    droneLfo.connect(droneLfoDepth);
    droneLfoDepth.connect(this.droneFilter.frequency);
    droneLfo.start(now);

    this.droneFilter.connect(droneGain);
    droneGain.connect(this.ambientGain);

    // 3. Dynamic Combat Tension Pulse Layer (fades in when enemies alert/hunt player)
    const tensionOsc = this.ctx.createOscillator();
    tensionOsc.type = 'sawtooth';
    tensionOsc.frequency.value = 48.99; // G1 tense pulse
    const tensionFilter = this.ctx.createBiquadFilter();
    tensionFilter.type = 'lowpass';
    tensionFilter.frequency.value = 140;

    const pulseLfo = this.ctx.createOscillator();
    const pulseAmp = this.ctx.createGain();
    pulseLfo.frequency.value = 2.1;
    pulseAmp.gain.value = 0.08;

    this.tensionGain = this.ctx.createGain();
    this.tensionGain.gain.value = 0.0;

    tensionOsc.connect(tensionFilter);
    tensionFilter.connect(this.tensionGain);
    pulseLfo.connect(pulseAmp);
    pulseAmp.connect(this.tensionGain.gain);
    this.tensionGain.connect(this.ambientGain);
    tensionOsc.start(now);
    pulseLfo.start(now);

    this.nextRadioTime = now + 4.5;
    this.nextWireCreakTime = now + 7.0;
  }

  updateAmbient(windSpeed, alertLevel, isScoped) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Map real wind speed (1..10 m/s) to wind frequency & gain
    const windNorm = Math.min(1, Math.max(0.1, windSpeed / 9.5));
    const baseFreq = 220 + windNorm * 460;
    this.windFilterL.frequency.setTargetAtTime(baseFreq, now, 0.35);
    this.windFilterR.frequency.setTargetAtTime(baseFreq * 1.28, now, 0.35);
    this.windGain.gain.setTargetAtTime((0.14 + windNorm * 0.34) * (isScoped ? 0.65 : 1.0), now, 0.25);

    // Tension layer scales with alertLevel (0..1)
    this.tensionGain.gain.setTargetAtTime(alertLevel * 0.18, now, 0.4);
    this.droneFilter.frequency.setTargetAtTime(220 + alertLevel * 220, now, 0.4);

    // Random subtle atmospheric canyon metallic creak & distant encrypted radio static
    if (now > this.nextWireCreakTime) {
      this._playCanyonResonance();
      this.nextWireCreakTime = now + 9 + Math.random() * 14;
    }
    if (now > this.nextRadioTime) {
      this._playDistantRadioChirp(alertLevel);
      this.nextRadioTime = now + (alertLevel > 0.4 ? 5 : 11) + Math.random() * 10;
    }
  }

  _playCanyonResonance() {
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner();
    osc.type = 'sine';
    const base = 180 + Math.random() * 240;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * (0.82 + Math.random() * 0.25), now + 2.4);
    pan.pan.value = Math.random() * 1.6 - 0.8;

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.025, now + 0.6);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);

    osc.connect(gain);
    gain.connect(pan);
    pan.connect(this.ambientGain);
    osc.start(now);
    osc.stop(now + 2.7);
  }

  _playDistantRadioChirp(alertLevel) {
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1850 + Math.random() * 600;
    filter.Q.value = 6;

    const gain = this.ctx.createGain();
    const vol = 0.018 + alertLevel * 0.025;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.04);
    gain.gain.setValueAtTime(vol, now + 0.22);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

    const pan = this.ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.2 - 0.6;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(pan);
    pan.connect(this.ambientGain);
    src.start(now, Math.random() * 1.5, 0.38);

    // Tactical squelch beep
    const beep = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    beep.frequency.value = alertLevel > 0.5 ? 1420 : 1080;
    bg.gain.setValueAtTime(0.012, now + 0.02);
    bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    beep.connect(bg);
    bg.connect(pan);
    beep.start(now + 0.02);
    beep.stop(now + 0.08);
  }

  setVolume(val) {
    this.volume = val;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  playShot(weaponId) {
    if (!this.initialized) return;
    const now = this.ctx.currentTime;
    const isHeavy = weaponId === 'amr50';

    // 1. Sub-bass punch / recoil thump
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isHeavy ? 145 : 180, now);
    sub.frequency.exponentialRampToValueAtTime(isHeavy ? 28 : 42, now + (isHeavy ? 0.28 : 0.14));
    subGain.gain.setValueAtTime(isHeavy ? 0.95 : 0.52, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + (isHeavy ? 0.34 : 0.16));
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.36);

    // 2. Supersonic crack / muzzle blast noise
    const blast = this.ctx.createBufferSource();
    blast.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = isHeavy ? 'lowpass' : 'bandpass';
    filter.frequency.setValueAtTime(isHeavy ? 3200 : 1900, now);
    filter.frequency.exponentialRampToValueAtTime(isHeavy ? 320 : 480, now + (isHeavy ? 0.45 : 0.22));
    if (!isHeavy) filter.Q.value = 1.1;

    const blastGain = this.ctx.createGain();
    blastGain.gain.setValueAtTime(isHeavy ? 0.9 : 0.42, now);
    blastGain.gain.exponentialRampToValueAtTime(0.001, now + (isHeavy ? 0.55 : 0.24));

    blast.connect(filter);
    filter.connect(blastGain);
    blastGain.connect(this.sfxGain);
    blast.start(now, 0, 0.6);

    // 3. Multi-tap Canyon Echo Tail
    const echoDelays = isHeavy ? [0.22, 0.48, 0.88] : [0.18, 0.42];
    echoDelays.forEach((delay, i) => {
      const echo = this.ctx.createBufferSource();
      echo.buffer = this.noiseBuffer;
      const ef = this.ctx.createBiquadFilter();
      ef.type = 'lowpass';
      ef.frequency.value = 950 - i * 240;
      const eg = this.ctx.createGain();
      const peak = (isHeavy ? 0.24 : 0.08) / (i + 1);
      eg.gain.setValueAtTime(0.0001, now + delay);
      eg.gain.linearRampToValueAtTime(peak, now + delay + 0.04);
      eg.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.55);

      const pan = this.ctx.createStereoPanner();
      pan.pan.value = i % 2 === 0 ? -0.55 : 0.55;

      echo.connect(ef);
      ef.connect(eg);
      eg.connect(pan);
      pan.connect(this.sfxGain);
      echo.start(now + delay, 0.3, 0.6);
    });
  }

  playBoltCycle() {
    if (!this.initialized) return;
    const now = this.ctx.currentTime;
    const steps = [
      { t: 0.24, f1: 2100, f2: 1400, dur: 0.045, vol: 0.18 }, // Bolt lift
      { t: 0.36, f1: 1650, f2: 2400, dur: 0.075, vol: 0.22 }, // Pull back
      { t: 0.52, f1: 3800, f2: 4400, dur: 0.035, vol: 0.11 }, // Brass shell clink
      { t: 0.68, f1: 1900, f2: 1100, dur: 0.07, vol: 0.22 },  // Push forward & lock
    ];
    steps.forEach((s) => {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(s.f1, now + s.t);
      bp.frequency.linearRampToValueAtTime(s.f2, now + s.t + s.dur);
      bp.Q.value = 4.5;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(s.vol, now + s.t);
      g.gain.exponentialRampToValueAtTime(0.001, now + s.t + s.dur);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.sfxGain);
      src.start(now + s.t, 0.1, s.dur + 0.02);
    });
  }

  playReload() {
    if (!this.initialized) return;
    const now = this.ctx.currentTime;
    const clicks = [0.05, 0.45, 0.92, 1.35];
    clicks.forEach((t, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 2 ? 260 : 620 + idx * 140, now + t);
      osc.frequency.exponentialRampToValueAtTime(120, now + t + 0.08);
      g.gain.setValueAtTime(0.24, now + t);
      g.gain.exponentialRampToValueAtTime(0.001, now + t + 0.09);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now + t);
      osc.stop(now + t + 0.1);
    });
  }

  playScopeClick(high = false) {
    if (!this.initialized) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(high ? 2600 : 1950, now);
    osc.frequency.exponentialRampToValueAtTime(700, now + 0.022);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.024);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.026);
  }

  playThermalToggle() {
    if (!this.initialized) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(2200, now + 0.16);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  playBreath(kind = 'in') {
    if (!this.initialized) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.value = kind === 'gasp' ? 920 : 620;
    lp.Q.value = 1.6;
    const g = this.ctx.createGain();
    const dur = kind === 'gasp' ? 0.35 : 0.45;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(kind === 'gasp' ? 0.2 : 0.11, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.sfxGain);
    src.start(now, 0.5, dur + 0.05);
  }

  playHeartbeat() {
    if (!this.initialized) return;
    const now = this.ctx.currentTime;
    [0, 0.16].forEach((offset, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(idx === 0 ? 64 : 52, now + offset);
      osc.frequency.exponentialRampToValueAtTime(30, now + offset + 0.11);
      g.gain.setValueAtTime(idx === 0 ? 0.24 : 0.16, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.12);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.13);
    });
  }

  /**
   * Speed-of-sound delayed impact acoustics (343 m/s)
   */
  playImpact(distance, type = 'ground') {
    if (!this.initialized) return;
    const delay = Math.min(0.95, Math.max(0.04, distance / 343));
    const now = this.ctx.currentTime + delay;

    if (type === 'headshot') {
      // Crisp tactical critical impact + sub thud
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(980, now);
      osc.frequency.exponentialRampToValueAtTime(160, now + 0.09);
      g.gain.setValueAtTime(0.36, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (type === 'body') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(60, now + 0.08);
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.1);
    } else if (type === 'metal') {
      // Metallic ricochet ping
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2800 + Math.random() * 800, now);
      osc.frequency.exponentialRampToValueAtTime(1250, now + 0.22);
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.25);
    } else {
      // Distant dirt/stone thud
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 540;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.14, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      src.connect(lp);
      lp.connect(g);
      g.connect(this.sfxGain);
      src.start(now, 0.2, 0.14);
    }
  }

  playExplosion(distance = 180) {
    if (!this.initialized) return;
    const delay = Math.min(0.7, Math.max(0.05, distance / 343));
    const now = this.ctx.currentTime + delay;

    const sub = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(95, now);
    sub.frequency.exponentialRampToValueAtTime(22, now + 0.9);
    sg.gain.setValueAtTime(0.95, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
    sub.connect(sg);
    sg.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 1.05);

    const rumble = this.ctx.createBufferSource();
    rumble.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1200, now);
    lp.frequency.exponentialRampToValueAtTime(140, now + 1.4);
    const rg = this.ctx.createGain();
    rg.gain.setValueAtTime(0.75, now);
    rg.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
    rumble.connect(lp);
    lp.connect(rg);
    rg.connect(this.sfxGain);
    rumble.start(now, 0, 1.55);
  }

  playBulletWhiz() {
    if (!this.initialized) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = Math.random() > 0.5 ? 0.75 : -0.75;
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(2400, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.09);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g);
    g.connect(pan);
    pan.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }
}
