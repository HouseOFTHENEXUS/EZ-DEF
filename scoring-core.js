import {
  RESPONSE_CLASSES,
  evaluateDefense,
  getDefenseOptions,
  getStrikeDefinition,
} from "./defense-map.js";

/** Pure, stateful challenge scoring for Vol. No DOM, clocks, or camera access. */

export const CHALLENGE_STARTING_HP = 20;
export const CHALLENGE_MODES = Object.freeze(["amateur", "pro", "champion"]);
export const SESSION_RESULTS = Object.freeze({ PASS: "pass", FAIL: "fail" });
export const PRODUCTION_FEINT_GENERATION_ENABLED = false;

export const ANTICIPATION_COMMITMENT_CLASSES = Object.freeze([
  RESPONSE_CLASSES.PARRY,
  RESPONSE_CLASSES.SLIP_LEFT,
  RESPONSE_CLASSES.SLIP_RIGHT,
  RESPONSE_CLASSES.PULL,
  RESPONSE_CLASSES.ELBOW_TUCK_LEFT,
  RESPONSE_CLASSES.ELBOW_TUCK_RIGHT,
  RESPONSE_CLASSES.HIGH_COVER,
  RESPONSE_CLASSES.ROLL,
]);

export const NON_ANTICIPATION_MOVEMENT_CLASSES = Object.freeze([
  "microMovement",
  "bounce",
  "footwork",
  "smallHeadRhythm",
  "handRhythm",
  "guardTransition",
  "feint",
  "stanceAdjustment",
  RESPONSE_CLASSES.READY,
  RESPONSE_CLASSES.RESTACK,
]);

export const SCORING_EVENT_TYPES = Object.freeze({
  ROUND_START: "roundStart",
  THREAT: "threat",
  FEINT: "feint",
  RESPONSE: "response",
  CLASSIFICATION: "classification",
  SCORE: "score",
  DAMAGE: "damage",
  ANTICIPATION: "anticipation",
  COMBO_START: "comboStart",
  COMBO_END: "comboEnd",
  THREAT_WINDOW_CLOSE: "threatWindowClose",
  TRACKING_PAUSE: "trackingPause",
  TRACKING_RESUME: "trackingResume",
  ROUND_END: "roundEnd",
  SESSION_END: "sessionEnd",
});

function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function copyRecordValue(value, seen = new WeakSet()) {
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
    return value;
  }
  if (value === undefined) return undefined;
  if (typeof value !== "object") {
    throw new TypeError("Event evidence must contain only record-safe values.");
  }
  if (seen.has(value)) throw new TypeError("Event evidence cannot be cyclic.");
  seen.add(value);
  let copy;
  if (Array.isArray(value)) {
    copy = value.map((child) => copyRecordValue(child, seen));
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError("Event evidence must use plain objects and arrays.");
    }
    copy = {};
    for (const [key, child] of Object.entries(value)) {
      const copied = copyRecordValue(child, seen);
      if (copied !== undefined) copy[key] = copied;
    }
  }
  seen.delete(value);
  return copy;
}

function assertIdentifier(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty string.`);
  }
  return value.trim();
}

function assertPositiveInteger(value, label) {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive integer.`);
  }
  return value;
}

function normalizeMode(mode) {
  if (typeof mode !== "string") throw new TypeError("mode must be a string.");
  const normalized = mode.trim().toLowerCase();
  if (!CHALLENGE_MODES.includes(normalized)) {
    throw new RangeError(`mode must be one of: ${CHALLENGE_MODES.join(", ")}.`);
  }
  return normalized;
}

function optionalConfidence(value) {
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError("confidence must be null or a finite number from 0 to 1.");
  }
  return value;
}

function optionalIntent(value) {
  if (value === null || value === undefined) return null;
  return assertIdentifier(value, "intent").toLowerCase();
}

export function determineChallengeResult({
  hp,
  completedRounds,
  scheduledRounds,
  termination = "completed",
} = {}) {
  if (!Number.isFinite(hp) || hp < 0) throw new RangeError("hp must be a non-negative finite number.");
  if (!Number.isInteger(completedRounds) || completedRounds < 0) {
    throw new RangeError("completedRounds must be a non-negative integer.");
  }
  assertPositiveInteger(scheduledRounds, "scheduledRounds");
  if (!["completed", "quit", "hpDepleted"].includes(termination)) {
    throw new RangeError("termination must be completed, quit, or hpDepleted.");
  }
  return termination === "completed"
    && completedRounds === scheduledRounds
    && hp > 0
    ? SESSION_RESULTS.PASS
    : SESSION_RESULTS.FAIL;
}

/**
 * Create one challenge scorer. Tactical selection and perception remain
 * external; this engine consumes canonical threats and observable classes.
 */
export function createScoringEngine({ sessionId, scheduledRounds, mode } = {}) {
  const normalizedSessionId = assertIdentifier(sessionId, "sessionId");
  const roundCount = assertPositiveInteger(scheduledRounds, "scheduledRounds");
  const normalizedMode = normalizeMode(mode);

  let hp = CHALLENGE_STARTING_HP;
  let score = 0;
  let chainStep = 0;
  let status = "active";
  let result = null;
  let currentRound = null;
  let completedRounds = 0;
  let roundStartScore = 0;
  let roundStartHp = hp;
  let roundAnticipationErrors = 0;
  let totalAnticipationErrors = 0;
  let activeCombo = null;
  let openThreat = null;
  let coachPaused = false;
  let anticipationEnabled = false;
  let anticipationArmed = true;
  let heldCommitmentId = null;
  let eventSequence = 0;
  let lastActionTimestampMs = null;

  const events = [];
  const usedComboIds = new Set();
  const usedThreatIds = new Set();
  const usedFeintIds = new Set();
  const resolvedThreats = new Map();

  function assertSessionActive() {
    if (status !== "active") throw new Error("Challenge session has already ended.");
  }

  function acceptTimestamp(timestampMs, label = "timestampMs") {
    if (!Number.isFinite(timestampMs) || timestampMs < 0) {
      throw new RangeError(`${label} must be a non-negative finite number.`);
    }
    if (lastActionTimestampMs !== null && timestampMs < lastActionTimestampMs) {
      throw new RangeError(`${label} cannot move backward.`);
    }
    lastActionTimestampMs = timestampMs;
    return timestampMs;
  }

  function recordEvent(type, payload = {}) {
    if (!Object.values(SCORING_EVENT_TYPES).includes(type)) {
      throw new RangeError(`Unknown scoring event type: ${type}.`);
    }
    const event = deepFreeze({
      eventId: `${normalizedSessionId}:event-${++eventSequence}`,
      eventType: type,
      sessionId: normalizedSessionId,
      ...copyRecordValue(payload),
    });
    events.push(event);
    return event;
  }

  function snapshot() {
    return deepFreeze({
      sessionId: normalizedSessionId,
      mode: normalizedMode,
      scheduledRounds: roundCount,
      startingHp: CHALLENGE_STARTING_HP,
      hp,
      score,
      chainStep,
      status,
      result,
      currentRound,
      completedRounds,
      activeComboId: activeCombo?.comboId ?? null,
      openThreatId: openThreat?.threatId ?? null,
      coachPaused,
      anticipation: {
        enabled: anticipationEnabled,
        armed: anticipationArmed,
        heldCommitmentId,
        roundErrors: roundAnticipationErrors,
        totalErrors: totalAnticipationErrors,
      },
    });
  }

  function requireActiveRound() {
    assertSessionActive();
    if (currentRound === null) throw new Error("No challenge round is active.");
    if (coachPaused) throw new Error("Challenge scoring is paused for tracking.");
  }

  function closeThreatWithoutJudgment(reason, timestampMs) {
    if (!openThreat) return null;
    const cancelled = deepFreeze({
      applied: false,
      outcome: "cancelled",
      reason,
      threatId: openThreat.threatId,
      comboId: openThreat.comboId,
      scoreDelta: 0,
      hpDelta: 0,
      learningEligible: false,
    });
    resolvedThreats.set(openThreat.threatId, cancelled);
    const event = recordEvent(SCORING_EVENT_TYPES.THREAT_WINDOW_CLOSE, {
      timestampMs,
      round: openThreat.round,
      comboId: openThreat.comboId,
      threatId: openThreat.threatId,
      reason,
      outcome: "cancelled",
      scoreDelta: 0,
      hpDelta: 0,
      learningEligible: false,
    });
    openThreat = null;
    return event;
  }

  function closeActiveCombo(reason, timestampMs, { cancelOpenThreat = false } = {}) {
    if (!activeCombo) return null;
    if (openThreat && !cancelOpenThreat) {
      throw new Error("Cannot close a combo while its threat window is open.");
    }
    if (openThreat) closeThreatWithoutJudgment(reason, timestampMs);
    const closedCombo = activeCombo;
    activeCombo = null;
    const endedAtChainStep = chainStep;
    chainStep = 0;
    return recordEvent(SCORING_EVENT_TYPES.COMBO_END, {
      timestampMs,
      round: closedCombo.round,
      comboId: closedCombo.comboId,
      reason,
      endedAtChainStep,
      score,
      hp,
    });
  }

  function endForHpDepletion(timestampMs) {
    if (hp > 0 || status !== "active") return null;
    closeActiveCombo("hpDepleted", timestampMs, { cancelOpenThreat: true });
    anticipationEnabled = false;
    anticipationArmed = false;
    heldCommitmentId = null;
    currentRound = null;
    status = "ended";
    result = determineChallengeResult({
      hp,
      completedRounds,
      scheduledRounds: roundCount,
      termination: "hpDepleted",
    });
    return recordEvent(SCORING_EVENT_TYPES.SESSION_END, {
      timestampMs,
      reason: "hpDepleted",
      result,
      completedRounds,
      scheduledRounds: roundCount,
      finalHp: hp,
      finalScore: score,
      anticipationErrors: totalAnticipationErrors,
    });
  }

  function beginRound({ round, timestampMs } = {}) {
    assertSessionActive();
    const nextRound = assertPositiveInteger(round, "round");
    if (currentRound !== null) throw new Error("A challenge round is already active.");
    if (nextRound !== completedRounds + 1 || nextRound > roundCount) {
      throw new RangeError("Challenge rounds must begin once, in scheduled order.");
    }
    acceptTimestamp(timestampMs);
    currentRound = nextRound;
    roundStartScore = score;
    roundStartHp = hp;
    roundAnticipationErrors = 0;
    coachPaused = false;
    anticipationEnabled = true;
    anticipationArmed = true;
    heldCommitmentId = null;
    const event = recordEvent(SCORING_EVENT_TYPES.ROUND_START, {
      timestampMs,
      round: currentRound,
      hp,
    });
    return deepFreeze({ event, snapshot: snapshot() });
  }

  function startCombo({
    comboId,
    round = currentRound,
    timestampMs,
    intent = null,
    opponentState = null,
  } = {}) {
    requireActiveRound();
    const normalizedComboId = assertIdentifier(comboId, "comboId");
    if (activeCombo) throw new Error("A Combo ID is already active.");
    if (openThreat) throw new Error("A threat window is already open.");
    if (round !== currentRound) throw new RangeError("Combo round must match the active round.");
    if (usedComboIds.has(normalizedComboId)) throw new Error("Combo IDs must be unique within a session.");
    const normalizedIntent = optionalIntent(intent);
    const safeOpponentState = copyRecordValue(opponentState);
    acceptTimestamp(timestampMs);
    usedComboIds.add(normalizedComboId);
    activeCombo = {
      comboId: normalizedComboId,
      round,
      intent: normalizedIntent,
      opponentState: safeOpponentState,
      startedAtMs: timestampMs,
    };
    chainStep = 0;
    const event = recordEvent(SCORING_EVENT_TYPES.COMBO_START, {
      timestampMs,
      round,
      comboId: normalizedComboId,
      intent: activeCombo.intent,
      opponentState: activeCombo.opponentState,
    });
    return deepFreeze({ event, snapshot: snapshot() });
  }

  function openThreatWindow({
    threatId,
    comboId = activeCombo?.comboId,
    code,
    volStance,
    round = currentRound,
    cueTimestampMs,
    intent,
    opponentState = activeCombo?.opponentState ?? null,
  } = {}) {
    requireActiveRound();
    const normalizedThreatId = assertIdentifier(threatId, "threatId");
    const normalizedComboId = assertIdentifier(comboId, "comboId");
    if (!activeCombo || activeCombo.comboId !== normalizedComboId) {
      throw new Error("Threat must belong to the active Combo ID.");
    }
    if (openThreat) throw new Error("Scoring windows cannot overlap.");
    if (round !== currentRound || round !== activeCombo.round) {
      throw new RangeError("Threat round must match the active combo and round.");
    }
    if (usedThreatIds.has(normalizedThreatId)) throw new Error("Threat IDs must be unique within a session.");
    const definition = getStrikeDefinition(code);
    // Resolving options validates that MIX has become an actual current stance.
    getDefenseOptions(definition.code, { volStance });
    const resolvedIntent = optionalIntent(intent ?? activeCombo.intent);
    if (resolvedIntent === null) throw new TypeError("Every threat must have an intent.");
    const safeOpponentState = copyRecordValue(opponentState);
    acceptTimestamp(cueTimestampMs, "cueTimestampMs");

    usedThreatIds.add(normalizedThreatId);
    openThreat = {
      threatId: normalizedThreatId,
      comboId: normalizedComboId,
      round,
      code: definition.code,
      number: definition.number,
      family: definition.family,
      targetLevel: definition.targetLevel,
      handRole: definition.handRole,
      damage: definition.damage,
      volStance: volStance.trim().toLowerCase(),
      intent: resolvedIntent,
      opponentState: safeOpponentState,
      cueTimestampMs,
    };

    const event = recordEvent(SCORING_EVENT_TYPES.THREAT, {
      timestampMs: cueTimestampMs,
      cueTimestampMs,
      round,
      comboId: normalizedComboId,
      threatId: normalizedThreatId,
      strikeCode: definition.code,
      number: definition.number,
      family: definition.family,
      targetLevel: definition.targetLevel,
      handRole: definition.handRole,
      damage: definition.damage,
      volStance: openThreat.volStance,
      intent: resolvedIntent,
      opponentState: openThreat.opponentState,
    });
    return deepFreeze({ event, snapshot: snapshot() });
  }

  function recordResponse({
    threatId,
    responseClass,
    responseTimestampMs,
    confidence = null,
    oppositeHandHome = false,
    recovered = false,
    resultingState = null,
    chassisEvidence = null,
  } = {}) {
    const normalizedThreatId = assertIdentifier(threatId, "threatId");
    if (resolvedThreats.has(normalizedThreatId)) {
      return deepFreeze({
        applied: false,
        reason: "windowClosed",
        originalResolution: resolvedThreats.get(normalizedThreatId),
        snapshot: snapshot(),
      });
    }
    requireActiveRound();
    if (!openThreat || openThreat.threatId !== normalizedThreatId) {
      throw new Error("No matching threat window is open.");
    }
    const normalizedConfidence = optionalConfidence(confidence);
    const evaluation = evaluateDefense({
      code: openThreat.code,
      volStance: openThreat.volStance,
      responseClass,
      oppositeHandHome,
      recovered,
    });
    const safeResultingState = copyRecordValue(resultingState);
    const safeChassisEvidence = copyRecordValue(chassisEvidence);
    // Validate all externally supplied evidence before any score/HP mutation.
    if (responseTimestampMs < openThreat.cueTimestampMs) {
      throw new RangeError("A scored response cannot precede its threat cue.");
    }
    acceptTimestamp(responseTimestampMs, "responseTimestampMs");
    const threat = openThreat;
    const chainBefore = chainStep;
    const hpBefore = hp;
    const scoreBefore = score;
    let scoreDelta = 0;
    let hpDelta = 0;

    if (evaluation.outcome === "correct") {
      scoreDelta = 2 ** chainStep;
      if (!Number.isSafeInteger(scoreDelta) || !Number.isSafeInteger(score + scoreDelta)) {
        throw new RangeError("Combo score exceeded the safe integer range.");
      }
      score += scoreDelta;
      chainStep += 1;
    } else {
      chainStep = 0;
      if (evaluation.outcome === "wrong") {
        hpDelta = -threat.damage;
        hp = Math.max(0, hp + hpDelta);
        hpDelta = hp - hpBefore;
      }
    }

    const responseEvent = recordEvent(SCORING_EVENT_TYPES.RESPONSE, {
      timestampMs: responseTimestampMs,
      responseTimestampMs,
      cueTimestampMs: threat.cueTimestampMs,
      latencyMs: responseTimestampMs - threat.cueTimestampMs,
      round: threat.round,
      comboId: threat.comboId,
      threatId: threat.threatId,
      strikeCode: threat.code,
      responseClass,
      clear: evaluation.outcome !== "unclear",
    });
    const classificationEvent = recordEvent(SCORING_EVENT_TYPES.CLASSIFICATION, {
      timestampMs: responseTimestampMs,
      round: threat.round,
      comboId: threat.comboId,
      threatId: threat.threatId,
      strikeCode: threat.code,
      volStance: threat.volStance,
      intent: threat.intent,
      opponentState: threat.opponentState,
      responseClass,
      firstClearResponse: evaluation.outcome === "unclear" ? null : responseClass,
      confidence: normalizedConfidence,
      outcome: evaluation.outcome,
      correct: evaluation.correct,
      learningEligible: evaluation.learningEligible,
      resultingState: safeResultingState,
      chassisEvidence: safeChassisEvidence,
      oppositeHandHome: Boolean(oppositeHandHome),
      recovered: Boolean(recovered),
    });
    const scoreEvent = recordEvent(SCORING_EVENT_TYPES.SCORE, {
      timestampMs: responseTimestampMs,
      round: threat.round,
      comboId: threat.comboId,
      threatId: threat.threatId,
      strikeCode: threat.code,
      outcome: evaluation.outcome,
      scoreBefore,
      scoreDelta,
      scoreAfter: score,
      multiplierStep: evaluation.outcome === "correct" ? chainStep : 0,
      chainBefore,
      chainAfter: chainStep,
    });
    const damageEvent = evaluation.outcome === "wrong"
      ? recordEvent(SCORING_EVENT_TYPES.DAMAGE, {
        timestampMs: responseTimestampMs,
        round: threat.round,
        comboId: threat.comboId,
        threatId: threat.threatId,
        strikeCode: threat.code,
        family: threat.family,
        damageAmount: threat.damage,
        hpBefore,
        hpDelta,
        hpAfter: hp,
      })
      : null;

    openThreat = null;
    const resolution = deepFreeze({
      applied: true,
      outcome: evaluation.outcome,
      correct: evaluation.correct,
      learningEligible: evaluation.learningEligible,
      firstClearResponse: evaluation.outcome === "unclear" ? null : responseClass,
      round: threat.round,
      comboId: threat.comboId,
      threatId: threat.threatId,
      strikeCode: threat.code,
      scoreDelta,
      hpDelta,
      damageAmount: evaluation.outcome === "wrong" ? threat.damage : 0,
      multiplierStep: evaluation.outcome === "correct" ? chainStep : 0,
      responseEvent,
      classificationEvent,
      scoreEvent,
      damageEvent,
    });
    resolvedThreats.set(threat.threatId, resolution);
    endForHpDepletion(responseTimestampMs);

    return deepFreeze({
      ...resolution,
      snapshot: snapshot(),
    });
  }

  function recordAnticipation({
    commitmentId,
    movementClass,
    timestampMs,
    commitmentStartedAtMs = timestampMs,
    isClearCommitment,
  } = {}) {
    assertSessionActive();
    acceptTimestamp(timestampMs);
    if (!anticipationEnabled || currentRound === null || coachPaused) {
      return deepFreeze({ applied: false, reason: "processingDisabled", snapshot: snapshot() });
    }
    if (movementClass === RESPONSE_CLASSES.UNCLEAR) {
      const chainBefore = chainStep;
      chainStep = 0;
      const event = recordEvent(SCORING_EVENT_TYPES.CLASSIFICATION, {
        timestampMs,
        round: currentRound,
        comboId: activeCombo?.comboId ?? null,
        phase: "preCue",
        responseClass: RESPONSE_CLASSES.UNCLEAR,
        outcome: "unclear",
        scoreDelta: 0,
        hpDelta: 0,
        chainBefore,
        chainAfter: chainStep,
        learningEligible: false,
      });
      return deepFreeze({
        applied: false,
        reason: "unclear",
        learningEligible: false,
        chainBefore,
        chainAfter: chainStep,
        event,
        snapshot: snapshot(),
      });
    }
    if (typeof movementClass !== "string" || movementClass.length === 0) {
      throw new TypeError("movementClass must be a non-empty string.");
    }
    if (!Number.isFinite(commitmentStartedAtMs) || commitmentStartedAtMs < 0) {
      throw new RangeError("commitmentStartedAtMs must be a non-negative finite number.");
    }
    if (commitmentStartedAtMs > timestampMs) {
      throw new RangeError("commitmentStartedAtMs cannot follow its observation timestamp.");
    }
    if (NON_ANTICIPATION_MOVEMENT_CLASSES.includes(movementClass)) {
      return deepFreeze({ applied: false, reason: "microMovement", snapshot: snapshot() });
    }
    const clearCommitment = isClearCommitment === undefined
      ? ANTICIPATION_COMMITMENT_CLASSES.includes(movementClass)
      : isClearCommitment === true;
    if (!clearCommitment) {
      return deepFreeze({ applied: false, reason: "microMovement", snapshot: snapshot() });
    }
    const normalizedCommitmentId = assertIdentifier(commitmentId, "commitmentId");
    if (!anticipationArmed) {
      return deepFreeze({
        applied: false,
        reason: "commitmentHeld",
        heldCommitmentId,
        snapshot: snapshot(),
      });
    }
    if (openThreat && commitmentStartedAtMs >= openThreat.cueTimestampMs) {
      return deepFreeze({ applied: false, reason: "afterCue", snapshot: snapshot() });
    }

    const scoreBefore = score;
    const chainBefore = chainStep;
    score -= 1;
    chainStep = 0;
    anticipationArmed = false;
    heldCommitmentId = normalizedCommitmentId;
    roundAnticipationErrors += 1;
    totalAnticipationErrors += 1;
    const event = recordEvent(SCORING_EVENT_TYPES.ANTICIPATION, {
      timestampMs,
      round: currentRound,
      comboId: activeCombo?.comboId ?? null,
      commitmentId: normalizedCommitmentId,
      commitmentStartedAtMs,
      movementClass,
      scoreBefore,
      scoreDelta: -1,
      scoreAfter: score,
      hpDelta: 0,
      chainBefore,
      chainAfter: chainStep,
      learningEligible: true,
    });
    return deepFreeze({
      applied: true,
      scoreDelta: -1,
      hpDelta: 0,
      event,
      snapshot: snapshot(),
    });
  }

  function rearmAnticipation({ timestampMs, observableState = RESPONSE_CLASSES.READY } = {}) {
    assertSessionActive();
    acceptTimestamp(timestampMs);
    if (!anticipationEnabled || currentRound === null || coachPaused) {
      return deepFreeze({ rearmed: false, reason: "processingDisabled", snapshot: snapshot() });
    }
    if (![RESPONSE_CLASSES.READY, RESPONSE_CLASSES.RESTACK].includes(observableState)) {
      return deepFreeze({ rearmed: false, reason: "notReadableState", snapshot: snapshot() });
    }
    anticipationArmed = true;
    heldCommitmentId = null;
    return deepFreeze({ rearmed: true, snapshot: snapshot() });
  }

  function recordFeint({
    feintId,
    comboId = activeCombo?.comboId,
    round = currentRound,
    timestampMs,
    intent = activeCombo?.intent,
  } = {}) {
    requireActiveRound();
    const normalizedFeintId = assertIdentifier(feintId, "feintId");
    const normalizedComboId = assertIdentifier(comboId, "comboId");
    if (!activeCombo || activeCombo.comboId !== normalizedComboId) {
      throw new Error("Feint must belong to the active Combo ID.");
    }
    if (openThreat) throw new Error("A feint cannot overlap an open threat scoring window.");
    if (round !== currentRound) throw new RangeError("Feint round must match the active round.");
    if (usedFeintIds.has(normalizedFeintId)) throw new Error("Feint IDs must be unique within a session.");
    const resolvedIntent = optionalIntent(intent);
    acceptTimestamp(timestampMs);
    usedFeintIds.add(normalizedFeintId);
    const event = recordEvent(SCORING_EVENT_TYPES.FEINT, {
      timestampMs,
      round,
      comboId: normalizedComboId,
      feintId: normalizedFeintId,
      intent: resolvedIntent,
      scoreDelta: 0,
      hpDelta: 0,
      advancesMultiplier: false,
      productionGenerationEnabled: PRODUCTION_FEINT_GENERATION_ENABLED,
    });
    return deepFreeze({ event, snapshot: snapshot() });
  }

  function closeCombo({ comboId = activeCombo?.comboId, timestampMs, reason = "vol" } = {}) {
    requireActiveRound();
    const normalizedComboId = assertIdentifier(comboId, "comboId");
    if (!activeCombo || activeCombo.comboId !== normalizedComboId) {
      throw new Error("No matching Combo ID is active.");
    }
    acceptTimestamp(timestampMs);
    const event = closeActiveCombo(assertIdentifier(reason, "reason"), timestampMs);
    return deepFreeze({ event, snapshot: snapshot() });
  }

  /**
   * Neutral interruption for manual, background, or audio pauses. This closes
   * attack-scoring context without pretending a tracking failure occurred.
   * The caller owns pausing its clocks and suppressing anticipation input.
   */
  function cancelActiveAttack({ timestampMs, reason } = {}) {
    requireActiveRound();
    const normalizedReason = assertIdentifier(reason, "reason");
    acceptTimestamp(timestampMs);
    const cancelledThreatId = openThreat?.threatId ?? null;
    const cancelledComboId = activeCombo?.comboId ?? null;
    const comboEndEvent = closeActiveCombo(normalizedReason, timestampMs, {
      cancelOpenThreat: true,
    });
    // Preserve the invariant even when there was no active Combo ID.
    chainStep = 0;
    return deepFreeze({
      cancelled: cancelledThreatId !== null || cancelledComboId !== null,
      cancelledThreatId,
      cancelledComboId,
      comboEndEvent,
      scoreDelta: 0,
      hpDelta: 0,
      learningEligible: false,
      snapshot: snapshot(),
    });
  }

  function coachPauseForTracking({ timestampMs, reason, round = currentRound } = {}) {
    assertSessionActive();
    if (currentRound === null || round !== currentRound) {
      throw new Error("Coach Pause requires the active round.");
    }
    acceptTimestamp(timestampMs);
    const normalizedReason = assertIdentifier(reason, "reason");
    closeActiveCombo("coachPause", timestampMs, { cancelOpenThreat: true });
    coachPaused = true;
    anticipationEnabled = false;
    anticipationArmed = false;
    heldCommitmentId = null;
    const event = recordEvent(SCORING_EVENT_TYPES.TRACKING_PAUSE, {
      timestampMs,
      round,
      reason: normalizedReason,
      score,
      hp,
    });
    return deepFreeze({ event, snapshot: snapshot() });
  }

  function resumeAfterCoachPause({ timestampMs, round = currentRound } = {}) {
    assertSessionActive();
    if (!coachPaused || currentRound === null || round !== currentRound) {
      throw new Error("No matching Coach Pause is active.");
    }
    acceptTimestamp(timestampMs);
    coachPaused = false;
    anticipationEnabled = true;
    anticipationArmed = true;
    heldCommitmentId = null;
    const event = recordEvent(SCORING_EVENT_TYPES.TRACKING_RESUME, {
      timestampMs,
      round,
      freshAttackRequired: true,
    });
    return deepFreeze({ event, snapshot: snapshot() });
  }

  function endRound({ round = currentRound, timestampMs } = {}) {
    requireActiveRound();
    if (round !== currentRound) throw new RangeError("round must match the active round.");
    acceptTimestamp(timestampMs);
    closeActiveCombo("bell", timestampMs, { cancelOpenThreat: true });
    anticipationEnabled = false;
    anticipationArmed = false;
    heldCommitmentId = null;
    completedRounds += 1;
    const event = recordEvent(SCORING_EVENT_TYPES.ROUND_END, {
      timestampMs,
      round,
      roundScore: score - roundStartScore,
      damageTaken: roundStartHp - hp,
      anticipationErrors: roundAnticipationErrors,
      score,
      hp,
    });
    currentRound = null;
    return deepFreeze({ event, snapshot: snapshot() });
  }

  function endSession({ reason, timestampMs } = {}) {
    assertSessionActive();
    const normalizedReason = assertIdentifier(reason, "reason");
    if (!["completed", "quit"].includes(normalizedReason)) {
      throw new RangeError("reason must be completed or quit.");
    }
    acceptTimestamp(timestampMs);
    closeActiveCombo("sessionEnd", timestampMs, { cancelOpenThreat: true });
    anticipationEnabled = false;
    anticipationArmed = false;
    heldCommitmentId = null;
    result = determineChallengeResult({
      hp,
      completedRounds,
      scheduledRounds: roundCount,
      termination: normalizedReason,
    });
    currentRound = null;
    status = "ended";
    const event = recordEvent(SCORING_EVENT_TYPES.SESSION_END, {
      timestampMs,
      reason: normalizedReason,
      result,
      completedRounds,
      scheduledRounds: roundCount,
      finalHp: hp,
      finalScore: score,
      anticipationErrors: totalAnticipationErrors,
    });
    return deepFreeze({ event, snapshot: snapshot() });
  }

  return Object.freeze({
    beginRound,
    startCombo,
    openThreatWindow,
    openThreat: openThreatWindow,
    recordResponse,
    classifyResponse: recordResponse,
    recordAnticipation,
    rearmAnticipation,
    recordFeint,
    closeCombo,
    cancelActiveAttack,
    coachPause: coachPauseForTracking,
    coachPauseForTracking,
    resumeAfterCoachPause,
    endRound,
    endSession,
    getSnapshot: snapshot,
    getEvents() {
      return Object.freeze(events.slice());
    },
  });
}

export const createChallengeScorer = createScoringEngine;
