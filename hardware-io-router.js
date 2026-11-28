/**
 * Hardware I/O Detection & Dynamic Output Routing Engine
 * UUID v7: 01a220ee-a340-7d64-b847-efbafac7b050
 * Timestamp: 2026-11-28T06:54:00.000Z
 * Domain: DOM-05 (Hardware I/O, Peripherals & Codecs)
 */

export class HardwareIORouter {
  constructor(primaryContext, inputSelectEl, outputSelectEl, onTopologyChanged) {
    this.ctx = primaryContext;
    this.inSelect = inputSelectEl;
    this.outSelect = outputSelectEl;
    this.onTopologyChanged = onTopologyChanged;

    this.activeInputId = localStorage.getItem("dsp_pref_input_id") || "default";
    this.activeOutputId = localStorage.getItem("dsp_pref_output_id") || "default";

    this.isEnumerating = false;
    this.debounceTimer = null;
    this.supportsSinkId = typeof AudioContext.prototype.setSinkId === "function";

    this._bindDeviceChange();
  }

  _bindDeviceChange() {
    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener("devicechange", () => {
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(async () => {
          await this.enumerateHardware(true);
          if (typeof this.onTopologyChanged === "function") {
            this.onTopologyChanged();
          }
        }, 250);
      });
    }
  }

  async preflightPermissions() {
    try {
      if (navigator.permissions?.query) {
        const status = await navigator.permissions.query({ name: "microphone" });
        return status.state === "granted";
      }
    } catch {}
    return false;
  }

  async unlockDeviceLabels() {
    const hasPermission = await this.preflightPermissions();
    if (hasPermission) return true;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false,
      });
      stream.getTracks().forEach((t) => t.stop());
      return true;
    } catch {
      return false;
    }
  }

  async enumerateHardware(forceUnlock = false) {
    if (this.isEnumerating || !navigator.mediaDevices?.enumerateDevices) return;
    this.isEnumerating = true;

    try {
      if (forceUnlock) await this.unlockDeviceLabels();
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = [];
      const outputs = [];

      for (let i = 0; i < devices.length; i++) {
        const d = devices[i];
        if (d.kind === "audioinput") {
          inputs.push({
            id: d.deviceId,
            label: d.label || `Microphone ${inputs.length + 1} (${d.deviceId.slice(0, 6)}...)`,
            groupId: d.groupId,
          });
        } else if (d.kind === "audiooutput") {
          outputs.push({
            id: d.deviceId,
            label: d.label || `Speaker/Headphone ${outputs.length + 1} (${d.deviceId.slice(0, 6)}...)`,
            groupId: d.groupId,
          });
        }
      }

      this._populateSelect(this.inSelect, inputs, this.activeInputId, "System Default Input Device");
      this._populateSelect(
        this.outSelect,
        outputs,
        this.activeOutputId,
        this.supportsSinkId ? "System Default Output Device" : "Default Output (OS Locked)"
      );

      if (!this.supportsSinkId && this.outSelect) {
        this.outSelect.title = "Direct output routing (setSinkId) is unsupported on mobile WebKit/Safari. Routing via OS default.";
      }
    } finally {
      this.isEnumerating = false;
    }
  }

  _populateSelect(selectEl, deviceList, activeId, defaultLabel) {
    if (!selectEl) return;
    selectEl.innerHTML = "";

    if (deviceList.length === 0) {
      const opt = document.createElement("option");
      opt.value = "default";
      opt.text = defaultLabel;
      selectEl.appendChild(opt);
      return;
    }

    let foundActive = false;
    for (let i = 0; i < deviceList.length; i++) {
      const dev = deviceList[i];
      const opt = document.createElement("option");
      opt.value = dev.id;
      opt.text = dev.label;
      if (dev.id === activeId) {
        opt.selected = true;
        foundActive = true;
      }
      selectEl.appendChild(opt);
    }

    if (!foundActive && selectEl.options.length > 0) {
      selectEl.options[0].selected = true;
    }
  }

  async setOutputDevice(deviceId) {
    this.activeOutputId = deviceId;
    localStorage.setItem("dsp_pref_output_id", deviceId);

    if (!this.supportsSinkId) return false;

    try {
      await this.ctx.setSinkId(deviceId);
      return true;
    } catch {
      return false;
    }
  }

  async acquireInputStream(deviceId) {
    this.activeInputId = deviceId;
    localStorage.setItem("dsp_pref_input_id", deviceId);

    const constraints = {
      audio: {
        deviceId: deviceId !== "default" ? { exact: deviceId } : undefined,
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        sampleRate: 48000,
      },
      video: false,
    };

    return await navigator.mediaDevices.getUserMedia(constraints);
  }
}
