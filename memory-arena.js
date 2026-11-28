/**
 * Hardened Linear Memory Arena & 128-Byte Cache-Line Aligned Allocator
 * UUID v7: 01a220ee-a340-7178-902d-d9cb8e00c0b3
 * Timestamp: 2026-11-28T06:54:00.000Z
 * Domain: DOM-01 (Low-Level Memory & SIMD Compute)
 */

export const ARENA_CONFIG = Object.freeze({
  TOTAL_BYTES: 33554432, // Exactly 32 MB
  MAX_VOICES: 10000,
  CACHE_LINE_BYTES: 128,
  MAX_DELAY_PER_VOICE: 200,
});

export const SLAB_OFFSETS = Object.freeze({
  // Voice Parameter Slabs (0x00000000 - 0x0007FFFF : 512 KB)
  VOICE_ACTIVE:     0x00000000, // Uint8Array   [16,384 B padded]
  PARAM_GAIN:       0x00004000, // Float32Array [65,536 B]
  PARAM_PITCH_HZ:   0x00014000, // Float32Array [65,536 B]
  PARAM_PHASE_RAD:  0x00024000, // Float32Array [65,536 B]
  RC_SMOOTHED_GAIN: 0x00034000, // Float32Array [65,536 B]
  FILTER_CUTOFF:    0x00044000, // Float32Array [65,536 B]
  FILTER_RES:       0x00054000, // Float32Array [65,536 B]

  // Filter States & Procedural Generators (0x00080000 - 0x001FFFFF : 1.5 MB)
  STATE_S1:         0x00080000, // Float32Array [65,536 B]
  STATE_S2:         0x00090000, // Float32Array [65,536 B]
  STATE_S3:         0x000A0000, // Float32Array [65,536 B]
  STATE_S4:         0x000B0000, // Float32Array [65,536 B]
  NOISE_STATE:      0x000C0000, // Float32Array [327,680 B] (8 states x 10,000 voices)

  // Physical Delay Line Arena (0x00200000 - 0x009FFFFF : 8 MB)
  DELAY_POOLS:      0x00200000, // Float32Array [2,097,152 floats]
  DELAY_READ_PTRS:  0x00A00000, // Uint32Array  [65,536 B]
  DELAY_LENGTHS:    0x00A10000, // Uint32Array  [65,536 B]

  // Lock-Free SPSC Control & Data Ring (0x00B00000 - 0x00B1FFFF : 128 KB)
  SPSC_CONTROL:     0x00B00000, // Atomic Head/Tail [64-byte isolated cache lines]
  SPSC_PAYLOAD:     0x00B00100, // 4,096 Slots x 16 Bytes [65,536 B]

  // Telemetry, Clock Synchronization & Safety Blocks (0x00B20000 - 0x00B20FFF : 4 KB)
  TELEMETRY_BLOCK:  0x00B20000, // Uint32Array  [1,024 B]
  INPUT_MIC_SLAB:   0x00B30000, // Float32Array [65,536 B]
  OPFS_RING_SLAB:   0x00B40000, // 16,384 Stereo Frames [131,072 B = 128 KB]

  // Dedicated Visualizer Tap Ring (0x00B50000 - 0x00B5FFFF : 64 KB)
  VIS_TAP_RING:     0x00B50000, // Visualizer Tap Control Block
  VIS_TAP_DATA_IN:  0x00B50080, // Float32Array [128 floats = 512 B]
  VIS_TAP_DATA_OUT: 0x00B50280, // Float32Array [128 floats = 512 B]
  VIS_BARK_POWERS:  0x00B50480, // Float32Array [24 floats = 96 B]
  VIS_SCALES_STATS: 0x00B50500, // Float32Array [256 floats = 1024 B]
});

export class HardenedAudioMemoryArena {
  constructor(existingBuffer = null) {
    if (existingBuffer) {
      if (!(existingBuffer instanceof SharedArrayBuffer)) {
        throw new TypeError("Backing store must be an instance of SharedArrayBuffer.");
      }
      if (existingBuffer.byteLength < ARENA_CONFIG.TOTAL_BYTES) {
        throw new RangeError(`Buffer must be exactly ${ARENA_CONFIG.TOTAL_BYTES} bytes.`);
      }
      this.buffer = existingBuffer;
    } else {
      if (typeof SharedArrayBuffer === "undefined") {
        throw new Error("SharedArrayBuffer is disabled. Enforce COOP/COEP headers.");
      }
      this.buffer = new SharedArrayBuffer(ARENA_CONFIG.TOTAL_BYTES);
    }

    this._bindViews();
    this._verifyCacheLineIsolation();
  }

  _bindViews() {
    const b = this.buffer;
    const v = ARENA_CONFIG.MAX_VOICES;

    this.voiceActive = new Uint8Array(b, SLAB_OFFSETS.VOICE_ACTIVE, v);
    this.paramGain = new Float32Array(b, SLAB_OFFSETS.PARAM_GAIN, v);
    this.paramPitchHz = new Float32Array(b, SLAB_OFFSETS.PARAM_PITCH_HZ, v);
    this.paramPhaseRad = new Float32Array(b, SLAB_OFFSETS.PARAM_PHASE_RAD, v);
    this.rcSmoothedGain = new Float32Array(b, SLAB_OFFSETS.RC_SMOOTHED_GAIN, v);
    this.filterCutoff = new Float32Array(b, SLAB_OFFSETS.FILTER_CUTOFF, v);
    this.filterRes = new Float32Array(b, SLAB_OFFSETS.FILTER_RES, v);

    this.stateS1 = new Float32Array(b, SLAB_OFFSETS.STATE_S1, v);
    this.stateS2 = new Float32Array(b, SLAB_OFFSETS.STATE_S2, v);
    this.stateS3 = new Float32Array(b, SLAB_OFFSETS.STATE_S3, v);
    this.stateS4 = new Float32Array(b, SLAB_OFFSETS.STATE_S4, v);
    this.noiseState = new Float32Array(b, SLAB_OFFSETS.NOISE_STATE, v * 8);

    this.delayPools = new Float32Array(b, SLAB_OFFSETS.DELAY_POOLS, v * ARENA_CONFIG.MAX_DELAY_PER_VOICE);
    this.delayReadPtrs = new Uint32Array(b, SLAB_OFFSETS.DELAY_READ_PTRS, v);
    this.delayLengths = new Uint32Array(b, SLAB_OFFSETS.DELAY_LENGTHS, v);

    this.telemetryBlock = new Uint32Array(b, SLAB_OFFSETS.TELEMETRY_BLOCK, 256);
    this.micSinkSlab = new Float32Array(b, SLAB_OFFSETS.INPUT_MIC_SLAB, 16384);
  }

  _verifyCacheLineIsolation() {
    for (const [key, offset] of Object.entries(SLAB_OFFSETS)) {
      if (offset % ARENA_CONFIG.CACHE_LINE_BYTES !== 0) {
        throw new Error(`Cache alignment violation: ${key} (0x${offset.toString(16)}) must be 128-byte aligned.`);
      }
    }
  }

  zeroAllMemory() {
    new Uint8Array(this.buffer).fill(0);
  }

  initializeVoiceTier(activeCount = 10000) {
    const N = Math.min(activeCount, ARENA_CONFIG.MAX_VOICES);
    for (let i = 0; i < N; i++) {
      this.voiceActive[i] = 1;
      this.paramGain[i] = 0.0001;
      this.rcSmoothedGain[i] = 0.0001;
      this.paramPitchHz[i] = 55.0 * Math.pow(64.0, i / N);
      this.paramPhaseRad[i] = (i / N) * 2.0 * Math.PI;
      this.filterCutoff[i] = 0.15;
      this.filterRes[i] = 0.3;
      this.delayLengths[i] = 20 + (i % 160);
      this.delayReadPtrs[i] = 0;
    }
  }
}
