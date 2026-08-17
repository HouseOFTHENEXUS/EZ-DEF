/**
 * Challenge-scoped tactical memory for the Virtual Opponent Logic (VOL).
 *
 * This module deliberately knows nothing about timers, the DOM, scoring, or
 * boxing technique. It stores clear observations and exposes bounded weights
 * that a decision engine may use. UNCLEAR observations are neutral no-ops.
 */

export const EVIDENCE_QUALITIES = Object.freeze(["CLEAR", "UNCLEAR"]);
export const OBSERVATION_OUTCOMES = Object.freeze([
  "HIT",
  "MISS",
  "DEFENDED",
  "OBSERVED",
]);
export const MEMORY_CONFIDENCE = Object.freeze([
  "NONE",
  "NOTICED",
  "POSSIBLE",
  "ACTIONABLE",
]);
export const TACTICAL_DIRECTIVES = Object.freeze([
  "BASELINE",
  "EXPLOIT",
  "RETEST",
]);

const EVIDENCE_SET = new Set(EVIDENCE_QUALITIES);
const OUTCOME_SET = new Set(OBSERVATION_OUTCOMES);
const DIRECTIVE_SET = new Set(TACTICAL_DIRECTIVES);
const POSITIVE_OUTCOMES = new Set(["HIT", "OBSERVED"]);
const MISS_OUTCOMES = new Set(["MISS", "DEFENDED"]);

function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function assertPlainObject(value, name) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object.`);
  }
}

function normalizeToken(value, name, allowed) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${name} must be a non-empty string.`);
  }
  const token = value.trim().toUpperCase();
  if (allowed && !allowed.has(token)) {
    throw new RangeError(`Unknown ${name}: ${value}.`);
  }
  return token;
}

function normalizeKey(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${name} must be a non-empty string.`);
  }
  return value.trim();
}

function assertFiniteRange(value, name, minimum, maximum) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number.`);
  }
  if (value < minimum || value > maximum) {
    throw new RangeError(`${name} must be between ${minimum} and ${maximum}.`);
  }
}

/** Map clear observation count to the intentionally coarse memory threshold. */
export function confidenceForCount(count) {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError("count must be a non-negative integer.");
  }
  if (count === 0) return "NONE";
  if (count === 1) return "NOTICED";
  if (count === 2) return "POSSIBLE";
  return "ACTIONABLE";
}

/**
 * Create memory that is reset whenever a new challenge begins.
 *
 * `decay` is applied by accepted-observation age, so intervening evidence
 * naturally makes an old read less influential. Decisions use the same decay
 * to discourage immediate repeats without ever making a legal choice invalid.
 */
export function createSessionMemory({
  challengeId = "challenge-1",
  decay = 0.78,
  maxObservations = 64,
  recentDecisionWindow = 10,
  sequenceLength = 2,
  exploitCooldownDecisions = 2,
} = {}) {
  assertFiniteRange(decay, "decay", 0.1, 0.99);
  if (!Number.isInteger(maxObservations) || maxObservations < 3) {
    throw new RangeError("maxObservations must be an integer of at least 3.");
  }
  if (!Number.isInteger(recentDecisionWindow) || recentDecisionWindow < 2) {
    throw new RangeError("recentDecisionWindow must be an integer of at least 2.");
  }
  if (!Number.isInteger(sequenceLength) || sequenceLength < 2 || sequenceLength > 4) {
    throw new RangeError("sequenceLength must be an integer between 2 and 4.");
  }
  if (!Number.isInteger(exploitCooldownDecisions) || exploitCooldownDecisions < 0) {
    throw new RangeError("exploitCooldownDecisions must be a non-negative integer.");
  }

  let currentChallengeId = normalizeKey(challengeId, "challengeId");
  let observationSequence = 0;
  let decisionSequence = 0;
  let observations = [];
  let decisions = [];
  let tacticalStates = new Map();

  function clearForChallenge(nextChallengeId) {
    currentChallengeId = normalizeKey(nextChallengeId, "challengeId");
    observationSequence = 0;
    decisionSequence = 0;
    observations = [];
    decisions = [];
    tacticalStates = new Map();
    return currentChallengeId;
  }

  function weightedPattern(patternKey) {
    const key = normalizeKey(patternKey, "patternKey");
    const matching = observations.filter((entry) => entry.patternKey === key);
    const weightedOutcomes = Object.fromEntries(
      OBSERVATION_OUTCOMES.map((outcome) => [outcome, 0]),
    );
    let weightedSupport = 0;

    for (const entry of matching) {
      const age = observationSequence - entry.sequence;
      const weight = decay ** age;
      weightedSupport += weight;
      weightedOutcomes[entry.outcome] += weight;
    }

    const positiveWeight = [...POSITIVE_OUTCOMES]
      .reduce((sum, outcome) => sum + weightedOutcomes[outcome], 0);
    const missWeight = [...MISS_OUTCOMES]
      .reduce((sum, outcome) => sum + weightedOutcomes[outcome], 0);
    const dominantOutcome = matching.length
      ? OBSERVATION_OUTCOMES.reduce((best, outcome) => (
        weightedOutcomes[outcome] > weightedOutcomes[best] ? outcome : best
      ), OBSERVATION_OUTCOMES[0])
      : null;
    const latestWithExploit = [...matching]
      .reverse()
      .find((entry) => entry.exploitCode !== null);
    const latestWithResponse = [...matching]
      .reverse()
      .find((entry) => entry.responseKey !== null);

    return deepFreeze({
      patternKey: key,
      clearCount: matching.length,
      confidence: confidenceForCount(matching.length),
      weightedSupport,
      weightedOutcomes,
      positiveRate: weightedSupport ? positiveWeight / weightedSupport : 0,
      missRate: weightedSupport ? missWeight / weightedSupport : 0,
      dominantOutcome,
      exploitCode: latestWithExploit?.exploitCode ?? null,
      responseKey: latestWithResponse?.responseKey ?? null,
    });
  }

  function allPatternKeys() {
    return [...new Set(observations.map((entry) => entry.patternKey))];
  }

  function recordObservation(input = {}) {
    assertPlainObject(input, "observation");
    const evidence = normalizeToken(input.evidence, "evidence", EVIDENCE_SET);

    // Ambiguous sensing must not create confidence, devalue a decision, advance
    // tactical state, or otherwise act as evidence.
    if (evidence === "UNCLEAR") {
      return deepFreeze({ accepted: false, reason: "UNCLEAR" });
    }

    const patternKey = normalizeKey(input.patternKey, "patternKey");
    const outcome = normalizeToken(
      input.outcome ?? "OBSERVED",
      "outcome",
      OUTCOME_SET,
    );
    const decisionKey = input.decisionKey == null
      ? null
      : normalizeKey(input.decisionKey, "decisionKey");
    const responseKey = input.responseKey == null
      ? null
      : normalizeKey(input.responseKey, "responseKey");
    const exploitCode = input.exploitCode == null
      ? null
      : normalizeKey(input.exploitCode, "exploitCode");

    observationSequence += 1;
    const entry = deepFreeze({
      sequence: observationSequence,
      patternKey,
      outcome,
      decisionKey,
      responseKey,
      exploitCode,
    });
    observations.push(entry);
    if (observations.length > maxObservations) observations.shift();

    return deepFreeze({
      accepted: true,
      observation: entry,
      pattern: weightedPattern(patternKey),
    });
  }

  function recordDecision(input) {
    const decisionKey = typeof input === "string"
      ? normalizeKey(input, "decisionKey")
      : (() => {
        assertPlainObject(input, "decision");
        return normalizeKey(input.decisionKey, "decisionKey");
      })();

    decisionSequence += 1;
    decisions.push(deepFreeze({ sequence: decisionSequence, decisionKey }));
    if (decisions.length > recentDecisionWindow) decisions.shift();
    return decisionSequence;
  }

  function recentPenaltyFor(key) {
    let penalty = 0;
    for (let index = decisions.length - 1, age = 0; index >= 0; index -= 1, age += 1) {
      if (decisions[index].decisionKey === key) penalty += decay ** age;
    }
    return penalty;
  }

  function recentMissPenaltyFor(key) {
    let penalty = 0;
    for (const entry of observations) {
      if (entry.decisionKey !== key || !MISS_OUTCOMES.has(entry.outcome)) continue;
      penalty += decay ** (observationSequence - entry.sequence);
    }
    return penalty;
  }

  /**
   * A multiplier in (0, 1]. Recent use and clear miss/defense evidence both
   * devalue a choice; neither can ban it or create a deterministic rotation.
   */
  function getDecisionWeight(decisionKey) {
    const key = normalizeKey(decisionKey, "decisionKey");
    const repeatPenalty = recentPenaltyFor(key);
    const missPenalty = recentMissPenaltyFor(key);
    return 1 / (1 + 1.15 * repeatPenalty + 1.6 * missPenalty);
  }

  /** Return a multiplier in (0, 1] for appending a candidate to recent play. */
  function getSequenceWeight(candidateDecisionKey) {
    const candidate = normalizeKey(candidateDecisionKey, "candidateDecisionKey");
    const prefixLength = sequenceLength - 1;
    if (decisions.length < prefixLength) return 1;

    const candidateSequence = [
      ...decisions.slice(-prefixLength).map((entry) => entry.decisionKey),
      candidate,
    ];
    const historical = decisions.map((entry) => entry.decisionKey);
    let penalty = 0;
    for (let start = 0; start <= historical.length - sequenceLength; start += 1) {
      const sequence = historical.slice(start, start + sequenceLength);
      if (!sequence.every((key, index) => key === candidateSequence[index])) continue;
      const age = historical.length - (start + sequenceLength);
      penalty += decay ** age;
    }
    return 1 / (1 + 1.5 * penalty);
  }

  function rankPatterns({ minimumConfidence = "NOTICED" } = {}) {
    const minimumIndex = MEMORY_CONFIDENCE.indexOf(
      normalizeToken(minimumConfidence, "minimumConfidence", new Set(MEMORY_CONFIDENCE)),
    );
    return deepFreeze(
      allPatternKeys()
        .map(weightedPattern)
        .filter((pattern) => MEMORY_CONFIDENCE.indexOf(pattern.confidence) >= minimumIndex)
        .sort((left, right) => (
          right.weightedSupport * (right.positiveRate - right.missRate)
          - left.weightedSupport * (left.positiveRate - left.missRate)
        )),
    );
  }

  function getTacticalDirective(patternKey) {
    const key = normalizeKey(patternKey, "patternKey");
    const pattern = weightedPattern(key);
    const state = tacticalStates.get(key) ?? {
      phase: "LEARN",
      lastExploitDecision: Number.NEGATIVE_INFINITY,
    };

    if (state.phase === "RETEST") return "RETEST";
    const cooldownComplete = decisionSequence - state.lastExploitDecision
      >= exploitCooldownDecisions;
    const favorable = pattern.positiveRate > pattern.missRate;
    if (pattern.confidence === "ACTIONABLE" && favorable && cooldownComplete) {
      return "EXPLOIT";
    }
    return "BASELINE";
  }

  /** Explicitly advance the exploit -> retest -> learn cycle. */
  function markTacticalDirective(patternKey, directive) {
    const key = normalizeKey(patternKey, "patternKey");
    const normalizedDirective = normalizeToken(
      directive,
      "directive",
      DIRECTIVE_SET,
    );
    const current = tacticalStates.get(key) ?? {
      phase: "LEARN",
      lastExploitDecision: Number.NEGATIVE_INFINITY,
    };

    if (normalizedDirective === "EXPLOIT") {
      tacticalStates.set(key, {
        phase: "RETEST",
        lastExploitDecision: decisionSequence,
      });
    } else if (normalizedDirective === "RETEST") {
      tacticalStates.set(key, {
        phase: "LEARN",
        lastExploitDecision: current.lastExploitDecision,
      });
    }
    return getTacticalDirective(key);
  }

  function snapshot() {
    return deepFreeze({
      challengeId: currentChallengeId,
      acceptedObservationCount: observationSequence,
      decisionCount: decisionSequence,
      patterns: rankPatterns(),
      recentDecisions: decisions.map((entry) => entry.decisionKey),
    });
  }

  return Object.freeze({
    recordObservation,
    inspectPattern: weightedPattern,
    rankPatterns,
    recordDecision,
    getDecisionWeight,
    getSequenceWeight,
    getTacticalDirective,
    markTacticalDirective,
    snapshot,

    getChallengeId() {
      return currentChallengeId;
    },

    resetChallenge(nextChallengeId = currentChallengeId) {
      return clearForChallenge(nextChallengeId);
    },

    startChallenge(nextChallengeId) {
      return clearForChallenge(nextChallengeId);
    },
  });
}
