/**
 * Predictive Thermal & CPU Governor (Welford One-Pass Algorithm)
 * UUID v7: 01a2201c-1100-70ec-8adb-b091594b3132
 * Timestamp: 2026-11-28T03:04:00.000Z
 * Guarantee: Zero Drift across Infinite Cycles (M2 >= 0)
 */

export const GOVERNOR_TIERS = Object.freeze({
  TIER_10K: 10000,
  TIER_5K: 5000,
  TIER_1K: 1000,
});

export class HardenedThermalGovernor {
  constructor(windowSize = 120) {
    this.windowSize = windowSize;
    this.history = new Float32Array(windowSize);
    this.cursor = 0;
    this.count = 0;

    this.mean = 0.0;
    this.M2 = 0.0;
    this.currentTier = GOVERNOR_TIERS.TIER_10K;
    this.recoveryCounter = 0;
    this.recoveryThreshold = 1800; // ~4.8 s hysteresis
  }

  evaluate(elapsedMs) {
    this.history[this.cursor] = elapsedMs;
    this.cursor = (this.cursor + 1) % this.windowSize;
    if (this.count < this.windowSize) this.count++;

    let m = 0.0;
    let m2 = 0.0;
    for (let i = 0; i < this.count; i++) {
      const val = this.history[i];
      const delta = val - m;
      m += delta / (i + 1);
      const delta2 = val - m;
      m2 += delta * delta2;
    }
    this.mean = m;
    this.M2 = m2;

    const variance = this.count > 1 ? this.M2 / (this.count - 1) : 0.0;
    const stdDev = Math.sqrt(Math.max(0.0, variance));
    const predictedDuration = this.mean + 2.5 * stdDev;

    // Trigger tier shedding at >= 1.866 ms (70% of 2.67 ms deadline)
    if (predictedDuration >= 1.866) {
      this.recoveryCounter = 0;
      if (this.currentTier === GOVERNOR_TIERS.TIER_10K) {
        this.currentTier = GOVERNOR_TIERS.TIER_5K;
      } else if (this.currentTier === GOVERNOR_TIERS.TIER_5K) {
        this.currentTier = GOVERNOR_TIERS.TIER_1K;
      }
    } else if (predictedDuration <= 1.20) {
      this.recoveryCounter++;
      if (this.recoveryCounter >= this.recoveryThreshold) {
        this.recoveryCounter = 0;
        if (this.currentTier === GOVERNOR_TIERS.TIER_1K) {
          this.currentTier = GOVERNOR_TIERS.TIER_5K;
        } else if (this.currentTier === GOVERNOR_TIERS.TIER_5K) {
          this.currentTier = GOVERNOR_TIERS.TIER_10K;
        }
      }
    } else {
      this.recoveryCounter = 0;
    }

    return this.currentTier;
  }
}
