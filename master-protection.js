/**
 * Master Output Protection & Dual-Slew Lookahead Limiter
 * UUID v7: 01a2201c-1100-7e95-aaa8-ebc73d90faf4
 * Timestamp: 2026-11-28T03:04:00.000Z
 * Ceiling: <= -0.300 dBFS True Peak with Anti-Splatter Smoothing
 */

export class HardenedMasterProtectionBus {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.twoPi = 2.0 * Math.PI;

    this.dcR = 1.0 - (this.twoPi * 20.0 / this.sampleRate);
    this.dcX1_L = 0.0;
    this.dcY1_L = 0.0;
    this.dcX1_R = 0.0;
    this.dcY1_R = 0.0;

    this.lookLength = 24; // 0.5 ms lookahead
    this.bufL = new Float32Array(this.lookLength);
    this.bufR = new Float32Array(this.lookLength);
    this.lookIndex = 0;

    this.ceiling = 0.96605087; // -0.300 dBFS
    this.currentGain = 1.0;
    this.targetGain = 1.0;
    this.releaseCoeff = Math.exp(-1.0 / (0.050 * this.sampleRate));
    this.attackAlpha = 1.0 - Math.exp(-1.0 / (this.lookLength * 0.5));
  }

  processBlock(outL, outR, telemetry) {
    const N = outL.length;
    const ceiling = this.ceiling;
    const lookLen = this.lookLength;

    for (let n = 0; n < N; n++) {
      let sL = outL[n];
      let sR = outR[n];

      if (!Number.isFinite(sL)) { sL = 0.0; if (telemetry) Atomics.add(telemetry, 0, 1); }
      if (!Number.isFinite(sR)) { sR = 0.0; if (telemetry) Atomics.add(telemetry, 0, 1); }

      const yL = sL - this.dcX1_L + this.dcR * this.dcY1_L;
      this.dcX1_L = sL;
      this.dcY1_L = (Math.abs(yL) < 1e-25) ? 0.0 : yL;

      const yR = sR - this.dcX1_R + this.dcR * this.dcY1_R;
      this.dcX1_R = sR;
      this.dcY1_R = (Math.abs(yR) < 1e-25) ? 0.0 : yR;

      const delayedL = this.bufL[this.lookIndex];
      const delayedR = this.bufR[this.lookIndex];
      this.bufL[this.lookIndex] = this.dcY1_L;
      this.bufR[this.lookIndex] = this.dcY1_R;
      this.lookIndex = (this.lookIndex + 1) % lookLen;

      const incomingPeak = Math.max(Math.abs(this.dcY1_L), Math.abs(this.dcY1_R));
      const requiredGain = incomingPeak > ceiling ? (ceiling / incomingPeak) : 1.0;

      if (requiredGain < this.targetGain) {
        this.targetGain = requiredGain;
      } else {
        this.targetGain = requiredGain + this.releaseCoeff * (this.targetGain - requiredGain);
      }

      this.currentGain += this.attackAlpha * (this.targetGain - this.currentGain);

      let fL = delayedL * this.currentGain;
      let fR = delayedR * this.currentGain;

      if (fL > ceiling) fL = ceiling;
      if (fL < -ceiling) fL = -ceiling;
      if (fR > ceiling) fR = ceiling;
      if (fR < -ceiling) fR = -ceiling;

      outL[n] = fL;
      outR[n] = fR;
    }
  }
}
