/**
 * 12-Mode Control-Rate Distribution Matrix across 11 Scaling Dimensions
 * UUID v7: 01a2201c-1100-71fd-a18a-066e0422445e
 * Timestamp: 2026-11-28T03:04:00.000Z
 * Execution Cadence: Block-rate (128-sample boundaries) with Zero Heap Allocations
 */

export const DIST_MODES = Object.freeze({
  LINEAR_GRADIENT: 0,
  EXPONENTIAL_CURVE: 1,
  STRIDED_MODULO: 2,
  GOLDEN_RATIO_SPIRAL: 3,
  FIBONACCI_INTERVALS: 4,
  PRIME_INTERLEAVING: 5,
  STOCHASTIC_UNIFORM: 6,
  GAUSSIAN_CLUMPING: 7,
  BI_MODAL_SPLIT: 8,
  HARMONIC_SERIES: 9,
  CHAOTIC_ATTRACTOR: 10,
  BIT_REVERSED_INTERLEAVE: 11,
});

export const SCALING_DIMENSIONS = Object.freeze({
  AMPLITUDE_GAIN: 0,
  FREQUENCY_PITCH: 1,
  PHASE_ROTATION: 2,
  STEREO_PAN_AZIMUTH: 3,
  ELEVATION_ALTITUDE: 4,
  PROXIMITY_DISTANCE: 5,
  TEMPORAL_DELAY_OFFSET: 6,
  SPECTRAL_TILT: 7,
  HARMONIC_DRIVE: 8,
  TRANSIENT_RATE: 9,
  MODULATION_DEPTH: 10,
});

export class DistributionMatrixKernel {
  constructor(capacity = 10000) {
    this.capacity = capacity;
    this.phi = 1.618033988749895;

    this.primeTable = new Uint32Array(capacity);
    this.fibTable = new Uint32Array(64);
    this.bitRevTable = new Uint16Array(capacity);
    this.matrixSlab = new Float32Array(11 * capacity);

    this._precompute();
  }

  _precompute() {
    let pCount = 0;
    let cand = 2;
    while (pCount < this.capacity) {
      let isPrime = true;
      const root = Math.sqrt(cand);
      for (let i = 2; i <= root; i++) {
        if (cand % i === 0) { isPrime = false; break; }
      }
      if (isPrime) this.primeTable[pCount++] = cand;
      cand++;
    }

    this.fibTable[0] = 1;
    this.fibTable[1] = 2;
    for (let i = 2; i < 64; i++) {
      this.fibTable[i] = (this.fibTable[i - 1] + this.fibTable[i - 2]) >>> 0;
    }

    for (let i = 0; i < this.capacity; i++) {
      let v = i;
      let r = 0;
      for (let b = 0; b < 14; b++) {
        r = (r << 1) | (v & 1);
        v >>= 1;
      }
      this.bitRevTable[i] = r;
    }
  }

  compute(mode, activeCount) {
    const N = Math.max(1, Math.min(activeCount, this.capacity));
    const phi = this.phi;

    for (let i = 0; i < N; i++) {
      let u = 0.0;
      switch (mode) {
        case DIST_MODES.LINEAR_GRADIENT:
          u = i / (N - 1 || 1);
          break;
        case DIST_MODES.EXPONENTIAL_CURVE:
          u = (Math.exp((i / (N - 1 || 1)) * 3.0) - 1.0) / (Math.exp(3.0) - 1.0);
          break;
        case DIST_MODES.STRIDED_MODULO:
          u = (i % 8) / 8.0;
          break;
        case DIST_MODES.GOLDEN_RATIO_SPIRAL:
          u = (i * (phi - 1.0)) % 1.0;
          break;
        case DIST_MODES.FIBONACCI_INTERVALS:
          u = (this.fibTable[i % 32] % 1000) / 1000.0;
          break;
        case DIST_MODES.PRIME_INTERLEAVING:
          u = (this.primeTable[i] % 10007) / 10007.0;
          break;
        case DIST_MODES.STOCHASTIC_UNIFORM: {
          const s = (i * 1664525 + 1013904223) >>> 0;
          u = s / 4294967296.0;
          break;
        }
        case DIST_MODES.GAUSSIAN_CLUMPING: {
          const s1 = (i * 1664525 + 1013904223) >>> 0;
          const s2 = (s1 * 1664525 + 1013904223) >>> 0;
          u = Math.max(0.0, Math.min(1.0, ((s1 / 4294967296.0) + (s2 / 4294967296.0)) * 0.5));
          break;
        }
        case DIST_MODES.BI_MODAL_SPLIT:
          u = (i % 2 === 0) ? (0.2 + (i % 50) * 0.002) : (0.8 - (i % 50) * 0.002);
          break;
        case DIST_MODES.HARMONIC_SERIES:
          u = 1.0 / ((i % 32) + 1);
          break;
        case DIST_MODES.CHAOTIC_ATTRACTOR: {
          let x = 0.1, y = 0.1;
          for (let step = 0; step < (i % 8); step++) {
            const nx = 1.0 - 1.4 * x * x + y;
            y = 0.3 * x;
            x = Math.abs(nx) > 1.5 ? 0.1 : nx;
          }
          u = (x + 1.5) / 3.0;
          break;
        }
        case DIST_MODES.BIT_REVERSED_INTERLEAVE:
          u = this.bitRevTable[i] / 16384.0;
          break;
      }

      if (u < 0.0) u = 0.0;
      if (u > 1.0) u = 1.0;

      const base = i * 11;
      this.matrixSlab[base + SCALING_DIMENSIONS.AMPLITUDE_GAIN]        = 0.00005 + u * 0.00045;
      this.matrixSlab[base + SCALING_DIMENSIONS.FREQUENCY_PITCH]       = 55.0 * Math.pow(64.0, u);
      this.matrixSlab[base + SCALING_DIMENSIONS.PHASE_ROTATION]        = u * 2.0 * Math.PI;
      this.matrixSlab[base + SCALING_DIMENSIONS.STEREO_PAN_AZIMUTH]    = (u * 2.0 - 1.0) * 1.570796;
      this.matrixSlab[base + SCALING_DIMENSIONS.ELEVATION_ALTITUDE]    = (u * 2.0 - 1.0) * 0.785398;
      this.matrixSlab[base + SCALING_DIMENSIONS.PROXIMITY_DISTANCE]    = 0.5 + u * 19.5;
      this.matrixSlab[base + SCALING_DIMENSIONS.TEMPORAL_DELAY_OFFSET] = u * 4800.0;
      this.matrixSlab[base + SCALING_DIMENSIONS.SPECTRAL_TILT]         = (u * 2.0 - 1.0) * 12.0;
      this.matrixSlab[base + SCALING_DIMENSIONS.HARMONIC_DRIVE]        = 1.0 + u * 9.0;
      this.matrixSlab[base + SCALING_DIMENSIONS.TRANSIENT_RATE]        = 0.2 + u * 19.8;
      this.matrixSlab[base + SCALING_DIMENSIONS.MODULATION_DEPTH]      = u;
    }

    return this.matrixSlab;
  }
}
