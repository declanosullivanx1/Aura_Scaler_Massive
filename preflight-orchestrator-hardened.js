/**
 * Hardened PreFlight Orchestrator & Safe-Mode Gatekeeper
 * UUID v7: 01a2214c-0580-7f61-a544-ab30ecce4079
 * Timestamp: 2026-11-28T08:36:00.000Z
 * Domain: DOM-07 (Architecture, Verification & Telemetry)
 */

export class HardenedPreFlightOrchestrator {
  constructor(config = {}) {
    this.workerScript = config.workerUrl || "./diagnostic-worker-master.js";
    this.watchdogCeilingMs = config.timeoutMs || 3000;
    this.onSuccess = config.onSuccess || (() => {});
    this.onDegraded = config.onDegraded || (() => {});

    this.worker = null;
    this.watchdogTimer = null;
    this.isFinished = false;

    this.dom = {
      modal: document.getElementById("preflight-modal"),
      progress: document.getElementById("preflight-progress"),
      status: document.getElementById("preflight-status"),
      btnRun: document.getElementById("btn-run-preflight"),
      btnOverride: document.getElementById("btn-override-preflight"),
      log: document.getElementById("preflight-error-log"),
    };
  }

  mountGatekeeper() {
    if (!this.dom.modal || !this.dom.btnRun) return;

    this.dom.modal.setAttribute("open", "true");
    this.dom.btnRun.addEventListener("click", () => this.executeVerification(), { once: true });

    if (this.dom.btnOverride) {
      this.dom.btnOverride.addEventListener("click", () => this.engageSafeModeOverride());
    }
  }

  async executeVerification() {
    this.dom.btnRun.disabled = true;
    this.dom.btnRun.innerText = "Running 50-Drill Diagnostic...";
    this.dom.status.innerText = "Initializing diagnostic worker swarm...";

    const t0 = performance.now();

    try {
      await this._verifySecurityContext();
      await this._spawnWorkerPipeline();
    } catch (err) {
      this._handleFailure(err, performance.now() - t0);
    }
  }

  async _verifySecurityContext() {
    if (window.crossOriginIsolated !== true) {
      throw new Error("PreFlight Security Violation: window.crossOriginIsolated is FALSE. COOP/COEP headers missing.");
    }
    this._log("PASS: Cross-Origin Isolation active.");
  }

  _spawnWorkerPipeline() {
    return new Promise((resolve, reject) => {
      this.worker = new Worker(this.workerScript, { type: "module" });

      this.watchdogTimer = setTimeout(() => {
        if (this.worker) this.worker.terminate();
        reject(new Error(`Diagnostic watchdog breached (${this.watchdogCeilingMs}ms). Background thread terminated.`));
      }, this.watchdogCeilingMs);

      this.worker.onmessage = (e) => {
        const { type, payload } = e.data;

        if (type === "DRILL_PROGRESS") {
          const pct = Math.floor((payload.completed / payload.total) * 100);
          if (this.dom.progress) this.dom.progress.value = pct;
          if (this.dom.status) this.dom.status.innerText = `[${payload.completed}/50] Drill #${payload.drillId} passed (${payload.latencyUs}µs)`;
        } else if (type === "DRILL_COMPLETE") {
          clearTimeout(this.watchdogTimer);
          if (this.worker) {
            this.worker.terminate();
            this.worker = null;
          }
          this._handleSuccess(payload);
          resolve(payload);
        } else if (type === "DRILL_ERROR") {
          clearTimeout(this.watchdogTimer);
          if (this.worker) {
            this.worker.terminate();
            this.worker = null;
          }
          reject(new Error(`Drill #${payload.failedDrillId} failed: ${payload.message}`));
        }
      };

      this.worker.onerror = (err) => {
        clearTimeout(this.watchdogTimer);
        if (this.worker) {
          this.worker.terminate();
          this.worker = null;
        }
        reject(new Error(`Worker exception: ${err.message}`));
      };

      this.worker.postMessage({ command: "START_DRILLS" });
    });
  }

  _handleSuccess(payload) {
    this.isFinished = true;
    this.dom.status.innerText = `All 50 drills passed in ${Math.floor(performance.now())}ms. Max latency: ${payload.maxLatencyUs}µs.`;
    this.dom.progress.value = 100;

    setTimeout(() => {
      this.dom.modal.removeAttribute("open");
      this.onSuccess(payload);
    }, 350);
  }

  async _handleFailure(error, elapsedMs) {
    console.error("[PreFlight Error]", error);
    this._log(`CRITICAL: ${error.message}`);
    this.dom.status.innerText = "Verification halted. Manual Safe-Mode override available.";

    if (this.dom.btnOverride) {
      this.dom.btnOverride.style.display = "inline-block";
    }

    await this._recordCrashDump({
      incidentId: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      subsystem: "PREFLIGHT",
      severity: "CRITICAL",
      latencyMs: elapsedMs,
      message: error.message,
      stack: error.stack || ""
    });

    this.onDegraded(error);
  }

  engageSafeModeOverride() {
    console.warn("[PreFlight] Operator activated Safe-Mode override. Limiting voice tiers.");
    this.dom.modal.removeAttribute("open");
    window.__AURA_SAFE_MODE = true;
    this.onSuccess({ safeMode: true });
  }

  _log(msg) {
    if (!this.dom.log) return;
    const item = document.createElement("div");
    item.style.fontSize = "0.75rem";
    item.style.fontFamily = "monospace";
    item.innerText = `[${new Date().toISOString().substring(11, 19)}] ${msg}`;
    this.dom.log.appendChild(item);
    this.dom.log.scrollTop = this.dom.log.scrollHeight;
  }

  async _recordCrashDump(data) {
    try {
      const db = await new Promise((res, rej) => {
        const req = indexedDB.open("AuraScaler_DiagnosticTelemetry", 1);
        req.onupgradeneeded = (e) => e.target.result.createObjectStore("crash_dump_ring", { keyPath: "incidentId" });
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });

      const tx = db.transaction("crash_dump_ring", "readwrite");
      const store = tx.objectStore("crash_dump_ring");
      store.add(data);

      const countReq = store.count();
      countReq.onsuccess = () => {
        if (countReq.result > 100) {
          const cursorReq = store.openCursor();
          cursorReq.onsuccess = (e) => {
            const cursor = e.target.result;
            if (cursor) store.delete(cursor.primaryKey);
          };
        }
      };
    } catch (err) {
      console.error("[Telemetry] Failed to write crash dump:", err);
    }
  }
}
