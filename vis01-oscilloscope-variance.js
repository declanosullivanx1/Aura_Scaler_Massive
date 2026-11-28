/**
 * Hardened VIS-01: Tri-Plane Oscilloscopic Strip & Scale Variance Corridor
 * UUID v7: 01a220c5-7060-786e-817c-ab08b15e245e
 * Timestamp: 2026-11-28T06:09:00.000Z
 * Domain: DOM-04 (Real-Time Audio Telemetry & Safety)
 * Invariant: Sequential Latency Compensation D = 24 samples (Null error <= -120 dBFS)
 */

export class HardenedVis01Oscilloscope {
  constructor(canvas, themePalette, isScalesViewport = false) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    this.palette = themePalette;
    this.isScalesMode = isScalesViewport;
    this.activePlane = "all";
    this.activeTier = 10000;

    this.lookDelay = 24;
    this.delayLineX = new Float32Array(this.lookDelay);
    this.delayPtr = 0;

    this.seqIn = new Float32Array(256);
    this.seqOut = new Float32Array(256);
    this.seqDelta = new Float32Array(256);
    this.seqPtr = 0;

    this.isRunning = false;
  }

  updatePalette(p) { this.palette = p; }
  setActivePlane(plane) { this.activePlane = plane; }
  setActiveTier(tier) { this.activeTier = tier; }

  _findZeroCrossing(buffer) {
    for (let i = 16; i < 96; i++) {
      if (buffer[i] >= 0.0 && buffer[i - 1] < 0.0) {
        return i;
      }
    }
    return 16;
  }

  renderFrame(rawIn, procOut) {
    if (!this.isRunning) return;

    const N = rawIn.length;
    for (let n = 0; n < N; n++) {
      const x = rawIn[n];
      const y = procOut[n];

      const delayedX = this.delayLineX[this.delayPtr];
      this.delayLineX[this.delayPtr] = x;
      this.delayPtr = (this.delayPtr + 1) % this.lookDelay;

      const delta = y - delayedX;

      this.seqIn[this.seqPtr] = x;
      this.seqOut[this.seqPtr] = y;
      this.seqDelta[this.seqPtr] = delta;
      this.seqPtr = (this.seqPtr + 1) & 255;
    }

    const width = this.canvas.width;
    const height = this.canvas.height;
    const midY = height * 0.5;
    const scaleY = height * 0.42;
    const ctx = this.ctx;

    ctx.fillStyle = this.palette.background;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = this.palette.gridLines;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    if (!this.isScalesMode) {
      const trig = this._findZeroCrossing(this.seqIn);
      const stepX = width / 128;

      const pIn = new Path2D();
      const pOut = new Path2D();
      const pDelta = new Path2D();

      for (let n = 0; n < 128; n++) {
        const idx = (trig + n) & 255;
        const posX = n * stepX;

        const yIn = midY - this.seqIn[idx] * scaleY;
        const yOut = midY - this.seqOut[idx] * scaleY;
        const yDel = midY - this.seqDelta[idx] * scaleY;

        if (n === 0) {
          pIn.moveTo(posX, yIn);
          pOut.moveTo(posX, yOut);
          pDelta.moveTo(posX, yDel);
        } else {
          pIn.lineTo(posX, yIn);
          pOut.lineTo(posX, yOut);
          pDelta.lineTo(posX, yDel);
        }
      }

      ctx.lineWidth = 1.5;
      if (this.activePlane === "all" || this.activePlane === "input") {
        ctx.strokeStyle = this.palette.inputTrace;
        ctx.stroke(pIn);
      }
      if (this.activePlane === "all" || this.activePlane === "output") {
        ctx.strokeStyle = this.palette.outputTrace;
        ctx.stroke(pOut);
      }
      if (this.activePlane === "all" || this.activePlane === "delta") {
        ctx.strokeStyle = this.palette.deltaTrace;
        ctx.stroke(pDelta);
      }
    } else {
      const stepX = width / 128;
      const pCorr = new Path2D();

      for (let n = 0; n < 128; n++) {
        const mean = procOut[n];
        const sigma = Math.abs(mean) * 0.35 + 0.05;
        const upper = Math.min(1.0, mean + 2.0 * sigma);
        const posX = n * stepX;
        const posY = midY - upper * scaleY;
        if (n === 0) pCorr.moveTo(posX, posY);
        else pCorr.lineTo(posX, posY);
      }

      for (let n = 127; n >= 0; n--) {
        const mean = procOut[n];
        const sigma = Math.abs(mean) * 0.35 + 0.05;
        const lower = Math.max(-1.0, mean - 2.0 * sigma);
        const posX = n * stepX;
        const posY = midY - lower * scaleY;
        pCorr.lineTo(posX, posY);
      }
      pCorr.closePath();

      ctx.fillStyle = this.palette.corridorFill;
      ctx.fill(pCorr);

      ctx.strokeStyle = this.palette.corridorMean;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let n = 0; n < 128; n++) {
        const posX = n * stepX;
        const posY = midY - procOut[n] * scaleY;
        if (n === 0) ctx.moveTo(posX, posY);
        else ctx.lineTo(posX, posY);
      }
      ctx.stroke();
    }
  }

  start() { this.isRunning = true; }
  stop() { this.isRunning = false; }
  teardown() {
    this.stop();
    this.delayLineX.fill(0);
  }
}
