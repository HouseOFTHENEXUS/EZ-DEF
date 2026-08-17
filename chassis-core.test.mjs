import test from "node:test";
import assert from "node:assert/strict";
import { createChassisTracker } from "./chassis-core.js";

test("insufficient or unclear chassis evidence remains UNCLEAR", () => {
  const tracker = createChassisTracker({ minimumClearSamples: 3 });
  tracker.record({ resultingState: "UNCLEAR" });
  tracker.record({ resultingState: "READY" });
  assert.equal(tracker.snapshot().grade, "UNCLEAR");
});

test("absent hard-disqualifier evidence cannot award ADVANCED", () => {
  const tracker = createChassisTracker({ minimumClearSamples: 3 });
  for (let index = 0; index < 4; index += 1) {
    tracker.record({ resultingState: "READY", restack: true });
  }
  const snapshot = tracker.snapshot();
  assert.equal(snapshot.grade, "SOLID");
  assert.equal(snapshot.advancedEligibility.sufficientEvidence, false);
  assert.deepEqual(snapshot.advancedEligibility.missingSignals, [
    "feetCrossed", "deadHands", "torsoOverKnees", "stanceCollapsed",
  ]);
});

test("reliable clean coverage can grade ADVANCED", () => {
  const tracker = createChassisTracker({ minimumClearSamples: 3 });
  const hardDisqualifierCoverage = {
    feetCrossed: true,
    deadHands: true,
    torsoOverKnees: true,
    stanceCollapsed: true,
  };
  for (let index = 0; index < 4; index += 1) {
    tracker.record({ resultingState: "READY", restack: true, hardDisqualifierCoverage });
  }
  assert.equal(tracker.snapshot().grade, "ADVANCED");
});

test("one hard event removes Advanced eligibility without automatically claiming sloppy", () => {
  const tracker = createChassisTracker({ minimumClearSamples: 3 });
  const hardDisqualifierCoverage = {
    feetCrossed: true,
    deadHands: true,
    torsoOverKnees: true,
    stanceCollapsed: true,
  };
  tracker.record({ resultingState: "READY", hardDisqualifiers: { feetCrossed: true }, hardDisqualifierCoverage });
  tracker.record({ resultingState: "READY", hardDisqualifierCoverage });
  tracker.record({ resultingState: "READY", hardDisqualifierCoverage });
  assert.equal(tracker.snapshot().grade, "SOLID");
});

test("unclear coverage is not treated as clean Advanced evidence", () => {
  const tracker = createChassisTracker({ minimumClearSamples: 3 });
  for (let index = 0; index < 4; index += 1) {
    tracker.record({
      resultingState: "READY",
      hardDisqualifierCoverage: { feetCrossed: true, deadHands: true },
    });
  }
  const snapshot = tracker.snapshot();
  assert.equal(snapshot.grade, "SOLID");
  assert.deepEqual(snapshot.advancedEligibility.missingSignals, ["torsoOverKnees", "stanceCollapsed"]);
});

test("recurring clear compromise can grade SLOPPY", () => {
  const tracker = createChassisTracker({ minimumClearSamples: 3 });
  tracker.record({ resultingState: "COMPROMISED" });
  tracker.record({ resultingState: "COMPROMISED" });
  tracker.record({ resultingState: "READY" });
  assert.equal(tracker.snapshot().grade, "SLOPPY");
});
