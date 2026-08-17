/**
 * Pure Virtual Opponent Logic (VOL) decision engine.
 *
 * Timing eligibility, recovery lockout, damage application, and scoring remain
 * caller-owned. VOL creates one canonical threat at a time and will not choose
 * a live continuation until the previous threat has been observed or explicitly
 * closed as UNCLEAR.
 */

import { STRIKE_CODES, getStrikeDefinition } from "./defense-map.js";
import { createSessionMemory } from "./session-memory.js";

export const VOL_MODE_IDS = Object.freeze(["AMATEUR", "PRO", "CHAMPION"]);
export const VOL_STANCE_MODES = Object.freeze([
  "ORTHODOX",
  "SOUTHPAW",
  "MIX",
]);
export const THREAT_INTENTS = Object.freeze([
  "TEST",
  "ESTABLISH",
  "BREAK",
  "PRESSURE",
  "RESET",
  "LURE",
]);
export const VOL_MAX_HP = 20;
export const PRODUCTION_FEINTS_ENABLED = false;

const PRODUCTION_THREAT_INTENTS = Object.freeze([
  "TEST",
  "ESTABLISH",
  "BREAK",
  "PRESSURE",
  "RESET",
]);

const MODE_SET = new Set(VOL_MODE_IDS);
const STANCE_SET = new Set(VOL_STANCE_MODES);
const INTENT_SET = new Set(THREAT_INTENTS);
const STRIKE_CODE_SET = new Set(STRIKE_CODES);
const RESOLVED_STANCES = Object.freeze(["orthodox", "southpaw"]);

function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

/**
 * Difficulty never changes HP or timing. It changes decision intent,
 * response sensitivity, tactical influence, and maximum live branch depth.
 */
export const VOL_MODE_CONFIGS = deepFreeze({
  AMATEUR: {
    id: "AMATEUR",
    label: "Amateur",
    maxHp: VOL_MAX_HP,
    maxBranchDepth: 2,
    continueBranchChance: 0.16,
    branchContinuationDecay: 0.7,
    clearHitContinuationBoost: 0.04,
    clearDefenseContinuationPenalty: 0.05,
    exploitMultiplier: 1.45,
    mixSwitchChance: 0.32,
    minStanceInteractions: 4,
    intentWeights: {
      TEST: 0.34,
      ESTABLISH: 0.3,
      BREAK: 0.08,
      PRESSURE: 0.07,
      RESET: 0.18,
      LURE: 0,
    },
  },
  PRO: {
    id: "PRO",
    label: "Pro",
    maxHp: VOL_MAX_HP,
    maxBranchDepth: 3,
    continueBranchChance: 0.44,
    branchContinuationDecay: 0.72,
    clearHitContinuationBoost: 0.12,
    clearDefenseContinuationPenalty: 0.12,
    exploitMultiplier: 2.35,
    mixSwitchChance: 0.4,
    minStanceInteractions: 3,
    intentWeights: {
      TEST: 0.23,
      ESTABLISH: 0.25,
      BREAK: 0.16,
      PRESSURE: 0.15,
      RESET: 0.14,
      LURE: 0,
    },
  },
  CHAMPION: {
    id: "CHAMPION",
    label: "Champion",
    maxHp: VOL_MAX_HP,
    maxBranchDepth: 4,
    continueBranchChance: 0.62,
    branchContinuationDecay: 0.65,
    clearHitContinuationBoost: 0.16,
    clearDefenseContinuationPenalty: 0.1,
    exploitMultiplier: 3.35,
    mixSwitchChance: 0.46,
    minStanceInteractions: 3,
    intentWeights: {
      TEST: 0.16,
      ESTABLISH: 0.2,
      BREAK: 0.22,
      PRESSURE: 0.21,
      RESET: 0.12,
      LURE: 0,
    },
  },
});

function normalizeEnum(value, name, allowed) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${name} must be a non-empty string.`);
  }
  const normalized = value.trim().toUpperCase();
  if (!allowed.has(normalized)) {
    throw new RangeError(`Unknown ${name}: ${value}.`);
  }
  return normalized;
}

function normalizeKey(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${name} must be a non-empty string.`);
  }
  return value.trim();
}

function assertFiniteNonNegative(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number.`);
  }
  if (value < 0) throw new RangeError(`${name} cannot be negative.`);
}

function readRandom(rng) {
  const value = rng();
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value >= 1) {
    throw new RangeError("rng() must return a finite number in [0, 1).");
  }
  return value;
}

function weightedChoice(domain, weightFor, rng) {
  const weights = domain.map((item) => {
    const weight = weightFor(item);
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) {
      throw new RangeError(`Invalid weight for ${item}.`);
    }
    return weight;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0) throw new RangeError("At least one decision weight must be positive.");
  const target = readRandom(rng) * total;
  let cumulative = 0;
  for (let index = 0; index < domain.length; index += 1) {
    cumulative += weights[index];
    if (target < cumulative) return domain[index];
  }
  return domain.at(-1);
}

/** A dependency-free, reproducible RNG for tests and challenge replay. */
export function createSeededVolRng(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError("seed must be an unsigned 32-bit integer.");
  }
  let state = seed >>> 0;
  return function seededVolRandom() {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

export function getVolModeConfig(mode = "AMATEUR") {
  return VOL_MODE_CONFIGS[normalizeEnum(mode, "VOL mode", MODE_SET)];
}

function validateMemory(memory) {
  const methods = [
    "startChallenge",
    "recordObservation",
    "recordDecision",
    "getDecisionWeight",
    "getSequenceWeight",
    "rankPatterns",
    "getTacticalDirective",
    "markTacticalDirective",
    "snapshot",
  ];
  if (!memory || methods.some((method) => typeof memory[method] !== "function")) {
    throw new TypeError("memory must implement the session-memory interface.");
  }
}

function definitionNumber(definition) {
  const number = Number(definition.number);
  return Number.isInteger(number) ? number : Number.parseInt(definition.code, 10);
}

function definitionFamily(definition) {
  return String(definition.strikeFamily ?? definition.family ?? "").toLowerCase();
}

function intentStrikeFactor(intent, definition) {
  const number = definitionNumber(definition);
  const family = definitionFamily(definition);
  const targetLevel = String(definition.targetLevel ?? "").toLowerCase();

  if (intent === "TEST") {
    if (number === 1) return 2.1;
    if (number === 2) return 1.45;
    return 0.78;
  }
  if (intent === "ESTABLISH") {
    return number <= 2 ? 1.45 : 1;
  }
  if (intent === "BREAK") {
    const compactStrike = family.includes("hook") || family.includes("uppercut") || number >= 3;
    return (compactStrike ? 1.45 : 0.82) * (targetLevel === "body" ? 1.16 : 1);
  }
  if (intent === "PRESSURE") return number === 1 ? 1.15 : 1.08;
  if (intent === "RESET") return number === 1 ? 1.85 : number === 2 ? 1.25 : 0.72;
  if (intent === "LURE") return targetLevel === "body" ? 1.18 : 1;
  return 1;
}

function resolveObservation(input) {
  const rawOutcome = input.outcome == null
    ? ""
    : String(input.outcome).trim().toUpperCase();
  let evidence;
  if (input.evidence != null) {
    evidence = normalizeEnum(input.evidence, "evidence", new Set(["CLEAR", "UNCLEAR"]));
  } else if (input.clear === false) {
    evidence = "UNCLEAR";
  } else if (input.clear === true || ["CORRECT", "WRONG", "HIT", "MISS", "DEFENDED", "OBSERVED"].includes(rawOutcome)) {
    evidence = "CLEAR";
  } else {
    evidence = "UNCLEAR";
  }

  if (rawOutcome === "UNCLEAR") evidence = "UNCLEAR";
  if (evidence === "UNCLEAR") {
    return deepFreeze({ evidence: "UNCLEAR", memoryOutcome: null });
  }

  const mapped = {
    WRONG: "HIT",
    HIT: "HIT",
    CORRECT: "DEFENDED",
    DEFENDED: "DEFENDED",
    MISS: "MISS",
    OBSERVED: "OBSERVED",
  }[rawOutcome || "OBSERVED"];
  if (!mapped) throw new RangeError(`Unknown response outcome: ${input.outcome}.`);
  return deepFreeze({ evidence: "CLEAR", memoryOutcome: mapped });
}

/**
 * Create one challenge-scoped VOL engine.
 *
 * `prepareThreat()` may be used to resolve and display MIX stance before cue
 * onset. Its strike identity is private staging data and must not be leaked by
 * the caller. `commitPreparedThreat()` captures the real cue timestamp.
 * `nextThreat()` remains the one-step composition of those two operations.
 */
export function createVolEngine({
  mode = "AMATEUR",
  stance = "ORTHODOX",
  challengeId = "challenge-1",
  rng = Math.random,
  memory = createSessionMemory({ challengeId }),
} = {}) {
  if (typeof rng !== "function") throw new TypeError("rng must be a function.");
  validateMemory(memory);

  let modeId = normalizeEnum(mode, "VOL mode", MODE_SET);
  let stanceMode = normalizeEnum(stance, "stance mode", STANCE_SET);
  let currentChallengeId = normalizeKey(challengeId, "challengeId");
  let config = VOL_MODE_CONFIGS[modeId];
  let resolvedStance = stanceMode === "MIX"
    ? RESOLVED_STANCES[Math.floor(readRandom(rng) * RESOLVED_STANCES.length)]
    : stanceMode.toLowerCase();
  let stanceInteractions = 0;
  let sequence = 0;
  let branchCounter = 0;
  let branchDepth = 0;
  let preparationCounter = 0;
  let preparedDecision = null;
  let pendingThreat = null;
  let lastObservation = null;
  let lastTimestampMs = null;
  memory.startChallenge(currentChallengeId);

  function selectMemoryTactic() {
    const actionable = memory.rankPatterns({ minimumConfidence: "ACTIONABLE" })
      .filter((pattern) => pattern.positiveRate > pattern.missRate);
    for (const pattern of actionable) {
      const directive = memory.getTacticalDirective(pattern.patternKey);
      if (directive !== "BASELINE") return { pattern, directive };
    }
    return { pattern: null, directive: "BASELINE" };
  }

  function selectIntent(directive) {
    if (directive === "EXPLOIT") {
      return weightedChoice(["BREAK", "PRESSURE"], (intent) => (
        intent === "BREAK" ? 0.58 : 0.42
      ), rng);
    }
    if (directive === "RETEST") {
      return "TEST";
    }
    return weightedChoice(
      PRODUCTION_THREAT_INTENTS,
      (intent) => config.intentWeights[intent],
      rng,
    );
  }

  function continuationChance() {
    // Each additional live decision is less likely than the prior one. This
    // keeps Champion naturally active across one-to-three threats while making
    // a fourth possible but uncommon; lower modes taper sooner.
    let chance = config.continueBranchChance
      * config.branchContinuationDecay ** Math.max(0, branchDepth - 1);
    if (lastObservation?.evidence === "CLEAR") {
      if (lastObservation.memoryOutcome === "HIT") {
        chance += config.clearHitContinuationBoost / Math.max(1, branchDepth);
      } else if (["MISS", "DEFENDED"].includes(lastObservation.memoryOutcome)) {
        chance -= config.clearDefenseContinuationPenalty;
      }
    }
    return Math.max(0, Math.min(0.9, chance));
  }

  function resolveBranch(intent) {
    const firstThreat = sequence === 0;
    const depthAvailable = branchDepth > 0 && branchDepth < config.maxBranchDepth;
    const continueLiveBranch = !firstThreat
      && intent !== "RESET"
      && depthAvailable
      && readRandom(rng) < continuationChance();

    if (!continueLiveBranch) {
      branchCounter += 1;
      branchDepth = 1;
      return true;
    }
    branchDepth += 1;
    return false;
  }

  function maybeSwitchMixedStance(internalResetBefore) {
    if (
      stanceMode !== "MIX"
      || !internalResetBefore
      || stanceInteractions < config.minStanceInteractions
    ) {
      return false;
    }
    if (readRandom(rng) >= config.mixSwitchChance) return false;
    resolvedStance = resolvedStance === "orthodox" ? "southpaw" : "orthodox";
    stanceInteractions = 0;
    return true;
  }

  function selectStrikeCode(intent, tactic) {
    const exploitCode = tactic.pattern?.exploitCode;
    return weightedChoice(STRIKE_CODES, (code) => {
      const definition = getStrikeDefinition(code);
      if (!definition) throw new Error(`Missing canonical definition for ${code}.`);
      let weight = intentStrikeFactor(intent, definition);
      weight *= memory.getDecisionWeight(code);
      weight *= memory.getSequenceWeight(code);
      if (exploitCode === code) {
        weight *= tactic.directive === "EXPLOIT"
          ? config.exploitMultiplier
          : 1.55;
      }
      return weight;
    }, rng);
  }

  function validateCommitTime(actualTimestampMs, atMs) {
    assertFiniteNonNegative(actualTimestampMs, "actualTimestampMs");
    assertFiniteNonNegative(atMs, "atMs");
    if (lastTimestampMs !== null && actualTimestampMs <= lastTimestampMs) {
      throw new RangeError("Threat timestamps must be strictly monotonic.");
    }
  }

  function restorePreparedRollback(rollback) {
    branchCounter = rollback.branchCounter;
    branchDepth = rollback.branchDepth;
    resolvedStance = rollback.resolvedStance;
    stanceInteractions = rollback.stanceInteractions;
  }

  function prepareThreat({ round } = {}) {
    if (pendingThreat) {
      throw new Error("Observe or close the pending threat before preparing another.");
    }
    if (preparedDecision) {
      throw new Error("Commit or cancel the prepared threat before preparing another.");
    }
    if (!Number.isInteger(round) || round < 1) {
      throw new RangeError("round must be a positive integer.");
    }

    const rollback = {
      branchCounter,
      branchDepth,
      resolvedStance,
      stanceInteractions,
    };
    try {
      const tactic = selectMemoryTactic();
      const intent = selectIntent(tactic.directive);
      if (!INTENT_SET.has(intent)) throw new Error("VOL selected an invalid intent.");
      const internalResetBefore = resolveBranch(intent);
      const interactionsInPreviousStance = stanceInteractions;
      const stanceSwitched = maybeSwitchMixedStance(internalResetBefore);
      const code = selectStrikeCode(intent, tactic);
      const definition = getStrikeDefinition(code);
      if (!definition || !STRIKE_CODE_SET.has(code)) {
        throw new Error(`VOL selected an invalid canonical strike: ${code}.`);
      }

      preparationCounter += 1;
      const prepared = deepFreeze({
        id: `vol-prepared-${preparationCounter}`,
        preparationId: `vol-prepared-${preparationCounter}`,
        schemaVersion: 1,
        eventType: "VOL_PREPARED_THREAT",
        sequence: sequence + 1,
        code,
        number: definition.number,
        strikeFamily: definition.strikeFamily ?? definition.family,
        targetLevel: definition.targetLevel,
        handRole: definition.handRole,
        damage: definition.damage,
        intent,
        isFeint: false,
        round,
        opponentContext: {
          generatedBy: "VOL",
          challengeId: currentChallengeId,
          mode: modeId,
          maxHp: config.maxHp,
          branchId: `${currentChallengeId}:branch-${branchCounter}`,
          branchDepth,
          maxBranchDepth: config.maxBranchDepth,
          internalResetBefore,
          tacticalDirective: tactic.directive,
          memoryPatternKey: tactic.pattern?.patternKey ?? null,
        },
        stanceContext: {
          stanceMode,
          volStance: resolvedStance,
          switchedAtReset: stanceSwitched,
          interactionsInPreviousStance,
        },
      });
      preparedDecision = { prepared, rollback };
      return prepared;
    } catch (error) {
      restorePreparedRollback(rollback);
      throw error;
    }
  }

  function commitPreparedThreat({ actualTimestampMs, atMs = actualTimestampMs } = {}) {
    if (!preparedDecision) throw new Error("There is no prepared threat to commit.");
    if (pendingThreat) {
      throw new Error("Observe or close the pending threat before committing another.");
    }
    validateCommitTime(actualTimestampMs, atMs);

    const { prepared } = preparedDecision;
    sequence += 1;
    stanceInteractions += 1;
    memory.recordDecision(prepared.code);
    if (
      prepared.opponentContext.memoryPatternKey
      && prepared.opponentContext.tacticalDirective !== "BASELINE"
    ) {
      memory.markTacticalDirective(
        prepared.opponentContext.memoryPatternKey,
        prepared.opponentContext.tacticalDirective,
      );
    }
    lastTimestampMs = actualTimestampMs;

    pendingThreat = deepFreeze({
      id: `vol-threat-${sequence}`,
      preparationId: prepared.preparationId,
      schemaVersion: 1,
      eventType: "VOL_THREAT",
      sequence,
      code: prepared.code,
      number: prepared.number,
      strikeFamily: prepared.strikeFamily,
      targetLevel: prepared.targetLevel,
      handRole: prepared.handRole,
      damage: prepared.damage,
      intent: prepared.intent,
      isFeint: prepared.isFeint,
      round: prepared.round,
      actualTimestampMs,
      atMs,
      opponentContext: prepared.opponentContext,
      stanceContext: prepared.stanceContext,
    });
    preparedDecision = null;
    return pendingThreat;
  }

  function cancelPreparedThreat() {
    if (!preparedDecision) throw new Error("There is no prepared threat to cancel.");
    const { prepared, rollback } = preparedDecision;
    restorePreparedRollback(rollback);
    preparedDecision = null;
    return deepFreeze({
      cancelled: true,
      preparationId: prepared.preparationId,
      challengeId: currentChallengeId,
    });
  }

  function nextThreat({ round, actualTimestampMs, atMs = actualTimestampMs } = {}) {
    // Validate timestamps before consuming RNG or staging branch/stance state.
    validateCommitTime(actualTimestampMs, atMs);
    prepareThreat({ round });
    return commitPreparedThreat({ actualTimestampMs, atMs });
  }

  function observeResponse(input = {}) {
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      throw new TypeError("observation must be an object.");
    }
    if (!pendingThreat) {
      if (preparedDecision) {
        throw new Error("Commit the prepared threat before observing a response.");
      }
      throw new Error("There is no pending threat to observe.");
    }
    const threatId = normalizeKey(input.threatId, "threatId");
    if (threatId !== pendingThreat.id) {
      throw new RangeError(`Observation does not match pending threat ${pendingThreat.id}.`);
    }

    const resolved = resolveObservation(input);
    let memoryResult;
    if (resolved.evidence === "UNCLEAR") {
      memoryResult = memory.recordObservation({ evidence: "UNCLEAR" });
    } else {
      const responseKey = input.responseClass == null
        ? null
        : normalizeKey(String(input.responseClass).toLowerCase(), "responseClass");
      const patternKey = input.patternKey == null
        ? responseKey
          ? `response:${responseKey}`
          : `threat:${pendingThreat.code}`
        : normalizeKey(input.patternKey, "patternKey");
      const exploitCode = input.exploitCode == null
        ? resolved.memoryOutcome === "HIT" ? pendingThreat.code : null
        : normalizeKey(input.exploitCode, "exploitCode").toUpperCase();
      if (exploitCode !== null && !STRIKE_CODE_SET.has(exploitCode)) {
        throw new RangeError(`Unknown exploitCode: ${exploitCode}.`);
      }
      memoryResult = memory.recordObservation({
        evidence: "CLEAR",
        patternKey,
        outcome: resolved.memoryOutcome,
        decisionKey: pendingThreat.code,
        responseKey,
        exploitCode,
      });
    }

    lastObservation = deepFreeze({
      threatId,
      evidence: resolved.evidence,
      memoryOutcome: resolved.memoryOutcome,
    });
    pendingThreat = null;
    return deepFreeze({
      acceptedAsEvidence: memoryResult.accepted,
      observation: lastObservation,
      memory: memoryResult,
    });
  }

  function resetChallenge({
    challengeId: nextChallengeId = currentChallengeId,
    mode: nextMode = modeId,
    stance: nextStance = stanceMode,
  } = {}) {
    currentChallengeId = normalizeKey(nextChallengeId, "challengeId");
    modeId = normalizeEnum(nextMode, "VOL mode", MODE_SET);
    stanceMode = normalizeEnum(nextStance, "stance mode", STANCE_SET);
    config = VOL_MODE_CONFIGS[modeId];
    resolvedStance = stanceMode === "MIX"
      ? RESOLVED_STANCES[Math.floor(readRandom(rng) * RESOLVED_STANCES.length)]
      : stanceMode.toLowerCase();
    stanceInteractions = 0;
    sequence = 0;
    branchCounter = 0;
    branchDepth = 0;
    preparationCounter = 0;
    preparedDecision = null;
    pendingThreat = null;
    lastObservation = null;
    lastTimestampMs = null;
    memory.startChallenge(currentChallengeId);
    return getSnapshot();
  }

  function getSnapshot() {
    return deepFreeze({
      challengeId: currentChallengeId,
      mode: modeId,
      maxHp: config.maxHp,
      stanceMode,
      volStance: resolvedStance,
      stanceInteractions,
      sequence,
      branchDepth,
      preparedThreatId: preparedDecision?.prepared.id ?? null,
      pendingThreatId: pendingThreat?.id ?? null,
      lastObservation,
      memory: memory.snapshot(),
    });
  }

  return Object.freeze({
    prepareThreat,
    commitPreparedThreat,
    cancelPreparedThreat,
    nextThreat,
    observeResponse,

    closeThreatAsUnclear(threatId) {
      return observeResponse({ threatId, evidence: "UNCLEAR", outcome: "UNCLEAR" });
    },

    getPendingThreat() {
      return pendingThreat;
    },

    getPreparedThreat() {
      return preparedDecision?.prepared ?? null;
    },

    getSnapshot,
    getMemorySnapshot() {
      return memory.snapshot();
    },
    resetChallenge,
  });
}
