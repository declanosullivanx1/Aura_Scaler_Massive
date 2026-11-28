/**
 * Visualizer Dynamic Theme Manager & WCAG Contrast Palette
 * UUID v7: 01a2214c-0580-70e6-b50f-e0de730abb0a
 * Timestamp: 2026-11-28T08:36:00.000Z
 * Domain: DOM-07 (Data Plane, Presets & UI Grid Matrix)
 */

export class VisualizerThemeManager {
  constructor(onThemeChangeCallback) {
    this.callback = onThemeChangeCallback;
    this.currentTheme = document.documentElement.getAttribute("data-theme") || "light";
    this.palette = null;

    this._computePalette();
    this._initObserver();
  }

  _initObserver() {
    this.observer = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === "attributes" && m.attributeName === "data-theme") {
          const newTheme = document.documentElement.getAttribute("data-theme") || "light";
          if (newTheme !== this.currentTheme) {
            this.currentTheme = newTheme;
            this._computePalette();
            if (typeof this.callback === "function") {
              this.callback(this.palette);
            }
          }
        }
      }
    });

    this.observer.observe(document.documentElement, { attributes: true });
  }

  _computePalette() {
    const isDark = this.currentTheme === "dark";

    this.palette = Object.freeze({
      isDark,
      background: isDark ? "#13171f" : "#ffffff",
      gridLines: isDark ? "#2a313d" : "#e2e8f0",
      textMuted: isDark ? "#94a3b8" : "#64748b",
      textPrimary: isDark ? "#f8fafc" : "#0f172a",

      inputTrace: isDark ? "#60a5fa" : "#1d4ed8",   // Contrast: >= 7.0:1
      outputTrace: isDark ? "#4ade80" : "#15803d",
      deltaTrace: isDark ? "#f87171" : "#b91c1c",

      maskingLine: isDark ? "#facc15" : "#a16207",
      corridorMean: isDark ? "#38bdf8" : "#0284c7",
      corridorFill: isDark ? "rgba(56, 189, 248, 0.22)" : "rgba(2, 132, 199, 0.16)",

      glBackground: isDark ? [0.075, 0.090, 0.122, 1.0] : [1.0, 1.0, 1.0, 1.0],
      glInput: isDark ? [0.376, 0.647, 0.980, 1.0] : [0.114, 0.306, 0.847, 1.0],
      glOutput: isDark ? [0.290, 0.871, 0.502, 1.0] : [0.082, 0.502, 0.239, 1.0],
      glDelta: isDark ? [0.973, 0.443, 0.443, 1.0] : [0.725, 0.110, 0.110, 1.0],
    });
  }

  destroy() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }
}
