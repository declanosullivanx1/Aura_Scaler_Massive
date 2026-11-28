/**
 * Lock-Free Single-Producer Single-Consumer (SPSC) Ring Buffer
 * UUID v7: 01a2201c-1100-7ce0-8514-7bc387ff725f
 * Timestamp: 2026-11-28T03:04:00.000Z
 * Memory Model: 64-Byte Isolated Atomic Head/Tail with Release-Acquire Semantics
 */

import { SLAB_OFFSETS } from "./memory-arena.js";

export const SPSC_LAYOUT = Object.freeze({
  CAPACITY: 4096,
  MASK: 4095,
  WORDS_PER_PACKET: 4,
  HEAD_OFFSET: 0x00,
  TAIL_OFFSET: 0x40,
  DROPS_OFFSET: 0x80,
});

export class SPSCRingProducer {
  constructor(sharedBuffer) {
    this.buffer = sharedBuffer;
    this.base = SLAB_OFFSETS.SPSC_CONTROL;

    this.headView = new Uint32Array(this.buffer, this.base + SPSC_LAYOUT.HEAD_OFFSET, 1);
    this.tailView = new Uint32Array(this.buffer, this.base + SPSC_LAYOUT.TAIL_OFFSET, 1);
    this.dropsView = new Uint32Array(this.buffer, this.base + SPSC_LAYOUT.DROPS_OFFSET, 1);

    this.uintData = new Uint32Array(this.buffer, SLAB_OFFSETS.SPSC_PAYLOAD, SPSC_LAYOUT.CAPACITY * 4);
    this.floatData = new Float32Array(this.buffer, SLAB_OFFSETS.SPSC_PAYLOAD, SPSC_LAYOUT.CAPACITY * 4);
  }

  enqueue(voiceId, paramId, flags, value) {
    const head = Atomics.load(this.headView, 0);
    const tail = Atomics.load(this.tailView, 0);

    if ((head - tail) >= SPSC_LAYOUT.CAPACITY) {
      Atomics.add(this.dropsView, 0, 1);
      return false;
    }

    const slot = (head & SPSC_LAYOUT.MASK) * SPSC_LAYOUT.WORDS_PER_PACKET;
    this.uintData[slot + 0] = voiceId >>> 0;
    this.uintData[slot + 1] = paramId >>> 0;
    this.uintData[slot + 2] = flags >>> 0;
    this.floatData[slot + 3] = Number(value);

    Atomics.store(this.headView, 0, (head + 1) >>> 0);
    return true;
  }
}

export class SPSCRingConsumer {
  constructor(sharedBuffer) {
    this.buffer = sharedBuffer;
    this.base = SLAB_OFFSETS.SPSC_CONTROL;

    this.headView = new Uint32Array(this.buffer, this.base + SPSC_LAYOUT.HEAD_OFFSET, 1);
    this.tailView = new Uint32Array(this.buffer, this.base + SPSC_LAYOUT.TAIL_OFFSET, 1);

    this.uintData = new Uint32Array(this.buffer, SLAB_OFFSETS.SPSC_PAYLOAD, SPSC_LAYOUT.CAPACITY * 4);
    this.floatData = new Float32Array(this.buffer, SLAB_OFFSETS.SPSC_PAYLOAD, SPSC_LAYOUT.CAPACITY * 4);
  }

  drain(handler, maxPackets = 256) {
    const head = Atomics.load(this.headView, 0);
    let tail = Atomics.load(this.tailView, 0);
    let processed = 0;

    while (tail !== head && processed < maxPackets) {
      const slot = (tail & SPSC_LAYOUT.MASK) * SPSC_LAYOUT.WORDS_PER_PACKET;
      const voiceId = this.uintData[slot + 0];
      const paramId = this.uintData[slot + 1];
      const flags = this.uintData[slot + 2];
      const value = this.floatData[slot + 3];

      handler(voiceId, paramId, flags, value);

      tail = (tail + 1) >>> 0;
      processed++;
    }

    if (processed > 0) {
      Atomics.store(this.tailView, 0, tail);
    }
    return processed;
  }
}
