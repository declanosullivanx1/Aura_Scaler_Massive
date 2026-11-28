/**
 * Hardened VIS-02: 24-Band Bark Spectrum & Stream Manifold Bars
 * UUID v7: 01a220c5-7060-7ba0-a709-2628fbfe1099
 * Timestamp: 2026-11-28T06:09:00.000Z
 * Domain: DOM-02 (Spectral & Non-Linear DSP Algorithms)
 * Invariant: True Frequency Extraction via 24 Parallel 2nd-Order Resonators
 */

export class HardenedVis02BarkSpectrum {
  constructor(canvas, themePalette, isScalesViewport = false) {
    this.canvas = canvas;
    this.palette = themePalette;
    this.isScalesMode = isScalesViewport;
    this.activeTier = 10000;

    this.gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
    if (!this.gl) throw new Error("[VIS-02] WebGL2 unsupported.");

    this.barkFreqs = new Float32Array([
      50, 150, 250, 350, 450, 570, 700, 840, 1000, 1170, 1370, 1600,
      1850, 2150, 2500, 2900, 3400, 4000, 4800, 5800, 7000, 8500, 10500, 13500
    ]);

    this.bpStateS1 = new Float32Array(24);
    this.bpStateS2 = new Float32Array(24);
    this.bpCoeffG = new Float32Array(24);
    this.bpBandPowers = new Float32Array(24);

    this._initIIRCoeffs();
    this.isRunning = false;
    this._initGL();
  }

  _initIIRCoeffs() {
    for (let i = 0; i < 24; i++) {
      const fc = this.barkFreqs[i];
      this.bpCoeffG[i] = Math.tan((Math.PI * fc) / 48000.0);
    }
  }

  _initGL() {
    const gl = this.gl;
    const vsSource = `#version 300 es
      layout(location = 0) in vec2 aPosition;
      layout(location = 1) in float aBarHeight;

      uniform vec2 uResolution;
      uniform int uNumBars;
      out vec4 vColor;

      void main() {
        float barWidth = (uResolution.x / float(uNumBars)) * 0.8;
        float xOffset = float(gl_InstanceID) * (uResolution.x / float(uNumBars)) + (barWidth * 0.1);
        vec2 pos = aPosition;
        pos.x = (xOffset + pos.x * barWidth) / uResolution.x * 2.0 - 1.0;
        pos.y = (pos.y * aBarHeight) / uResolution.y * 2.0 - 1.0;
        gl_Position = vec4(pos, 0.0, 1.0);
        vColor = vec4(0.082, 0.502, 0.239, 1.0);
      }
    `;

    const fsSource = `#version 300 es
      precision lowp float;
      in vec4 vColor;
      out vec4 fragColor;
      void main() { fragColor = vColor; }
    `;

    this.program = this._compileShader(vsSource, fsSource);
    this.uResLoc = gl.getUniformLocation(this.program, "uResolution");
    this.uNumBarsLoc = gl.getUniformLocation(this.program, "uNumBars");

    this.quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      0,0, 1,0, 0,1,
      0,1, 1,0, 1,1
    ]), gl.STATIC_DRAW);

    this.heightBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.heightBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, 24 * 4, gl.DYNAMIC_DRAW);

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.heightBuffer);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 4, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
  }

  _compileShader(vsCode, fsCode) {
    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsCode); gl.compileShader(vs);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsCode); gl.compileShader(fs);
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.linkProgram(p);
    return p;
  }

  updatePalette(p) { this.palette = p; }
  setActiveTier(tier) { this.activeTier = tier; }

  _extractBarkEnergies(samples) {
    const N = samples.length;
    this.bpBandPowers.fill(0.0);

    for (let b = 0; b < 24; b++) {
      const g = this.bpCoeffG[b];
      const k = 0.2; // Q ~= 5
      let s1 = this.bpStateS1[b];
      let s2 = this.bpStateS2[b];
      let energy = 0.0;

      for (let n = 0; n < N; n++) {
        const x = samples[n];
        const hp = x - k * s1 - s2;
        const bp = g * hp + s1;
        s1 = g * hp + bp;
        const lp = g * bp + s2;
        s2 = g * bp + lp;

        if (s1 > -1e-25 && s1 < 1e-25) s1 = 0.0;
        if (s2 > -1e-25 && s2 < 1e-25) s2 = 0.0;

        energy += bp * bp;
      }

      this.bpStateS1[b] = s1;
      this.bpStateS2[b] = s2;
      this.bpBandPowers[b] = Math.sqrt(energy / N);
    }
  }

  renderFrame(rawIn, procOut) {
    if (!this.isRunning || !this.gl) return;
    const gl = this.gl;

    const width = this.canvas.width;
    const height = this.canvas.height;
    gl.viewport(0, 0, width, height);

    const bg = this.palette.glBackground;
    gl.clearColor(bg[0], bg[1], bg[2], bg[3]);
    gl.clear(gl.COLOR_BUFFER_BIT);

    this._extractBarkEnergies(procOut);

    const barHeights = new Float32Array(24);
    for (let i = 0; i < 24; i++) {
      barHeights[i] = Math.min(height, Math.max(2.0, this.bpBandPowers[i] * height * 4.0));
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.heightBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, barHeights);

    gl.useProgram(this.program);
    gl.uniform2f(this.uResLoc, width, height);
    gl.uniform1i(this.uNumBarsLoc, 24);

    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 24);
    gl.bindVertexArray(null);
  }

  start() { this.isRunning = true; }
  stop() { this.isRunning = false; }
  teardown() {
    this.stop();
    if (this.gl) {
      const gl = this.gl;
      gl.deleteBuffer(this.quadBuffer);
      gl.deleteBuffer(this.heightBuffer);
      gl.deleteVertexArray(this.vao);
      gl.deleteProgram(this.program);
    }
  }
}
