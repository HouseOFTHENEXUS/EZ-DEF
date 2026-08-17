import test from "node:test";
import assert from "node:assert/strict";

import {
  EVIDENCE_QUALITIES,
  MEMORY_CONFIDENCE,
  OBSERVATION_OUTCOMES,
  TACTICAL_DIRECTIVES,
  confidenceForCount,
  createSessionMemory,
} from "./session-memory.js";

test("memory vocabulary and confidence thresholds are stable", () => {
  assert.deepEqual(EVIDENCE_QUALITIES, ["CLEAR", "UNCLEAR"]);
  assert.deepEqual(OBSERVATION_OUTCOMES, ["HIT", "MISS", "DEFENDED", "OBSERVED"]);
  assert.deepEqual(MEMORY_CONFIDENCE, ["NONE", "NOTICED", "POSSIBLE", "ACTIONABLE"]);
  assert.deepEqual(TACTICAL_DIRECTIVES, ["BASELINE", "EXPLOIT", "RETEST"]);
  assert.equal(confidenceForCount(0), "NONE");
  assert.equal(confidenceForCount(1), "NOTICED");
  assert.equal(confidenceForCount(2), "POSSIBLE");
  assert.equal(confidenceForCount(3), "ACTIONABLE");
  assert.equal(confidenceForCount(30), "ACTIONABLE");
});

test("UNCLEAR evidence is a neutral no-op", () => {
  const memory = createSessionMemory();
  memory.recordDecision("1H");
  const before = memory.snapshot();
  const result = memory.recordObservation({ evidence: "UNCLEAR" });
  const after = memory.snapshot();

  assert.deepEqual(result, { accepted: false, reason: "UNCLEAR" });
  assert.deepEqual(after, before);
  assert.equal(memory.inspectPattern("anything").confidence, "NONE");
});

test("recent evidence has greater weight than old evidence", () => {
  const memory = createSessionMemory({ decay: 0.5 });
  memory.recordObservation({
    evidence: "CLEAR",
    patternKey: "vulnerability:1H",
    outcome: "HIT",
  });
  memory.recordObservation({
    evidence: "CLEAR",
    patternKey: "different-pattern",
    outcome: "OBSERVED",
  });
  memory.recordObservation({
    evidence: "CLEAR",
    patternKey: "vulnerability:1H",
    outcome: "MISS",
  });

  const pattern = memory.inspectPattern("vulnerability:1H");
  assert.equal(pattern.clearCount, 2);
  assert.equal(pattern.confidence, "POSSIBLE");
  assert.equal(pattern.weightedOutcomes.HIT, 0.25);
  assert.equal(pattern.weightedOutcomes.MISS, 1);
  assert.equal(pattern.positiveRate, 0.2);
  assert.equal(pattern.missRate, 0.8);
  assert.equal(pattern.dominantOutcome, "MISS");
});

test("challenge reset removes observations, decisions, and tactical state", () => {
  const memory = createSessionMemory({ challengeId: "first" });
  for (let index = 0; index < 3; index += 1) {
    memory.recordObservation({
      evidence: "CLEAR",
      patternKey: "response:pull",
      outcome: "OBSERVED",
    });
  }
  memory.recordDecision("3H");
  memory.markTacticalDirective("response:pull", "EXPLOIT");

  assert.equal(memory.getTacticalDirective("response:pull"), "RETEST");
  memory.startChallenge("second");
  assert.deepEqual(memory.snapshot(), {
    challengeId: "second",
    acceptedObservationCount: 0,
    decisionCount: 0,
    patterns: [],
    recentDecisions: [],
  });
  assert.equal(memory.getTacticalDirective("response:pull"), "BASELINE");
});

test("recent decisions and repeated sequences are devalued, never banned", () => {
  const memory = createSessionMemory({ decay: 0.7, sequenceLength: 2 });
  memory.recordDecision("1H");
  memory.recordDecision("2B");
  memory.recordDecision("1H");

  const repeatedDecisionWeight = memory.getDecisionWeight("1H");
  const freshDecisionWeight = memory.getDecisionWeight("6B");
  const repeatedSequenceWeight = memory.getSequenceWeight("2B");
  const freshSequenceWeight = memory.getSequenceWeight("5H");

  assert.ok(repeatedDecisionWeight > 0 && repeatedDecisionWeight < freshDecisionWeight);
  assert.equal(freshDecisionWeight, 1);
  assert.ok(repeatedSequenceWeight > 0 && repeatedSequenceWeight < freshSequenceWeight);
  assert.equal(freshSequenceWeight, 1);
});

test("clear miss evidence devalues replay instead of encouraging spam", () => {
  const memory = createSessionMemory();
  const before = memory.getDecisionWeight("4B");
  memory.recordObservation({
    evidence: "CLEAR",
    patternKey: "vulnerability:4B",
    decisionKey: "4B",
    outcome: "MISS",
  });
  const afterMiss = memory.getDecisionWeight("4B");
  const unrelated = memory.getDecisionWeight("2H");

  assert.equal(before, 1);
  assert.ok(afterMiss > 0 && afterMiss < before);
  assert.equal(unrelated, 1);
  assert.equal(memory.getTacticalDirective("vulnerability:4B"), "BASELINE");
});

test("actionable evidence follows an explicit exploit then retest cycle", () => {
  const memory = createSessionMemory({ exploitCooldownDecisions: 2 });
  for (let index = 0; index < 3; index += 1) {
    memory.recordObservation({
      evidence: "CLEAR",
      patternKey: "response:outside-slip",
      responseKey: "outside-slip",
      exploitCode: "3B",
      outcome: "OBSERVED",
    });
  }

  const pattern = memory.inspectPattern("response:outside-slip");
  assert.equal(pattern.confidence, "ACTIONABLE");
  assert.equal(pattern.exploitCode, "3B");
  assert.equal(memory.getTacticalDirective(pattern.patternKey), "EXPLOIT");
  assert.equal(
    memory.markTacticalDirective(pattern.patternKey, "EXPLOIT"),
    "RETEST",
  );
  assert.equal(
    memory.markTacticalDirective(pattern.patternKey, "RETEST"),
    "BASELINE",
  );
  memory.recordDecision("5H");
  memory.recordDecision("1B");
  assert.equal(memory.getTacticalDirective(pattern.patternKey), "EXPLOIT");
});

test("memory validates configuration and clear observation fields", () => {
  assert.throws(() => createSessionMemory({ decay: 1 }), /decay/);
  assert.throws(() => createSessionMemory({ sequenceLength: 1 }), /sequenceLength/);
  assert.throws(() => confidenceForCount(1.5), /non-negative integer/);

  const memory = createSessionMemory();
  assert.throws(
    () => memory.recordObservation({ evidence: "CLEAR", outcome: "HIT" }),
    /patternKey/,
  );
  assert.throws(
    () => memory.recordObservation({ evidence: "CERTAIN", patternKey: "x" }),
    /Unknown evidence/,
  );
  assert.throws(() => memory.recordDecision(""), /decisionKey/);
});
