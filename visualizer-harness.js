/**
 * Hardened Dual-Viewport Harness Controller
 * UUID v7: 01a220c5-7060-723a-a97f-fcac7d55d12d
 * Timestamp: 2026-11-28T06:09:00.000Z
 * Domain: DOM-07 (Data Plane, Presets & UI Grid Matrix)
 */

import { VisualizerThemeManager } from "./visualizer-theme-manager.js";
import { HardenedVis01Oscilloscope } from "./vis01-oscilloscope-variance.js";
import { HardenedVis02BarkSpectrum } from "./vis02-bark-spectrum-hardened.js";
import { SLAB_OFFSETS } from "./memory-arena.js";

export class DualViewportHarness {
  constructor(sharedArrayBuffer, audioContext) {
    this.sab = sharedArrayBuffer;
    this.ctx = audioContext;

    this.dom = {
      triSection: document.getElementById("tri-axis-viewport"),
      scalesSection: document.getElementById("scales-viewport"),
      toggleTri: document.getElementById("toggle-tri-axis"),
      toggleScales: document.getElementById("toggle-scales"),
      selectTriMode: document.getElementById("select-tri-axis-mode"),
      selectScalesMode: document.getElementById("select-scales-mode"),
      canvasTri: document.getElementById("tri-axis-canvas"),
      canvasScales: document.getElementById("scales-canvas"),
      btnPlaneInput: document.getElementById("btn-plane-input"),
      btnPlaneOutput: document.getElementById("btn-plane-output"),
      btnPlaneDelta: document.getElementById("btn-plane-delta"),
      btnPlaneAll: document.getElementById("btn-plane-all"),
    };

    this.tapHead = new Uint32Array(this.sab, SLAB_OFFSETS.VIS_TAP_RING, 1);
    this.tapDataIn = new Float32Array(this.sab, SLAB_OFFSETS.VIS_TAP_DATA_IN, 128);
    this.tapDataOut = new Float32Array(this.sab, SLAB_OFFSETS.VIS_TAP_DATA_OUT, 128);
    this.telemetryBlock = new Uint32Array(this.sab, SLAB_OFFSETS.TELEMETRY_BLOCK, 256);

    this.themeManager = new VisualizerThemeManager((p) => this._onThemeChanged(p));

    this.visTri = null;
    this.visScales = null;
    this.isTriActive = false;
    this.isScalesActive = false;
    this.currentTier = 10000;

    this.rafId = null;
    this._bindControls();
    this._initVisualizers();
  }

  _initVisualizers() {
    this._resizeCanvases();
    window.addEventListener("resize", () => this._resizeCanvases());

    this.visTri = new HardenedVis01Oscilloscope(this.dom.canvasTri, this.themeManager.palette, false);
    this.visScales = new HardenedVis02BarkSpectrum(this.dom.canvasScales, this.themeManager.palette, true);
  }

  _resizeCanvases() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    [this.dom.canvasTri, this.dom.canvasScales].forEach((canvas) => {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
    });
  }

  _onThemeChanged(p) {
    if (this.visTri?.updatePalette) this.visTri.updatePalette(p);
    if (this.visScales?.updatePalette) this.visScales.updatePalette(p);
  }

  _bindControls() {
    this.dom.toggleTri.addEventListener("change", (e) => {
      this.isTriActive = e.target.checked;
      this.dom.triSection.style.display = this.isTriActive ? "block" : "none";
      this._updateTapSignal();
      if (this.isTriActive) {
        this.visTri.start();
        this._ensureRenderLoop();
      } else {
        this.visTri.stop();
      }
    });

    this.dom.toggleScales.addEventListener("change", (e) => {
      this.isScalesActive = e.target.checked;
      this.dom.scalesSection.style.display = this.isScalesActive ? "block" : "none";
      this._updateTapSignal();
      if (this.isScalesActive) {
        this.visScales.start();
        this._ensureRenderLoop();
      } else {
        this.visScales.stop();
      }
    });

    const setPlane = (plane) => {
      if (this.visTri?.setActivePlane) this.visTri.setActivePlane(plane);
    };
    this.dom.btnPlaneInput?.addEventListener("click", () => setPlane("input"));
    this.dom.btnPlaneOutput?.addEventListener("click", () => setPlane("output"));
    this.dom.btnPlaneDelta?.addEventListener("click", () => setPlane("delta"));
    this.dom.btnPlaneAll?.addEventListener("click", () => setPlane("all"));

    this.dom.selectTriMode.addEventListener("change", (e) => this._switchMode("tri", e.target.value));
    this.dom.selectScalesMode.addEventListener("change", (e) => this._switchMode("scales", e.target.value));
  }

  _switchMode(target, mode) {
    const isTri = target === "tri";
    const canvas = isTri ? this.dom.canvasTri : this.dom.canvasScales;
    let currentVis = isTri ? this.visTri : this.visScales;

    if (currentVis) currentVis.teardown();

    let newVis = null;
    if (mode === "vis01") {
      newVis = new HardenedVis01Oscilloscope(canvas, this.themeManager.palette, !isTri);
    } else {
      newVis = new HardenedVis02BarkSpectrum(canvas, this.themeManager.palette, !isTri);
    }

    if (isTri) {
      this.visTri = newVis;
      if (this.isTriActive) this.visTri.start();
    } else {
      this.visScales = newVis;
      if (this.isScalesActive) this.visScales.start();
    }
  }

  _updateTapSignal() {
    let mask = 0;
    if (this.isTriActive) mask |= 0x01;
    if (this.isScalesActive) mask |= 0x02;
    Atomics.store(this.telemetryBlock, 0x0A, mask);
  }

  setStreamTier(t) {
    this.currentTier = t;
    if (this.visTri?.setActiveTier) this.visTri.setActiveTier(t);
    if (this.visScales?.setActiveTier) this.visScales.setActiveTier(t);
  }

  _ensureRenderLoop() {
    if (this.rafId) return;

    const render = () => {
      if (!this.isTriActive && !this.isScalesActive) {
        this.rafId = null;
        return;
      }

      const rawIn = this.tapDataIn;
      const procOut = this.tapDataOut;

      if (this.isTriActive && this.visTri) this.visTri.renderFrame(rawIn, procOut);
      if (this.isScalesActive && this.visScales) this.visScales.renderFrame(rawIn, procOut);

      this.rafId = requestAnimationFrame(render);
    };

    this.rafId = requestAnimationFrame(render);
  }
}
