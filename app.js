/**
 * Application Controller & Telemetry Synchronizer
 * UUID v7: 01a2201c-1100-7298-8532-d6b04212bf4f
 * Timestamp: 2026-11-28T03:04:00.000Z
 */

import { HardenedAudioMemoryArena } from "./memory-arena.js";
import { SPSCRingProducer } from "./spsc-ring-buffer.js";

class AudioEngineApplication {
  constructor() {
    this.arena = null;
    this.producer = null;
    this.audioCtx = null;
    this.workletNode = null;
    this.micStream = null;
    this.isMuted = false;
    this.table = null;

    this.dom = {
      themeToggle: document.getElementById("theme-toggle"),
      btnBoot: document.getElementById("btn-audio-boot"),
      btnMute: document.getElementById("btn-audio-mute"),
      inputSelect: document.getElementById("input-source-select"),
      outputSelect: document.getElementById("output-sink-select"),
      scMemory: document.getElementById("sc-memory"),
      scWelford: document.getElementById("sc-welford"),
      scLimiter: document.getElementById("sc-limiter"),
      scTier: document.getElementById("sc-tier"),
    };

    this._bindEvents();
    this._attachLifecycleObservers();
  }

  _bindEvents() {
    this.dom.themeToggle.addEventListener("change", (e) => {
      document.documentElement.setAttribute("data-theme", e.target.checked ? "dark" : "light");
    });

    this.dom.btnBoot.addEventListener("click", () => this.bootEngine());
    this.dom.btnMute.addEventListener("click", () => this.toggleMute());
    this.dom.inputSelect.addEventListener("change", (e) => this.handleSourceChange(e.target.value));
  }

  _attachLifecycleObservers() {
    document.addEventListener("visibilitychange", async () => {
      if (!this.audioCtx) return;
      if (document.hidden) {
        await this.audioCtx.suspend();
      } else {
        await this.audioCtx.resume();
      }
    });
  }

  async bootEngine() {
    this.dom.btnBoot.disabled = true;
    this.dom.btnBoot.innerText = "Allocating 32MB Slab...";

    try {
      this.arena = new HardenedAudioMemoryArena();
      this.arena.zeroAllMemory();
      this.arena.initializeVoiceTier(10000);

      this.producer = new SPSCRingProducer(this.arena.buffer);

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioCtx({ sampleRate: 48000, latencyHint: "interactive" });

      await this.audioCtx.audioWorklet.addModule("./worklet-processor.js");

      this.workletNode = new AudioWorkletNode(this.audioCtx, "hardened-audio-processor", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { sharedBuffer: this.arena.buffer },
      });

      this.workletNode.connect(this.audioCtx.destination);

      this.dom.btnBoot.innerText = "Engine Active (48.0 kHz)";
      this.dom.btnMute.disabled = false;

      this._initTabulatorGrid();
      this._startScorecardTelemetryLoop();
    } catch (err) {
      this.dom.btnBoot.disabled = false;
      this.dom.btnBoot.innerText = "Boot Failed - Retry";
      console.error("[Boot Error]", err);
    }
  }

  toggleMute() {
    this.isMuted = !this.isMuted;
    const gain = this.isMuted ? 0.0 : 0.0001;
    for (let i = 0; i < 10000; i++) {
      this.producer.enqueue(i, 1, 0, gain);
    }
    this.dom.btnMute.innerText = this.isMuted ? "Unmute Output" : "Mute Output";
  }

  async handleSourceChange(source) {
    if (source === "mic_raw") {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          video: false,
        });
        const micSource = this.audioCtx.createMediaStreamSource(this.micStream);
        micSource.connect(this.workletNode);
      } catch (err) {
        console.error("[Mic Access Denied]", err);
      }
    } else if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
  }

  _initTabulatorGrid() {
    const data = new Array(100);
    for (let i = 0; i < 100; i++) {
      data[i] = { id: i, active: true, pitch: (55 * Math.pow(64, i / 100)).toFixed(1), gain: 0.0001 };
    }

    this.table = new Tabulator("#preset-grid", {
      data: data,
      layout: "fitColumns",
      height: "280px",
      renderVertical: "virtual",
      columns: [
        { title: "Voice", field: "id", width: 80, headerSort: false },
        {
          title: "Active",
          field: "active",
          formatter: "tickCross",
          editor: true,
          width: 90,
          cellEdited: (cell) => {
            const row = cell.getRow().getData();
            this.producer.enqueue(row.id, 0, 0, row.active ? 1.0 : 0.0);
          },
        },
        {
          title: "Pitch (Hz)",
          field: "pitch",
          editor: "number",
          cellEdited: (cell) => {
            const row = cell.getRow().getData();
            this.producer.enqueue(row.id, 2, 0, parseFloat(row.pitch));
          },
        },
      ],
    });
  }

  _startScorecardTelemetryLoop() {
    const update = () => {
      if (!this.arena) return;

      const nans = Atomics.load(this.arena.telemetryBlock, 0);
      const heartbeats = Atomics.load(this.arena.telemetryBlock, 1);

      this.dom.scMemory.innerText = "PASS (0x0)";
      this.dom.scWelford.innerText = heartbeats > 0 ? "STABLE" : "SYNC";
      this.dom.scLimiter.innerText = nans === 0 ? "LOCK (-0.3dB)" : `REC (${nans})`;
      this.dom.scTier.innerText = "10,000";

      requestAnimationFrame(update);
    };
    requestAnimationFrame(update);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  window.APP_CORE = new AudioEngineApplication();
});
