import test from "node:test";
import assert from "node:assert/strict";
import { createChassisTracker } from "./chassis-core.js";

test("insufficient or unclear chassis evidence remains UNCLEAR", () => {
  const tracker = createChassisTracker({ minimumClearSamples: 3 });
  tracker.record({ resultingState: "UNCLEAR" });
  tracker.record({ resultingState: "READY" });
  assert.equal(tracker.snapshot().grade, "UNCLEAR");
});

test("clean clear evidence can grade ADVANCED", () => {
  const tracker = createChassisTracker({ minimumClearSamples: 3 });
  for (let index = 0; index < 4; index += 1) {
    tracker.record({ resultingState: "READY", restack: true });
  }
  assert.equal(tracker.snapshot().grade, "ADVANCED");
});

test("one hard event removes Advanced eligibility without automatically claiming sloppy", () => {
  const tracker = createChassisTracker({ minimumClearSamples: 3 });
  tracker.record({ resultingState: "READY", hardDisqualifiers: { feetCrossed: true } });
  tracker.record({ resultingState: "READY" });
  tracker.record({ resultingState: "READY" });
  assert.equal(tracker.snapshot().grade, "SOLID");
});

test("recurring clear compromise can grade SLOPPY", () => {
  const tracker = createChassisTracker({ minimumClearSamples: 3 });
  tracker.record({ resultingState: "COMPROMISED" });
  tracker.record({ resultingState: "COMPROMISED" });
  tracker.record({ resultingState: "READY" });
  assert.equal(tracker.snapshot().grade, "SLOPPY");
});
