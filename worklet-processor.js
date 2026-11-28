/**
 * Master Hardened AudioWorkletProcessor Engine (Unified Production Assembly)
 * UUID v7: 01a220ee-a340-781d-b78a-92e6594ab9e0
 * Timestamp: 2026-11-28T06:54:00.000Z
 * Domain: DOM-01 through DOM-07
 */

import { SLAB_OFFSETS, ARENA_CONFIG } from "./memory-arena.js";

class MasterAudioWorkletProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const sab = options?.processorOptions?.sharedBuffer;
    if (!sab) throw new Error("Missing SharedArrayBuffer");

    this.buffer = sab;
    this.totalCapacity = ARENA_CONFIG.MAX_VOICES;
    this.activeTier = 10000;

    this.sourcesMask = 0x40; // Default: Wavetable
    this.toposMask = 0x40;   // Default: Karplus-Strong
    this.distsMask = 0x08;   // Default: Golden Ratio Spiral

    // Memory Views
    this.voiceActive = new Uint8Array(this.buffer, SLAB_OFFSETS.VOICE_ACTIVE, this.totalCapacity);
    this.paramGain = new Float32Array(this.buffer, SLAB_OFFSETS.PARAM_GAIN, this.totalCapacity);
    this.paramPitchHz = new Float32Array(this.buffer, SLAB_OFFSETS.PARAM_PITCH_HZ, this.totalCapacity);
    this.paramPhaseRad = new Float32Array(this.buffer, SLAB_OFFSETS.PARAM_PHASE_RAD, this.totalCapacity);
    this.rcSmoothedGain = new Float32Array(this.buffer, SLAB_OFFSETS.RC_SMOOTHED_GAIN, this.totalCapacity);
    this.filterCutoff = new Float32Array(this.buffer, SLAB_OFFSETS.FILTER_CUTOFF, this.totalCapacity);
    this.filterRes = new Float32Array(this.buffer, SLAB_OFFSETS.FILTER_RES, this.totalCapacity);

    this.stateS1 = new Float32Array(this.buffer, SLAB_OFFSETS.STATE_S1, this.totalCapacity);
    this.stateS2 = new Float32Array(this.buffer, SLAB_OFFSETS.STATE_S2, this.totalCapacity);

    this.delayPools = new Float32Array(this.buffer, SLAB_OFFSETS.DELAY_POOLS, this.totalCapacity * 200);
    this.delayReadPtrs = new Uint32Array(this.buffer, SLAB_OFFSETS.DELAY_READ_PTRS, this.totalCapacity);
    this.delayLengths = new Uint32Array(this.buffer, SLAB_OFFSETS.DELAY_LENGTHS, this.totalCapacity);

    this.telemetry = new Uint32Array(this.buffer, SLAB_OFFSETS.TELEMETRY_BLOCK, 256);

    // SPSC Control Ring Views (0x00B00000)
    this.spscHead = new Uint32Array(this.buffer, SLAB_OFFSETS.SPSC_CONTROL + 0x00, 1);
    this.spscTail = new Uint32Array(this.buffer, SLAB_OFFSETS.SPSC_CONTROL + 0x40, 1);
    this.spscDataUint = new Uint32Array(this.buffer, SLAB_OFFSETS.SPSC_PAYLOAD, 4096 * 4);
    this.spscDataFloat = new Float32Array(this.buffer, SLAB_OFFSETS.SPSC_PAYLOAD, 4096 * 4);

    // Visualizer Ring Taps (0x00B50000)
    this.visHead = new Uint32Array(this.buffer, SLAB_OFFSETS.VIS_TAP_RING, 1);
    this.visDataIn = new Float32Array(this.buffer, SLAB_OFFSETS.VIS_TAP_DATA_IN, 128);
    this.visDataOut = new Float32Array(this.buffer, SLAB_OFFSETS.VIS_TAP_DATA_OUT, 128);

    // Processing Registers
    this.accumBusL = new Float32Array(128);
    this.accumBusR = new Float32Array(128);
    this.rawExcitation = new Float32Array(128);
    this.micScratch = new Float32Array(128);

    // Master Limiter & DC Blocker
    this.dcR = 1.0 - ((2.0 * Math.PI * 20.0) / 48000.0);
    this.dcX1_L = 0.0; this.dcY1_L = 0.0;
    this.dcX1_R = 0.0; this.dcY1_R = 0.0;

    this.limiterCeiling = 0.96605087; // -0.300 dBFS
    this.lookBufL = new Float32Array(24);
    this.lookBufR = new Float32Array(24);
    this.lookPtr = 0;
    this.currentGain = 1.0;
    this.targetGain = 1.0;
    this.attackAlpha = 1.0 - Math.exp(-1.0 / (24 * 0.5));
    this.releaseCoeff = Math.exp(-1.0 / (0.050 * 48000.0));

    this.twoPi = 2.0 * Math.PI;
    this.invSr = 1.0 / 48000.0;
    this.rcAlpha = 1.0 - Math.exp(-this.twoPi * 30.0 * this.invSr);

    // Fast PRNG Seed
    this.rngX = 0x12345678;
    this.rngY = 0x87654321;
  }

  _fastNoise() {
    let x = this.rngX; const y = this.rngY;
    this.rngX = y;
    x ^= x << 23; x ^= x >>> 17; x ^= y ^ (y >>> 26);
    this.rngY = x;
    return ((x + y) >>> 0) * 4.656612875245797e-10 * 2.0 - 1.0;
  }

  _drainSpsc() {
    const head = Atomics.load(this.spscHead, 0);
    let tail = Atomics.load(this.spscTail, 0);
    let processed = 0;

    while (tail !== head && processed < 256) {
      const slot = (tail & 4095) * 4;
      const vId = this.spscDataUint[slot + 0];
      const pId = this.spscDataUint[slot + 1];
      const val = this.spscDataFloat[slot + 3];

      switch (pId) {
        case 0: if (vId < this.totalCapacity) this.voiceActive[vId] = val > 0.5 ? 1 : 0; break;
        case 1: if (vId < this.totalCapacity) this.paramGain[vId] = val; break;
        case 2: if (vId < this.totalCapacity) this.paramPitchHz[vId] = val; break;
        case 5: if (vId < this.totalCapacity) this.filterCutoff[vId] = val; break;
        case 10: this.activeTier = Math.min(Math.floor(val), this.totalCapacity); break;
        case 11: this.sourcesMask = Math.floor(val); break;
        case 12: this.toposMask = Math.floor(val); break;
        case 13: this.distsMask = Math.floor(val); break;
      }
      tail = (tail + 1) >>> 0;
      processed++;
    }
    if (processed > 0) Atomics.store(this.spscTail, 0, tail);
  }

  process(inputs, outputs, parameters) {
    const outL = outputs[0][0];
    const outR = outputs[0][1];
    if (!outL || !outR) return true;

    // 1. Ingest Microphone Input
    const micInput = inputs[0]?.[0];
    if (micInput && micInput.length > 0 && (this.sourcesMask & 0x01)) {
      this.micScratch.set(micInput);
    } else {
      this.micScratch.fill(0.0);
    }

    // 2. Drain Control Ring Messages
    this._drainSpsc();

    this.accumBusL.fill(0.0);
    this.accumBusR.fill(0.0);
    this.rawExcitation.fill(0.0);

    const N = this.activeTier;
    const twoPi = this.twoPi;
    const invSr = this.invSr;
    const alpha = this.rcAlpha;
    const srcMask = this.sourcesMask;
    const topoMask = this.toposMask;

    // 3. Parallel Stream Synthesis Loop
    for (let v = 0; v < N; v++) {
      if (this.voiceActive[v] === 0) continue;

      let phase = this.paramPhaseRad[v];
      const inc = this.paramPitchHz[v] * twoPi * invSr;
      const targetGain = this.paramGain[v];
      let sGain = this.rcSmoothedGain[v];

      let s1 = this.stateS1[v];
      let s2 = this.stateS2[v];
      const cutoff = this.filterCutoff[v];
      const res = this.filterRes[v];

      const delayOffset = v * 200;
      let rPtr = this.delayReadPtrs[v];
      const dLen = this.delayLengths[v];

      for (let n = 0; n < 128; n++) {
        let exc = 0.0;
        if (srcMask & 0x01) exc += this.micScratch[n] * 0.7;
        if (srcMask & 0x02) exc += this._fastNoise() * 0.3;
        if (srcMask & 0x04) { s1 = s1 * 0.95 + this._fastNoise() * 0.05; exc += s1 * 0.4; }
        if (srcMask & 0x40) exc += Math.sin(phase);

        phase += inc;
        if (phase >= twoPi) phase -= twoPi;
        sGain += alpha * (targetGain - sGain);

        let sample = exc;
        if (topoMask & 0x40) {
          const delayed = this.delayPools[delayOffset + rPtr];
          const filtered = (sample + delayed) * 0.5 * (0.96 + res * 0.038);
          this.delayPools[delayOffset + rPtr] = filtered;
          rPtr = (rPtr + 1) % dLen;
          sample = delayed;
        } else if (topoMask & 0x04) {
          const hp = sample - s1 - s2;
          const bp = cutoff * hp + s1; s1 = cutoff * hp + bp;
          const lp = cutoff * bp + s2; s2 = cutoff * bp + lp;
          sample = lp;
        }

        if (s1 > -1e-25 && s1 < 1e-25) s1 = 0.0;
        if (s2 > -1e-25 && s2 < 1e-25) s2 = 0.0;

        const outVoice = sample * sGain;
        this.rawExcitation[n] += exc * 0.0001;
        this.accumBusL[n] += outVoice * 0.707;
        this.accumBusR[n] += outVoice * 0.707;
      }

      this.paramPhaseRad[v] = phase;
      this.rcSmoothedGain[v] = sGain;
      this.stateS1[v] = s1;
      this.stateS2[v] = s2;
      this.delayReadPtrs[v] = rPtr;
    }

    // 4. Master Bus Protection Chain (20 Hz DC-Blocker + Peak Limiter)
    const dcR = this.dcR;
    const ceiling = this.limiterCeiling;

    for (let n = 0; n < 128; n++) {
      let l = this.accumBusL[n];
      let r = this.accumBusR[n];

      if (!Number.isFinite(l)) l = 0.0;
      if (!Number.isFinite(r)) r = 0.0;

      const yL = l - this.dcX1_L + dcR * this.dcY1_L;
      this.dcX1_L = l; this.dcY1_L = (Math.abs(yL) < 1e-25) ? 0.0 : yL;

      const yR = r - this.dcX1_R + dcR * this.dcY1_R;
      this.dcX1_R = r; this.dcY1_R = (Math.abs(yR) < 1e-25) ? 0.0 : yR;

      const delL = this.lookBufL[this.lookPtr];
      const delR = this.lookBufR[this.lookPtr];
      this.lookBufL[this.lookPtr] = this.dcY1_L;
      this.lookBufR[this.lookPtr] = this.dcY1_R;
      this.lookPtr = (this.lookPtr + 1) % 24;

      const peak = Math.max(Math.abs(this.dcY1_L), Math.abs(this.dcY1_R));
      const reqGain = peak > ceiling ? (ceiling / peak) : 1.0;

      if (reqGain < this.targetGain) {
        this.targetGain = reqGain;
      } else {
        this.targetGain = reqGain + this.releaseCoeff * (this.targetGain - reqGain);
      }
      this.currentGain += this.attackAlpha * (this.targetGain - this.currentGain);

      let finalL = delL * this.currentGain;
      let finalR = delR * this.currentGain;

      if (finalL > ceiling) finalL = ceiling;
      if (finalL < -ceiling) finalL = -ceiling;
      if (finalR > ceiling) finalR = ceiling;
      if (finalR < -ceiling) finalR = -ceiling;

      outL[n] = finalL;
      outR[n] = finalR;
    }

    // 5. Visualizer Tap Write
    const isVisActive = Atomics.load(this.telemetry, 0x0A);
    if (isVisActive !== 0) {
      for (let n = 0; n < 128; n++) {
        this.visDataIn[n] = this.rawExcitation[n];
        this.visDataOut[n] = outL[n];
      }
      Atomics.add(this.visHead, 0, 128);
    }

    Atomics.add(this.telemetry, 1, 1);
    return true;
  }
}

registerProcessor("master-audio-processor", MasterAudioWorkletProcessor);
