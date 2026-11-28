/**
 * Visualizer Multi-Engine Renderer (VIS-01 to VIS-14 Dispatcher)
 * UUID v7: 01a2214c-0580-747f-9db3-1329b5d21e0e
 * Timestamp: 2026-11-28T08:36:00.000Z
 * Domain: DOM-02, DOM-03, DOM-04, DOM-07
 */

export class VisualizerEngine {
  constructor(canvas, themePalette, isScalesViewport = false) {
    this.canvas = canvas;
    this.palette = themePalette;
    this.isScalesMode = isScalesViewport;
    this.currentMode = isScalesViewport ? "vis02" : "vis01";
    this.activePlane = "all";
    this.activeTier = 10000;

    this.ctx2d = null;
    this.isRunning = false;

    // Latency Compensation Ring: D = 24 samples
    this.delayLineX = new Float32Array(24);
    this.delayPtr = 0;
    this.seqIn = new Float32Array(256);
    this.seqOut = new Float32Array(256);
    this.seqDelta = new Float32Array(256);
    this.seqPtr = 0;

    // 24 Bark Filter States
    this.barkFreqs = new Float32Array([
      50, 150, 250, 350, 450, 570, 700, 840, 1000, 1170, 1370, 1600,
      1850, 2150, 2500, 2900, 3400, 4000, 4800, 5800, 7000, 8500, 10500, 13500
    ]);
    this.bpStateS1 = new Float32Array(24);
    this.bpStateS2 = new Float32Array(24);
    this.bpCoeffG = new Float32Array(24);
    this.bpPowers = new Float32Array(24);
    for (let i = 0; i < 24; i++) {
      this.bpCoeffG[i] = Math.tan((Math.PI * this.barkFreqs[i]) / 48000.0);
    }

    this._setupContext();
  }

  _setupContext() {
    this.ctx2d = this.canvas.getContext("2d", { alpha: false, desynchronized: true });
  }

  setMode(mode) {
    this.currentMode = mode;
  }

  setActivePlane(plane) {
    this.activePlane = plane;
  }

  setActiveTier(tier) {
    this.activeTier = tier;
  }

  updatePalette(newPalette) {
    this.palette = newPalette;
  }

  render(rawIn, procOut) {
    if (!this.isRunning || !this.ctx2d) return;

    // Process Sequential Latency Compensation D=24
    const N = rawIn.length;
    for (let n = 0; n < N; n++) {
      const x = rawIn[n];
      const y = procOut[n];

      const delX = this.delayLineX[this.delayPtr];
      this.delayLineX[this.delayPtr] = x;
      this.delayPtr = (this.delayPtr + 1) % 24;

      this.seqIn[this.seqPtr] = x;
      this.seqOut[this.seqPtr] = y;
      this.seqDelta[this.seqPtr] = y - delX;
      this.seqPtr = (this.seqPtr + 1) & 255;
    }

    const width = this.canvas.width;
    const height = this.canvas.height;
    const ctx = this.ctx2d;
    const midY = height * 0.5;
    const scaleY = height * 0.42;

    ctx.fillStyle = this.palette.background;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = this.palette.gridLines;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY); ctx.lineTo(width, midY);
    ctx.stroke();

    switch (this.currentMode) {
      case "vis01": this._renderVis01(ctx, width, height, midY, scaleY, procOut); break;
      case "vis02": this._renderVis02(ctx, width, height, procOut); break;
      default: this._renderVis01(ctx, width, height, midY, scaleY, procOut); break;
    }
  }

  _renderVis01(ctx, width, height, midY, scaleY, procOut) {
    const stepX = width / 128;
    if (!this.isScalesMode) {
      let trig = 16;
      for (let i = 16; i < 96; i++) {
        if (this.seqIn[i] >= 0 && this.seqIn[i - 1] < 0) { trig = i; break; }
      }

      const pIn = new Path2D(), pOut = new Path2D(), pDel = new Path2D();
      for (let n = 0; n < 128; n++) {
        const idx = (trig + n) & 255;
        const x = n * stepX;
        const yIn = midY - this.seqIn[idx] * scaleY;
        const yOut = midY - this.seqOut[idx] * scaleY;
        const yDel = midY - this.seqDelta[idx] * scaleY;
        if (n === 0) { pIn.moveTo(x, yIn); pOut.moveTo(x, yOut); pDel.moveTo(x, yDel); }
        else { pIn.lineTo(x, yIn); pOut.lineTo(x, yOut); pDel.lineTo(x, yDel); }
      }

      ctx.lineWidth = 1.5;
      if (this.activePlane === "all" || this.activePlane === "input") { ctx.strokeStyle = this.palette.inputTrace; ctx.stroke(pIn); }
      if (this.activePlane === "all" || this.activePlane === "output") { ctx.strokeStyle = this.palette.outputTrace; ctx.stroke(pOut); }
      if (this.activePlane === "all" || this.activePlane === "delta") { ctx.strokeStyle = this.palette.deltaTrace; ctx.stroke(pDel); }
    } else {
      const pCorr = new Path2D();
      for (let n = 0; n < 128; n++) {
        const mean = procOut[n];
        const sigma = Math.abs(mean) * 0.35 + 0.05;
        const upper = Math.min(1.0, mean + 2.0 * sigma);
        const x = n * stepX, y = midY - upper * scaleY;
        if (n === 0) pCorr.moveTo(x, y); else pCorr.lineTo(x, y);
      }
      for (let n = 127; n >= 0; n--) {
        const mean = procOut[n];
        const sigma = Math.abs(mean) * 0.35 + 0.05;
        const lower = Math.max(-1.0, mean - 2.0 * sigma);
        pCorr.lineTo(n * stepX, midY - lower * scaleY);
      }
      pCorr.closePath();
      ctx.fillStyle = this.palette.corridorFill; ctx.fill(pCorr);
      ctx.strokeStyle = this.palette.corridorMean; ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let n = 0; n < 128; n++) {
        const x = n * stepX, y = midY - procOut[n] * scaleY;
        if (n === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  _renderVis02(ctx, width, height, procOut) {
    const N = procOut.length;
    for (let b = 0; b < 24; b++) {
      const g = this.bpCoeffG[b];
      let s1 = this.bpStateS1[b], s2 = this.bpStateS2[b], energy = 0.0;
      for (let n = 0; n < N; n++) {
        const hp = procOut[n] - 0.2 * s1 - s2;
        const bp = g * hp + s1; s1 = g * hp + bp;
        const lp = g * bp + s2; s2 = g * bp + lp;
        energy += bp * bp;
      }
      this.bpStateS1[b] = s1; this.bpStateS2[b] = s2;
      this.bpPowers[b] = Math.sqrt(energy / N);
    }

    const barW = width / 24;
    ctx.fillStyle = this.palette.outputTrace;
    for (let b = 0; b < 24; b++) {
      const h = Math.min(height * 0.85, Math.max(3, this.bpPowers[b] * height * 4.0));
      ctx.fillRect(b * barW + 2, height - h, barW - 4, h);
    }
  }

  start() { this.isRunning = true; }
  stop() {
    this.isRunning = false;
    if (this.ctx2d) {
      this.ctx2d.fillStyle = this.palette.background;
      this.ctx2d.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }
  teardown() { this.stop(); }
}
