/**
 * Real-Time AudioWorklet Processor Kernel (10k Streams)
 * UUID v7: 01a2201c-1100-739b-8d12-872617ae33d3
 * Timestamp: 2026-11-28T03:04:00.000Z
 * Canonical Parameters: 48,000 Hz Locked | 128-Sample Render Quantum
 */

import { SLAB_OFFSETS, ARENA_CONFIG } from "./memory-arena.js";
import { SPSCRingConsumer } from "./spsc-ring-buffer.js";
import { DistributionMatrixKernel, DIST_MODES } from "./distribution-matrix.js";
import { HardenedThermalGovernor } from "./thermal-governor.js";
import { HardenedMasterProtectionBus } from "./master-protection.js";
import { PolyphaseResampler } from "./polyphase-resampler.js";

class HardenedAudioWorkletProcessor extends AudioWorkletProcessor {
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
    this.filterCutoff = new Float32Array(this.buffer, SLAB_OFFSETS.FILTER_CUTOFF, this.totalCapacity);
    this.filterRes = new Float32Array(this.buffer, SLAB_OFFSETS.FILTER_RES, this.totalCapacity);

    this.stateS1 = new Float32Array(this.buffer, SLAB_OFFSETS.STATE_S1, this.totalCapacity);
    this.stateS2 = new Float32Array(this.buffer, SLAB_OFFSETS.STATE_S2, this.totalCapacity);
    this.stateS3 = new Float32Array(this.buffer, SLAB_OFFSETS.STATE_S3, this.totalCapacity);
    this.stateS4 = new Float32Array(this.buffer, SLAB_OFFSETS.STATE_S4, this.totalCapacity);
    this.noiseState = new Float32Array(this.buffer, SLAB_OFFSETS.NOISE_STATE, this.totalCapacity * 8);

    this.delayPools = new Float32Array(this.buffer, SLAB_OFFSETS.DELAY_POOLS, this.totalCapacity * 200);
    this.delayReadPtrs = new Uint32Array(this.buffer, SLAB_OFFSETS.DELAY_READ_PTRS, this.totalCapacity);
    this.delayLengths = new Uint32Array(this.buffer, SLAB_OFFSETS.DELAY_LENGTHS, this.totalCapacity);

    this.telemetry = new Uint32Array(this.buffer, SLAB_OFFSETS.TELEMETRY_BLOCK, 256);

    this.spscConsumer = new SPSCRingConsumer(this.buffer);
    this.distKernel = new DistributionMatrixKernel(this.totalCapacity);
    this.governor = new HardenedThermalGovernor(120);
    this.masterBus = new HardenedMasterProtectionBus(48000);
    this.resampler = new PolyphaseResampler(sampleRate, 48000);

    this.activeDistMode = DIST_MODES.GOLDEN_RATIO_SPIRAL;
    this.activeTopology = 6; // Karplus-Strong Resonator
    this.accumBusL = new Float32Array(128);
    this.accumBusR = new Float32Array(128);
    this.micScratch = new Float32Array(128);

    this.twoPi = 2.0 * Math.PI;
    this.invSr = 1.0 / 48000.0;
    this.rcAlpha = 1.0 - Math.exp(-this.twoPi * 30.0 * this.invSr);
  }

  process(inputs, outputs, parameters) {
    const tStart = currentTime;
    const outL = outputs[0][0];
    const outR = outputs[0][1];
    if (!outL || !outR) return true;

    const micInput = inputs[0]?.[0];
    if (micInput && micInput.length > 0) {
      this.resampler.process(micInput, this.micScratch);
    } else {
      this.micScratch.fill(0.0);
    }

    this.spscConsumer.drain((vId, pId, flags, val) => {
      if (vId < this.totalCapacity) {
        switch (pId) {
          case 0: this.voiceActive[vId] = val > 0.5 ? 1 : 0; break;
          case 1: this.paramGain[vId] = val; break;
          case 2: this.paramPitchHz[vId] = val; break;
          case 5: this.filterCutoff[vId] = val; break;
          case 6: this.activeDistMode = Math.floor(val); break;
          case 7: this.activeTopology = Math.floor(val); break;
        }
      }
    }, 256);

    const matrix = this.distKernel.compute(this.activeDistMode, this.activeTier);

    this.accumBusL.fill(0.0);
    this.accumBusR.fill(0.0);

    const N = this.activeTier;
    const twoPi = this.twoPi;
    const invSr = this.invSr;
    const alpha = this.rcAlpha;
    const topo = this.activeTopology;

    for (let v = 0; v < N; v++) {
      if (this.voiceActive[v] === 0) continue;

      const mBase = v * 11;
      const targetGain = matrix[mBase + 0];
      const pitch = matrix[mBase + 1];
      const panAzimuth = matrix[mBase + 3];
      const panL = Math.cos((panAzimuth + 1.570796) * 0.5);
      const panR = Math.sin((panAzimuth + 1.570796) * 0.5);

      let phase = this.paramPhaseRad[v];
      const inc = pitch * twoPi * invSr;
      let sGain = this.rcSmoothedGain[v];

      let s1 = this.stateS1[v];
      let s2 = this.stateS2[v];
      const cutoff = this.filterCutoff[v];
      const res = this.filterRes[v];

      const delayOffset = v * 200;
      let rPtr = this.delayReadPtrs[v];
      const dLen = this.delayLengths[v];

      for (let n = 0; n < 128; n++) {
        let sample = Math.sin(phase) + this.micScratch[n] * 0.5;
        phase += inc;
        if (phase >= twoPi) phase -= twoPi;

        sGain += alpha * (targetGain - sGain);

        switch (topo) {
          case 2: { // SVF
            const hp = sample - s1 - s2;
            const bp = cutoff * hp + s1;
            s1 = cutoff * hp + bp;
            const lp = cutoff * bp + s2;
            s2 = cutoff * bp + lp;
            sample = lp;
            break;
          }
          case 4: { // ZDF 4-Pole
            const sigma = sample - 4.0 * res * s2;
            const sat = sigma - (sigma * sigma * sigma) * 0.33333333;
            s1 += cutoff * (sat - s1);
            s2 += cutoff * (s1 - s2);
            sample = s2;
            break;
          }
          case 6: { // Karplus-Strong
            const delayed = this.delayPools[delayOffset + rPtr];
            const filtered = (sample + delayed) * 0.5 * (0.96 + res * 0.038);
            this.delayPools[delayOffset + rPtr] = filtered;
            rPtr = (rPtr + 1) % dLen;
            sample = delayed;
            break;
          }
          default: { // Schroeder All-Pass
            const delayed = this.delayPools[delayOffset + rPtr];
            const y = delayed - cutoff * sample;
            this.delayPools[delayOffset + rPtr] = sample + cutoff * y;
            rPtr = (rPtr + 1) % dLen;
            sample = y;
            break;
          }
        }

        if (s1 > -1e-25 && s1 < 1e-25) s1 = 0.0;
        if (s2 > -1e-25 && s2 < 1e-25) s2 = 0.0;

        const outVoice = sample * sGain;
        this.accumBusL[n] += outVoice * panL;
        this.accumBusR[n] += outVoice * panR;
      }

      this.paramPhaseRad[v] = phase;
      this.rcSmoothedGain[v] = sGain;
      this.stateS1[v] = s1;
      this.stateS2[v] = s2;
      this.delayReadPtrs[v] = rPtr;
    }

    this.masterBus.processBlock(this.accumBusL, this.accumBusR, this.telemetry);
    outL.set(this.accumBusL);
    outR.set(this.accumBusR);

    const elapsedMs = (currentTime - tStart) * 1000.0;
    this.activeTier = this.governor.evaluate(elapsedMs);

    Atomics.add(this.telemetry, 1, 1);
    return true;
  }
}

registerProcessor("hardened-audio-processor", HardenedAudioWorkletProcessor);
