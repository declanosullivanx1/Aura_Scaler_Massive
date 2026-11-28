/**
 * 64-Tap Kaiser-Windowed Polyphase Rational Resampler
 * UUID v7: 01a2201c-1100-77be-ba5d-0ca8f83b83d3
 * Timestamp: 2026-11-28T03:04:00.000Z
 * Ratio: L/M = 160 / 147 | Stopband Attenuation: >= 80 dB
 */

export class PolyphaseResampler {
  constructor(inRate = 44100, outRate = 48000) {
    this.inRate = inRate;
    this.outRate = outRate;
    this.isBypass = inRate === outRate;

    if (this.isBypass) {
      this.L = 1;
      this.M = 1;
      return;
    }

    const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
    const g = gcd(outRate, inRate);
    this.L = outRate / g; // 160
    this.M = inRate / g;  // 147

    this.tapsPerPhase = 64;
    this.totalTaps = this.L * this.tapsPerPhase;

    this.ringState = new Float32Array(this.tapsPerPhase * 2);
    this.ringIndex = 0;
    this.phaseAcc = 0;

    this.filterBank = new Float32Array(this.totalTaps);
    this._initFilterBank();
  }

  _besselI0(x) {
    let sum = 1.0;
    let u = 1.0;
    const half = x * 0.5;
    for (let k = 1; k < 25; k++) {
      u *= (half / k);
      const term = u * u;
      sum += term;
      if (term < 1e-12 * sum) break;
    }
    return sum;
  }

  _initFilterBank() {
    const beta = 7.865;
    const denom = this._besselI0(beta);
    const half = (this.totalTaps - 1) * 0.5;
    const cutoff = 0.5 / this.L;

    for (let i = 0; i < this.totalTaps; i++) {
      const n = i - half;
      let sinc = 1.0;
      if (n !== 0) {
        const pin = Math.PI * n * cutoff * 2.0;
        sinc = Math.sin(pin) / pin;
      }
      const r = (2.0 * i) / (this.totalTaps - 1) - 1.0;
      const w = this._besselI0(beta * Math.sqrt(Math.max(0.0, 1.0 - r * r))) / denom;
      this.filterBank[i] = sinc * w * this.L;
    }
  }

  process(inChunk, outChunk) {
    if (this.isBypass) {
      outChunk.set(inChunk);
      return inChunk.length;
    }

    const inLen = inChunk.length;
    const outLen = outChunk.length;
    const taps = this.tapsPerPhase;
    let produced = 0;

    for (let i = 0; i < inLen; i++) {
      this.ringState[this.ringIndex] = inChunk[i];
      this.ringState[this.ringIndex + taps] = inChunk[i];

      while (this.phaseAcc < this.L) {
        if (produced >= outLen) break;

        const phaseOffset = this.phaseAcc * taps;
        const readOffset = this.ringIndex + 1;
        let sum = 0.0;

        for (let k = 0; k < taps; k++) {
          sum += this.filterBank[phaseOffset + k] * this.ringState[readOffset + k];
        }

        outChunk[produced++] = sum;
        this.phaseAcc += this.M;
      }

      this.phaseAcc -= this.L;
      this.ringIndex = (this.ringIndex - 1 + taps) % taps;
    }

    return produced;
  }
}
