/**
 * Master Diagnostic Web Worker Engine (50 Drills Aggregator)
 * UUID v7: 01a2214c-0580-7d76-8c26-0b5113ee31b3
 * Timestamp: 2026-11-28T08:36:00.000Z
 * Domain: DOM-01 (Low-Level Memory & Thread Isolation)
 */

import { runSubsystem1Drill } from "./diagnostic-drills-subsystem1.js";
import { runSubsystem2Drill } from "./diagnostic-drills-subsystem2.js";
import { runSubsystem3Drill } from "./diagnostic-drills-subsystem3.js";
import { runSubsystem4Drill } from "./diagnostic-drills-subsystem4.js";
import { runSubsystem5Drill } from "./diagnostic-drills-subsystem5.js";

self.onmessage = async (e) => {
  const { command } = e.data;
  if (command !== "START_DRILLS") return;

  const totalDrills = 50;
  let completedCount = 0;
  let maxLatencyUs = 0;

  try {
    for (let id = 1; id <= totalDrills; id++) {
      const t0 = performance.now();

      if (id <= 12) {
        await runSubsystem1Drill(id);
      } else if (id <= 24) {
        await runSubsystem2Drill(id);
      } else if (id <= 34) {
        await runSubsystem3Drill(id);
      } else if (id <= 42) {
        await runSubsystem4Drill(id);
      } else {
        await runSubsystem5Drill(id);
      }

      const elapsedUs = Math.floor((performance.now() - t0) * 1000);
      if (elapsedUs > maxLatencyUs) maxLatencyUs = elapsedUs;
      completedCount++;

      self.postMessage({
        type: "DRILL_PROGRESS",
        payload: {
          completed: completedCount,
          total: totalDrills,
          drillId: id,
          latencyUs: elapsedUs
        }
      });
    }

    self.postMessage({
      type: "DRILL_COMPLETE",
      payload: {
        totalPassed: completedCount,
        maxLatencyUs,
        timestamp: new Date().toISOString()
      }
    });

  } catch (err) {
    self.postMessage({
      type: "DRILL_ERROR",
      payload: {
        failedDrillId: completedCount + 1,
        message: err.message,
        stack: err.stack
      }
    });
  }
};
