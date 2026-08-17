import assert from "node:assert/strict";
import test from "node:test";

import {
  RESPONSE_CLASSES,
  getDefenseOptions,
} from "./defense-map.js";
import {
  CHALLENGE_MODES,
  CHALLENGE_STARTING_HP,
  PRODUCTION_FEINT_GENERATION_ENABLED,
  SCORING_EVENT_TYPES,
  SESSION_RESULTS,
  createChallengeScorer,
  createScoringEngine,
  determineChallengeResult,
} from "./scoring-core.js";

function createStartedEngine({
  sessionId = "session-1",
  scheduledRounds = 1,
  mode = "amateur",
  comboId = "combo-1",
  intent = "test",
} = {}) {
  const engine = createScoringEngine({ sessionId, scheduledRounds, mode });
  engine.beginRound({ round: 1, timestampMs: 0 });
  engine.startCombo({ comboId, timestampMs: 10, intent });
  return engine;
}

function validResponseFor(code, volStance = "orthodox") {
  const option = getDefenseOptions(code, { volStance })[0];
  return {
    responseClass: option.responseClass,
    oppositeHandHome: option.requires?.oppositeHandHome === true,
    recovered: option.requires?.recovered === true,
  };
}

function scoreThreat(engine, {
  threatId,
  code,
  cueTimestampMs,
  responseTimestampMs = cueTimestampMs + 100,
  volStance = "orthodox",
  response = validResponseFor(code, volStance),
  intent = "test",
} = {}) {
  engine.openThreatWindow({
    threatId,
    code,
    volStance,
    cueTimestampMs,
    intent,
  });
  return engine.recordResponse({
    threatId,
    responseTimestampMs,
    confidence: 0.9,
    ...response,
  });
}

test("every challenge difficulty starts at exactly 20 HP", () => {
  assert.equal(CHALLENGE_STARTING_HP, 20);
  for (const mode of CHALLENGE_MODES) {
    const engine = createScoringEngine({
      sessionId: `start-${mode}`,
      scheduledRounds: 3,
      mode,
    });
    assert.equal(engine.getSnapshot().startingHp, 20);
    assert.equal(engine.getSnapshot().hp, 20);
  }
  assert.equal(createChallengeScorer, createScoringEngine);
});

test("one isolated correct strike earns +1 and never heals HP", () => {
  const engine = createStartedEngine();
  const result = scoreThreat(engine, {
    threatId: "threat-1",
    code: "1H",
    cueTimestampMs: 100,
  });
  assert.equal(result.outcome, "correct");
  assert.equal(result.scoreDelta, 1);
  assert.equal(result.hpDelta, 0);
  assert.equal(result.multiplierStep, 1);
  assert.equal(result.snapshot.score, 1);
  assert.equal(result.snapshot.hp, 20);
});

test("compromised head pulls keep banked saves and permit a later attack", () => {
  for (const code of ["3H", "4H", "5H", "6H"]) {
    const engine = createStartedEngine({ sessionId: `compromised-${code}` });
    const result = scoreThreat(engine, {
      threatId: `compromised-after-${code}`,
      code,
      cueTimestampMs: 100,
      response: {
        responseClass: RESPONSE_CLASSES.PULL,
        resultingState: "compromised",
        chassisEvidence: { balanceRecoveredLate: true },
      },
    });
    assert.equal(result.outcome, "correct");
    assert.equal(result.scoreDelta, 1);
    assert.equal(result.hpDelta, 0);
    assert.equal(result.classificationEvent.resultingState, "compromised");
  }

  const engine = createStartedEngine({ sessionId: "compromised-5H-followup" });
  scoreThreat(engine, {
    threatId: "compromised-after-defense",
    code: "5H",
    cueTimestampMs: 100,
    response: { responseClass: RESPONSE_CLASSES.PULL, resultingState: "compromised" },
  });
  const next = scoreThreat(engine, {
    threatId: "later-legal-attack",
    code: "1H",
    cueTimestampMs: 300,
  });
  assert.equal(next.outcome, "correct");
});

test("an unbroken four-strike Combo ID scores +1, +2, +4, +8", () => {
  const engine = createStartedEngine();
  const deltas = ["1H", "2H", "3H", "6B"].map((code, index) => scoreThreat(engine, {
    threatId: `threat-${index + 1}`,
    code,
    cueTimestampMs: 100 + index * 200,
  }).scoreDelta);
  assert.deepEqual(deltas, [1, 2, 4, 8]);
  assert.equal(engine.getSnapshot().score, 15);
  assert.equal(engine.getSnapshot().chainStep, 4);
});

test("banked points survive a miss and the same combo can restart at +1", () => {
  const engine = createStartedEngine();
  scoreThreat(engine, { threatId: "t1", code: "1H", cueTimestampMs: 100 });
  scoreThreat(engine, { threatId: "t2", code: "2H", cueTimestampMs: 300 });
  const miss = scoreThreat(engine, {
    threatId: "t3",
    code: "3H",
    cueTimestampMs: 500,
    response: { responseClass: RESPONSE_CLASSES.PARRY, recovered: true },
  });
  assert.equal(miss.outcome, "wrong");
  assert.equal(miss.hpDelta, -3);
  assert.equal(miss.snapshot.score, 3);
  assert.equal(miss.snapshot.chainStep, 0);
  assert.equal(miss.snapshot.activeComboId, "combo-1");

  const recovery = scoreThreat(engine, {
    threatId: "t4",
    code: "1H",
    cueTimestampMs: 700,
  });
  assert.equal(recovery.scoreDelta, 1);
  assert.equal(recovery.snapshot.score, 4);
  assert.equal(recovery.snapshot.activeComboId, "combo-1");
});

test("family damage is fixed across H/B and independent of combo depth", () => {
  const expectedDamage = { 1: 1, 2: 1, 3: 3, 4: 3, 5: 4, 6: 4 };
  for (const number of [1, 2, 3, 4, 5, 6]) {
    for (const target of ["H", "B"]) {
      const engine = createStartedEngine({ sessionId: `damage-${number}${target}` });
      // Build combo depth first; it must not amplify the later damage.
      scoreThreat(engine, { threatId: "setup-1", code: "1H", cueTimestampMs: 100 });
      scoreThreat(engine, { threatId: "setup-2", code: "1H", cueTimestampMs: 300 });
      const miss = scoreThreat(engine, {
        threatId: "miss",
        code: `${number}${target}`,
        cueTimestampMs: 500,
        response: { responseClass: RESPONSE_CLASSES.HIGH_COVER },
      });
      assert.equal(miss.hpDelta, -expectedDamage[number]);
      assert.equal(miss.snapshot.hp, 20 - expectedDamage[number]);
      assert.equal(miss.snapshot.score, 3, "previous points remain banked");
    }
  }
});

test("one threat can damage only once and a later correction cannot rescue it", () => {
  const engine = createStartedEngine();
  const miss = scoreThreat(engine, {
    threatId: "one-window",
    code: "6H",
    cueTimestampMs: 100,
    response: { responseClass: RESPONSE_CLASSES.PARRY },
  });
  assert.equal(miss.snapshot.hp, 16);

  const correction = engine.recordResponse({
    threatId: "one-window",
    responseTimestampMs: 300,
    responseClass: RESPONSE_CLASSES.PULL,
    recovered: true,
  });
  assert.equal(correction.applied, false);
  assert.equal(correction.reason, "windowClosed");
  assert.equal(correction.snapshot.hp, 16);
  assert.equal(
    engine.getEvents().filter((event) => event.eventType === SCORING_EVENT_TYPES.DAMAGE).length,
    1,
  );
});

test("separate threat scoring windows cannot overlap", () => {
  const engine = createStartedEngine();
  engine.openThreatWindow({
    threatId: "open-1",
    code: "1H",
    volStance: "orthodox",
    cueTimestampMs: 100,
    intent: "test",
  });
  assert.throws(() => engine.openThreatWindow({
    threatId: "open-2",
    code: "2H",
    volStance: "orthodox",
    cueTimestampMs: 120,
    intent: "pressure",
  }), /cannot overlap/i);
  assert.equal(engine.getSnapshot().openThreatId, "open-1");
});

test("anticipation costs one point, no HP, breaks chain, and cannot drain while held", () => {
  const engine = createStartedEngine();
  scoreThreat(engine, { threatId: "t1", code: "1H", cueTimestampMs: 100 });
  scoreThreat(engine, { threatId: "t2", code: "1H", cueTimestampMs: 300 });
  const first = engine.recordAnticipation({
    commitmentId: "commit-1",
    movementClass: RESPONSE_CLASSES.SLIP_LEFT,
    timestampMs: 500,
  });
  assert.equal(first.scoreDelta, -1);
  assert.equal(first.hpDelta, 0);
  assert.equal(first.snapshot.score, 2);
  assert.equal(first.snapshot.hp, 20);
  assert.equal(first.snapshot.chainStep, 0);

  const held = engine.recordAnticipation({
    commitmentId: "commit-1",
    movementClass: RESPONSE_CLASSES.SLIP_LEFT,
    timestampMs: 510,
  });
  assert.equal(held.applied, false);
  assert.equal(held.reason, "commitmentHeld");
  assert.equal(held.snapshot.score, 2);

  engine.rearmAnticipation({ timestampMs: 520, observableState: RESPONSE_CLASSES.READY });
  const next = engine.recordAnticipation({
    commitmentId: "commit-2",
    movementClass: RESPONSE_CLASSES.PARRY,
    timestampMs: 530,
  });
  assert.equal(next.applied, true);
  assert.equal(next.snapshot.score, 1);
  assert.equal(next.snapshot.anticipation.totalErrors, 2);
});

test("micro movement and UNCLEAR never become anticipation penalties", () => {
  const engine = createStartedEngine();
  for (const [index, movementClass] of [
    "microMovement",
    "bounce",
    "footwork",
    "handRhythm",
    RESPONSE_CLASSES.UNCLEAR,
  ].entries()) {
    const result = engine.recordAnticipation({
      commitmentId: `micro-${index}`,
      movementClass,
      timestampMs: 100 + index,
    });
    assert.equal(result.applied, false);
  }
  assert.equal(engine.getSnapshot().score, 0);
  assert.equal(engine.getSnapshot().hp, 20);
  assert.equal(engine.getSnapshot().anticipation.totalErrors, 0);
});

test("a commitment detected after cue still counts once when its onset was pre-cue", () => {
  const engine = createStartedEngine();
  engine.openThreatWindow({
    threatId: "anticipated-threat",
    code: "2H",
    volStance: "orthodox",
    cueTimestampMs: 200,
    intent: "break",
  });
  const anticipation = engine.recordAnticipation({
    commitmentId: "early-slip",
    movementClass: RESPONSE_CLASSES.SLIP_LEFT,
    commitmentStartedAtMs: 190,
    timestampMs: 210,
  });
  assert.equal(anticipation.applied, true);
  assert.equal(anticipation.scoreDelta, -1);
  assert.equal(anticipation.snapshot.openThreatId, "anticipated-threat");

  const held = engine.recordAnticipation({
    commitmentId: "early-slip",
    movementClass: RESPONSE_CLASSES.SLIP_LEFT,
    commitmentStartedAtMs: 190,
    timestampMs: 215,
  });
  assert.equal(held.reason, "commitmentHeld");

  const response = engine.recordResponse({
    threatId: "anticipated-threat",
    responseTimestampMs: 250,
    responseClass: RESPONSE_CLASSES.PARRY,
  });
  assert.equal(response.outcome, "wrong");
  assert.equal(response.hpDelta, -1, "normal miss damage is separate from anticipation");
});

test("UNCLEAR response is neutral, breaks the chain, and is not learning evidence", () => {
  const engine = createStartedEngine();
  scoreThreat(engine, { threatId: "t1", code: "1H", cueTimestampMs: 100 });
  engine.openThreatWindow({
    threatId: "unclear",
    code: "2H",
    volStance: "orthodox",
    cueTimestampMs: 300,
    intent: "test",
  });
  const result = engine.recordResponse({
    threatId: "unclear",
    responseTimestampMs: 400,
    responseClass: RESPONSE_CLASSES.UNCLEAR,
    confidence: 0.3,
  });
  assert.equal(result.outcome, "unclear");
  assert.equal(result.firstClearResponse, null);
  assert.equal(result.learningEligible, false);
  assert.equal(result.scoreDelta, 0);
  assert.equal(result.hpDelta, 0);
  assert.equal(result.snapshot.score, 1);
  assert.equal(result.snapshot.hp, 20);
  assert.equal(result.snapshot.chainStep, 0);
});

test("feint semantics preserve chain unless an athlete bites", () => {
  const engine = createStartedEngine({ intent: "lure" });
  scoreThreat(engine, { threatId: "t1", code: "1H", cueTimestampMs: 100, intent: "lure" });
  const before = engine.getSnapshot();
  const feint = engine.recordFeint({ feintId: "f1", timestampMs: 300 });
  assert.equal(PRODUCTION_FEINT_GENERATION_ENABLED, false);
  assert.equal(feint.event.productionGenerationEnabled, false);
  assert.equal(feint.snapshot.score, before.score);
  assert.equal(feint.snapshot.hp, before.hp);
  assert.equal(feint.snapshot.chainStep, before.chainStep);

  const bite = engine.recordAnticipation({
    commitmentId: "bite-1",
    movementClass: RESPONSE_CLASSES.PULL,
    timestampMs: 320,
  });
  assert.equal(bite.scoreDelta, -1);
  assert.equal(bite.snapshot.chainStep, 0);
  assert.equal(bite.snapshot.activeComboId, "combo-1");
});

test("Coach Pause closes the Combo ID and active window without punitive inference", () => {
  const engine = createStartedEngine();
  engine.openThreatWindow({
    threatId: "tracking-threat",
    code: "4B",
    volStance: "orthodox",
    cueTimestampMs: 100,
    intent: "pressure",
  });
  const pause = engine.coachPause({
    timestampMs: 120,
    reason: "feetNotVisible",
  });
  assert.equal(pause.snapshot.coachPaused, true);
  assert.equal(pause.snapshot.activeComboId, null);
  assert.equal(pause.snapshot.openThreatId, null);
  assert.equal(pause.snapshot.hp, 20);
  assert.equal(pause.snapshot.score, 0);

  const oldResponse = engine.recordResponse({
    threatId: "tracking-threat",
    responseTimestampMs: 130,
    responseClass: RESPONSE_CLASSES.HIGH_COVER,
  });
  assert.equal(oldResponse.applied, false);
  assert.equal(oldResponse.originalResolution.learningEligible, false);

  const duringPause = engine.recordAnticipation({
    commitmentId: "ignored",
    movementClass: RESPONSE_CLASSES.PULL,
    timestampMs: 140,
  });
  assert.equal(duringPause.reason, "processingDisabled");
  engine.resumeAfterCoachPause({ timestampMs: 200 });
  assert.equal(engine.getSnapshot().activeComboId, null, "resume requires a fresh attack");
});

test("manual/background/audio cancellation neutrally closes attack context", () => {
  const engine = createStartedEngine();
  scoreThreat(engine, { threatId: "banked", code: "1H", cueTimestampMs: 100 });
  engine.openThreatWindow({
    threatId: "interrupted",
    code: "6H",
    volStance: "orthodox",
    cueTimestampMs: 300,
    intent: "pressure",
  });

  const cancellation = engine.cancelActiveAttack({
    timestampMs: 320,
    reason: "backgroundPause",
  });
  assert.equal(cancellation.cancelled, true);
  assert.equal(cancellation.cancelledThreatId, "interrupted");
  assert.equal(cancellation.cancelledComboId, "combo-1");
  assert.equal(cancellation.scoreDelta, 0);
  assert.equal(cancellation.hpDelta, 0);
  assert.equal(cancellation.learningEligible, false);
  assert.equal(cancellation.snapshot.score, 1, "banked points survive interruption");
  assert.equal(cancellation.snapshot.hp, 20);
  assert.equal(cancellation.snapshot.chainStep, 0);
  assert.equal(cancellation.snapshot.activeComboId, null);
  assert.equal(cancellation.snapshot.openThreatId, null);
  assert.equal(cancellation.snapshot.currentRound, 1);
  assert.equal(cancellation.snapshot.status, "active");
  assert.equal(cancellation.snapshot.coachPaused, false);
  assert.equal(cancellation.snapshot.anticipation.enabled, true);

  const events = engine.getEvents();
  assert.equal(
    events.filter((event) => event.eventType === SCORING_EVENT_TYPES.TRACKING_PAUSE).length,
    0,
  );
  assert.equal(
    events.find((event) => event.eventType === SCORING_EVENT_TYPES.THREAT_WINDOW_CLOSE)?.reason,
    "backgroundPause",
  );
  assert.equal(
    events.findLast((event) => event.eventType === SCORING_EVENT_TYPES.COMBO_END)?.reason,
    "backgroundPause",
  );

  const oldResponse = engine.recordResponse({
    threatId: "interrupted",
    responseTimestampMs: 330,
    responseClass: RESPONSE_CLASSES.PULL,
    recovered: true,
  });
  assert.equal(oldResponse.applied, false);
  assert.equal(oldResponse.originalResolution.learningEligible, false);

  engine.startCombo({ comboId: "combo-after-pause", timestampMs: 400, intent: "test" });
  const fresh = scoreThreat(engine, {
    threatId: "fresh-after-pause",
    code: "1H",
    cueTimestampMs: 500,
  });
  assert.equal(fresh.scoreDelta, 1, "fresh attack restarts its chain at +1");
});

test("neutral cancellation is a safe no-op when no attack is active", () => {
  const engine = createStartedEngine();
  engine.closeCombo({ timestampMs: 100, reason: "vol" });
  const cancellation = engine.cancelActiveAttack({
    timestampMs: 110,
    reason: "manualPause",
  });
  assert.equal(cancellation.cancelled, false);
  assert.equal(cancellation.comboEndEvent, null);
  assert.equal(cancellation.snapshot.status, "active");
  assert.equal(cancellation.snapshot.currentRound, 1);
  assert.equal(cancellation.snapshot.anticipation.enabled, true);
  assert.equal(
    engine.getEvents().some((event) => event.eventType === SCORING_EVENT_TYPES.TRACKING_PAUSE),
    false,
  );
  assert.throws(
    () => engine.cancelActiveAttack({ timestampMs: 120, reason: "" }),
    /reason must be a non-empty string/,
  );
});

test("the bell closes the combo, cancels unfinished windows, and resets multiplier", () => {
  const engine = createStartedEngine({ scheduledRounds: 2 });
  scoreThreat(engine, { threatId: "r1-t1", code: "1H", cueTimestampMs: 100 });
  engine.openThreatWindow({
    threatId: "post-bell-forbidden",
    code: "6H",
    volStance: "orthodox",
    cueTimestampMs: 300,
    intent: "pressure",
  });
  const bell = engine.endRound({ timestampMs: 350 });
  assert.equal(bell.snapshot.activeComboId, null);
  assert.equal(bell.snapshot.openThreatId, null);
  assert.equal(bell.snapshot.chainStep, 0);
  assert.equal(bell.snapshot.completedRounds, 1);
  assert.equal(bell.snapshot.hp, 20);

  engine.beginRound({ round: 2, timestampMs: 1_000 });
  engine.startCombo({ comboId: "combo-2", timestampMs: 1_010, intent: "test" });
  const next = scoreThreat(engine, {
    threatId: "r2-t1",
    code: "1H",
    cueTimestampMs: 1_100,
  });
  assert.equal(next.scoreDelta, 1, "multiplier cannot cross Combo IDs or rounds");
});

test("HP reaching zero immediately fails and closes the active combo", () => {
  const engine = createStartedEngine();
  for (let index = 0; index < 5; index += 1) {
    scoreThreat(engine, {
      threatId: `uppercut-${index}`,
      code: "6H",
      cueTimestampMs: 100 + index * 200,
      response: { responseClass: RESPONSE_CLASSES.PARRY },
    });
  }
  const snapshot = engine.getSnapshot();
  assert.equal(snapshot.hp, 0);
  assert.equal(snapshot.status, "ended");
  assert.equal(snapshot.result, SESSION_RESULTS.FAIL);
  assert.equal(snapshot.activeComboId, null);
  assert.equal(engine.getEvents().at(-1).eventType, SCORING_EVENT_TYPES.SESSION_END);
  assert.equal(engine.getEvents().at(-1).reason, "hpDepleted");
});

test("voluntary or early termination fails; completed rounds with HP > 0 pass", () => {
  const quit = createStartedEngine({ sessionId: "quit", scheduledRounds: 2 });
  assert.equal(
    quit.endSession({ reason: "quit", timestampMs: 100 }).snapshot.result,
    SESSION_RESULTS.FAIL,
  );

  const early = createScoringEngine({ sessionId: "early", scheduledRounds: 2, mode: "pro" });
  early.beginRound({ round: 1, timestampMs: 0 });
  early.endRound({ timestampMs: 100 });
  assert.equal(
    early.endSession({ reason: "completed", timestampMs: 110 }).snapshot.result,
    SESSION_RESULTS.FAIL,
  );

  const pass = createScoringEngine({ sessionId: "pass", scheduledRounds: 2, mode: "champion" });
  pass.beginRound({ round: 1, timestampMs: 0 });
  pass.endRound({ timestampMs: 100 });
  pass.beginRound({ round: 2, timestampMs: 200 });
  pass.endRound({ timestampMs: 300 });
  const final = pass.endSession({ reason: "completed", timestampMs: 310 });
  assert.equal(final.snapshot.result, SESSION_RESULTS.PASS);
  assert.equal(final.snapshot.hp, 20);
  assert.equal(determineChallengeResult({
    hp: 1,
    completedRounds: 2,
    scheduledRounds: 2,
    termination: "completed",
  }), SESSION_RESULTS.PASS);
  assert.equal(determineChallengeResult({
    hp: 20,
    completedRounds: 2,
    scheduledRounds: 2,
    termination: "quit",
  }), SESSION_RESULTS.FAIL);
});

test("records contain trace fields and all outward structures are immutable", () => {
  const engine = createStartedEngine();
  const result = scoreThreat(engine, {
    threatId: "trace",
    code: "1H",
    cueTimestampMs: 100,
    responseTimestampMs: 245,
    response: { responseClass: RESPONSE_CLASSES.PARRY },
  });
  const events = engine.getEvents();
  const threat = events.find((event) => event.eventType === SCORING_EVENT_TYPES.THREAT);
  const response = events.find((event) => event.eventType === SCORING_EVENT_TYPES.RESPONSE);
  const classification = events.find((event) => event.eventType === SCORING_EVENT_TYPES.CLASSIFICATION);
  assert.equal(threat.sessionId, "session-1");
  assert.equal(threat.comboId, "combo-1");
  assert.equal(threat.threatId, "trace");
  assert.equal(threat.strikeCode, "1H");
  assert.equal(threat.handRole, "lead");
  assert.equal(threat.volStance, "orthodox");
  assert.equal(threat.intent, "test");
  assert.equal(response.latencyMs, 145);
  assert.equal(classification.firstClearResponse, RESPONSE_CLASSES.PARRY);
  assert.ok(Object.isFrozen(events));
  assert.ok(events.every(Object.isFrozen));
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.snapshot));
  assert.throws(() => { result.snapshot.hp = 1; }, TypeError);
});

test("invalid IDs, backward time, unresolved MIX stance, and missing intent fail closed", () => {
  const engine = createScoringEngine({ sessionId: "validation", scheduledRounds: 1, mode: "amateur" });
  engine.beginRound({ round: 1, timestampMs: 10 });
  assert.throws(() => engine.startCombo({ comboId: "", timestampMs: 11 }), /non-empty/);
  engine.startCombo({ comboId: "c1", timestampMs: 12 });
  assert.throws(() => engine.openThreatWindow({
    threatId: "t1",
    code: "1H",
    volStance: "mix",
    cueTimestampMs: 20,
    intent: "test",
  }), /volStance/);
  assert.throws(() => engine.openThreatWindow({
    threatId: "t1",
    code: "1H",
    volStance: "orthodox",
    cueTimestampMs: 20,
  }), /Every threat must have an intent/);
  engine.openThreatWindow({
    threatId: "t1",
    code: "1H",
    volStance: "orthodox",
    cueTimestampMs: 20,
    intent: "test",
  });
  assert.throws(() => engine.recordResponse({
    threatId: "t1",
    responseTimestampMs: 19,
    responseClass: RESPONSE_CLASSES.PARRY,
  }), /(precede|backward)/);
});

test("fresh scorer segments can preserve one VOL branch across a round boundary", () => {
  const engine = createScoringEngine({ sessionId: "segment-contract", scheduledRounds: 2, mode: "pro" });
  const opponentState = { branchId: "vol-branch-1", branchDepth: 1 };
  engine.beginRound({ round: 1, timestampMs: 0 });
  engine.startCombo({ comboId: "segment-1", timestampMs: 1, intent: "test", opponentState });
  engine.openThreatWindow({
    threatId: "round-1-threat",
    code: "1H",
    volStance: "orthodox",
    cueTimestampMs: 2,
    intent: "test",
    opponentState,
  });
  engine.cancelActiveAttack({ timestampMs: 3, reason: "bellBoundary" });
  engine.endRound({ round: 1, timestampMs: 4 });
  engine.beginRound({ round: 2, timestampMs: 5 });
  assert.doesNotThrow(() => engine.startCombo({
    comboId: "segment-2",
    timestampMs: 6,
    intent: "pressure",
    opponentState: { ...opponentState, branchDepth: 2 },
  }));
  const starts = engine.getEvents().filter((event) => event.eventType === SCORING_EVENT_TYPES.COMBO_START);
  assert.deepEqual(starts.map((event) => event.comboId), ["segment-1", "segment-2"]);
  assert.deepEqual(starts.map((event) => event.opponentState.branchId), ["vol-branch-1", "vol-branch-1"]);
});
