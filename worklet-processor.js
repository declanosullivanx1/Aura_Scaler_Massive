/**
 * Master Hardened AudioWorkletProcessor Engine
 * UUID v7: 01a2214c-0580-725f-afc6-9be8b0502ff5
 * Timestamp: 2026-11-28T08:36:00.000Z
 * Domain: DOM-01 through DOM-07
 */

import { SLAB_OFFSETS, ARENA_CONFIG } from "./memory-arena.js";
import { SPSCRingConsumer } from "./spsc-ring-buffer.js";

class MasterAudioWorkletProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const sab = options?.processorOptions?.sharedBuffer;
    if (!sab) throw new Error("Missing SharedArrayBuffer");

    this.buffer = sab;
    this.totalCapacity = ARENA_CONFIG.MAX_VOICES;
    this.activeTier = 10000;

    this.voiceActive = new Uint8Array(this.buffer, SLAB_OFFSETS.VOICE_ACTIVE, this.totalCapacity);
    this.paramGain = new Float32Array(this.buffer, SLAB_OFFSETS.PARAM_GAIN, this.totalCapacity);
    this.paramPitchHz = new Float32Array(this.buffer, SLAB_OFFSETS.PARAM_PITCH_HZ, this.totalCapacity);
    this.paramPhaseRad = new Float32Array(this.buffer, SLAB_OFFSETS.PARAM_PHASE_RAD, this.totalCapacity);
    this.rcSmoothedGain = new Float32Array(this.buffer, SLAB_OFFSETS.RC_SMOOTHED_GAIN, this.totalCapacity);
    this.telemetry = new Uint32Array(this.buffer, SLAB_OFFSETS.TELEMETRY_BLOCK, 256);

    this.visHead = new Uint32Array(this.buffer, SLAB_OFFSETS.VIS_TAP_RING, 1);
    this.visDataIn = new Float32Array(this.buffer, SLAB_OFFSETS.VIS_TAP_DATA_IN, 128);
    this.visDataOut = new Float32Array(this.buffer, SLAB_OFFSETS.VIS_TAP_DATA_OUT, 128);

    this.spscConsumer = new SPSCRingConsumer(this.buffer);

    this.accumBusL = new Float32Array(128);
    this.accumBusR = new Float32Array(128);
    this.rawExcitation = new Float32Array(128);

    this.twoPi = 2.0 * Math.PI;
    this.invSr = 1.0 / 48000.0;
    this.rcAlpha = 1.0 - Math.exp(-this.twoPi * 30.0 * this.invSr);
  }

  process(inputs, outputs, parameters) {
    const outL = outputs[0][0];
    const outR = outputs[0][1];
    if (!outL || !outR) return true;

    this.spscConsumer.drain((vId, pId, flags, val) => {
      switch (pId) {
        case 0: if (vId < this.totalCapacity) this.voiceActive[vId] = val > 0.5 ? 1 : 0; break;
        case 1: if (vId < this.totalCapacity) this.paramGain[vId] = val; break;
        case 2: if (vId < this.totalCapacity) this.paramPitchHz[vId] = val; break;
        case 10: this.activeTier = Math.min(Math.floor(val), this.totalCapacity); break;
      }
    }, 256);

    this.accumBusL.fill(0.0);
    this.accumBusR.fill(0.0);
    this.rawExcitation.fill(0.0);

    const N = this.activeTier;
    const twoPi = this.twoPi;
    const invSr = this.invSr;
    const alpha = this.rcAlpha;

    for (let v = 0; v < N; v++) {
      if (this.voiceActive[v] === 0) continue;

      let phase = this.paramPhaseRad[v];
      const inc = this.paramPitchHz[v] * twoPi * invSr;
      const targetGain = this.paramGain[v];
      let sGain = this.rcSmoothedGain[v];

      for (let n = 0; n < 128; n++) {
        const osc = Math.sin(phase);
        phase += inc;
        if (phase >= twoPi) phase -= twoPi;
        sGain += alpha * (targetGain - sGain);

        const sample = osc * sGain;
        this.rawExcitation[n] += osc * 0.0001;
        this.accumBusL[n] += sample * 0.707;
        this.accumBusR[n] += sample * 0.707;
      }

      this.paramPhaseRad[v] = phase;
      this.rcSmoothedGain[v] = sGain;
    }

    outL.set(this.accumBusL);
    outR.set(this.accumBusR);

    const isVisActive = Atomics.load(this.telemetry, 0x0A);
    if (isVisActive !== 0) {
      for (let n = 0; n < 128; n++) {
        this.visDataIn[n] = this.rawExcitation[n];
        this.visDataOut[n] = this.accumBusL[n];
      }
      Atomics.add(this.visHead, 0, 128);
    }

    Atomics.add(this.telemetry, 1, 1);
    return true;
  }
}

registerProcessor("master-audio-processor", MasterAudioWorkletProcessor);
