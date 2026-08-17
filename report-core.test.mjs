import test from "node:test";
import assert from "node:assert/strict";
import { combineChassisGrades, createChallengeReport, createRoundReport } from "./report-core.js";

const events = [
  { eventType: "classification", round: 1, outcome: "correct", responseClass: "parry" },
  { eventType: "score", round: 1, scoreDelta: 1 },
  { eventType: "classification", round: 1, outcome: "wrong", responseClass: "pull" },
  { eventType: "damage", round: 1, strikeCode: "3H", family: "leadHook" },
  { eventType: "classification", round: 1, outcome: "unclear", responseClass: "unclear" },
  { eventType: "anticipation", round: 1 },
  { eventType: "trackingPause", round: 1 },
  { eventType: "roundEnd", round: 1, roundScore: 0 },
  { eventType: "sessionEnd", result: "pass" },
];

test("round report exposes only compact approved fields", () => {
  assert.deepEqual(createRoundReport({
    round: 1,
    events,
    scorerSnapshot: { hp: 17, score: 0 },
    chassisGrade: "SOLID",
  }), {
    round: 1,
    roundScore: 0,
    successfulDefenses: 1,
    wrongReads: 1,
    hpRemaining: 17,
    chassisGrade: "SOLID",
    runningScore: 0,
  });
});

test("challenge report separates outcomes, damage, uncertainty, and pauses", () => {
  const report = createChallengeReport({
    scorerSnapshot: { result: "pass", score: 0, hp: 17, scheduledRounds: 1, mode: "amateur" },
    events,
    chassisGrades: ["ADVANCED"],
    stanceMode: "mix",
  });
  assert.equal(report.result, "PASS");
  assert.equal(report.successfulDefenses, 1);
  assert.equal(report.wrongReads, 1);
  assert.equal(report.unclearCount, 1);
  assert.equal(report.anticipationErrors, 1);
  assert.equal(report.coachPauses, 1);
  assert.deepEqual(report.missesByCode, { "3H": 1 });
  assert.deepEqual(report.responses, { parry: 1, pull: 1, unclear: 1 });
});

test("aggregate chassis conservatively handles hard lower grades and uncertainty", () => {
  assert.equal(combineChassisGrades([]), "UNCLEAR");
  assert.equal(combineChassisGrades(["ADVANCED", "ADVANCED"]), "ADVANCED");
  assert.equal(combineChassisGrades(["ADVANCED", "SOLID"]), "SOLID");
  assert.equal(combineChassisGrades(["ADVANCED", "SLOPPY"]), "SLOPPY");
});
