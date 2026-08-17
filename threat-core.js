/**
 * Pure threat-selection helpers for EZ-DIT Turtle Mode.
 *
 * This module deliberately owns no clocks, timers, audio, or DOM state. The
 * application decides when a cue is eligible to fire; this layer decides what
 * that eligible cue represents. Timestamps supplied to nextThreat() are the
 * actual monotonic timestamps captured by the application (performance.now()).
 */

export const STRIKE_FAMILIES = Object.freeze([
  "jab",
  "rearStraight",
  "hook",
]);

export const TARGET_LEVELS = Object.freeze(["head", "body"]);
export const HAND_ROLES = Object.freeze(["lead", "rear"]);
export const OPPONENT_STATES = Object.freeze([
  "read",
  "probe",
  "pressure",
  "reset",
]);
export const INTENSITY_IDS = Object.freeze([
  "technical",
  "standard",
  "pressure",
  "high",
]);

const STRIKE_SET = new Set(STRIKE_FAMILIES);
const TARGET_SET = new Set(TARGET_LEVELS);
const HAND_ROLE_SET = new Set(HAND_ROLES);
const STATE_SET = new Set(OPPONENT_STATES);

function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

/**
 * These profiles control threat selection, not clocks or cue eligibility.
 * They are shared across intensities; intensity separately changes the state
 * transition model and exposes a bounded spacing bias to the application.
 */
export const OPPONENT_THREAT_PROFILES = deepFreeze({
  read: {
    strikeFamily: { jab: 0.48, rearStraight: 0.28, hook: 0.24 },
    targetLevel: { head: 0.62, body: 0.38 },
    hookHandRole: { lead: 0.52, rear: 0.48 },
  },
  probe: {
    strikeFamily: { jab: 0.65, rearStraight: 0.2, hook: 0.15 },
    targetLevel: { head: 0.58, body: 0.42 },
    hookHandRole: { lead: 0.55, rear: 0.45 },
  },
  pressure: {
    strikeFamily: { jab: 0.32, rearStraight: 0.31, hook: 0.37 },
    targetLevel: { head: 0.5, body: 0.5 },
    hookHandRole: { lead: 0.48, rear: 0.52 },
  },
  reset: {
    strikeFamily: { jab: 0.5, rearStraight: 0.28, hook: 0.22 },
    targetLevel: { head: 0.55, body: 0.45 },
    hookHandRole: { lead: 0.52, rear: 0.48 },
  },
});

/**
 * Athlete-facing presets. Each maps to a valid timing-core configuration and
 * a nondeterministic opponent-state transition matrix. State timing scales are
 * applied only after the anti-rhythm generator produces a base interval.
 */
export const INTENSITY_PRESETS = deepFreeze({
  technical: {
    id: "technical",
    label: "TECHNICAL",
    timing: {
      minCueIntervalMs: 4_200,
      maxCueIntervalMs: 7_800,
      recoveryLockoutMs: 1_600,
      roundEndGuardMs: 1_000,
    },
    initialState: "read",
    stateTimingScale: { read: 1.12, probe: 1, pressure: 0.86, reset: 1.25 },
    transitions: {
      read: { read: 0.45, probe: 0.45, pressure: 0.03, reset: 0.07 },
      probe: { read: 0.25, probe: 0.48, pressure: 0.12, reset: 0.15 },
      pressure: { read: 0.18, probe: 0.37, pressure: 0.2, reset: 0.25 },
      reset: { read: 0.48, probe: 0.37, pressure: 0.03, reset: 0.12 },
    },
  },
  standard: {
    id: "standard",
    label: "STANDARD",
    timing: {
      minCueIntervalMs: 2_500,
      maxCueIntervalMs: 6_000,
      recoveryLockoutMs: 1_250,
      roundEndGuardMs: 1_000,
    },
    initialState: "read",
    stateTimingScale: { read: 1.12, probe: 0.98, pressure: 0.82, reset: 1.28 },
    transitions: {
      read: { read: 0.36, probe: 0.48, pressure: 0.08, reset: 0.08 },
      probe: { read: 0.18, probe: 0.42, pressure: 0.25, reset: 0.15 },
      pressure: { read: 0.1, probe: 0.25, pressure: 0.42, reset: 0.23 },
      reset: { read: 0.42, probe: 0.4, pressure: 0.06, reset: 0.12 },
    },
  },
  pressure: {
    id: "pressure",
    label: "PRESSURE",
    timing: {
      minCueIntervalMs: 1_900,
      maxCueIntervalMs: 4_600,
      recoveryLockoutMs: 1_050,
      roundEndGuardMs: 1_000,
    },
    initialState: "probe",
    stateTimingScale: { read: 1.1, probe: 0.96, pressure: 0.78, reset: 1.25 },
    transitions: {
      read: { read: 0.25, probe: 0.46, pressure: 0.2, reset: 0.09 },
      probe: { read: 0.1, probe: 0.34, pressure: 0.43, reset: 0.13 },
      pressure: { read: 0.06, probe: 0.23, pressure: 0.56, reset: 0.15 },
      reset: { read: 0.3, probe: 0.42, pressure: 0.18, reset: 0.1 },
    },
  },
  high: {
    id: "high",
    label: "HIGH",
    timing: {
      minCueIntervalMs: 1_500,
      maxCueIntervalMs: 3_600,
      recoveryLockoutMs: 900,
      roundEndGuardMs: 1_000,
    },
    initialState: "probe",
    stateTimingScale: { read: 1.08, probe: 0.94, pressure: 0.75, reset: 1.22 },
    transitions: {
      read: { read: 0.18, probe: 0.43, pressure: 0.31, reset: 0.08 },
      probe: { read: 0.06, probe: 0.28, pressure: 0.56, reset: 0.1 },
      pressure: { read: 0.04, probe: 0.16, pressure: 0.68, reset: 0.12 },
      reset: { read: 0.22, probe: 0.42, pressure: 0.27, reset: 0.09 },
    },
  },
});

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function assertFinite(value, name) {
  if (!isFiniteNumber(value)) {
    throw new TypeError(`${name} must be a finite number.`);
  }
}

function normalizeIntensityId(intensity) {
  if (typeof intensity !== "string") {
    throw new TypeError("intensity must be a string.");
  }
  const id = intensity.trim().toLowerCase();
  if (!Object.hasOwn(INTENSITY_PRESETS, id)) {
    throw new RangeError(`Unknown intensity: ${intensity}.`);
  }
  return id;
}

function assertState(state) {
  if (!STATE_SET.has(state)) {
    throw new RangeError(`Unknown opponent state: ${state}.`);
  }
}

function readRandom(rng) {
  const value = rng();
  if (!isFiniteNumber(value) || value < 0 || value >= 1) {
    throw new RangeError("rng() must return a finite number in [0, 1).");
  }
  return value;
}

function weightedChoice(domain, weights, randomValue) {
  let total = 0;
  for (const key of domain) {
    const weight = weights[key];
    if (!isFiniteNumber(weight) || weight < 0) {
      throw new RangeError(`Weight for ${key} must be a non-negative number.`);
    }
    total += weight;
  }
  if (total <= 0) throw new RangeError("At least one choice weight must be positive.");

  const target = randomValue * total;
  let cumulative = 0;
  for (const key of domain) {
    cumulative += weights[key];
    if (target < cumulative) return key;
  }
  return domain.at(-1);
}

/** Return the frozen preset definition for an intensity id (case-insensitive). */
export function getIntensityPreset(intensity = "standard") {
  return INTENSITY_PRESETS[normalizeIntensityId(intensity)];
}

/** Return the timing-core-compatible timing fragment for an intensity. */
export function getTimingConfigForIntensity(intensity = "standard") {
  return getIntensityPreset(intensity).timing;
}

/** Return the spacing multiplier associated with one opponent state. */
export function getOpponentStateTimingScale(
  intensity = "standard",
  state = "read",
) {
  assertState(state);
  return getIntensityPreset(intensity).stateTimingScale[state];
}

/**
 * Apply opponent-state spacing to a base interval emitted by timing-core.
 * Optional bounds let the developer/debug timing values remain authoritative.
 */
export function applyOpponentStateTimingBias(
  intervalMs,
  { intensity = "standard", state = "read", minMs, maxMs } = {},
) {
  assertFinite(intervalMs, "intervalMs");
  if (intervalMs < 0) throw new RangeError("intervalMs cannot be negative.");

  const preset = getIntensityPreset(intensity);
  assertState(state);
  const lowerBound = minMs ?? preset.timing.minCueIntervalMs;
  const upperBound = maxMs ?? preset.timing.maxCueIntervalMs;
  assertFinite(lowerBound, "minMs");
  assertFinite(upperBound, "maxMs");
  if (lowerBound < 0 || upperBound <= lowerBound) {
    throw new RangeError("maxMs must be greater than a non-negative minMs.");
  }

  const boundedBase = Math.min(upperBound, Math.max(lowerBound, intervalMs));
  const scale = preset.stateTimingScale[state];

  // Transform within the configured window instead of multiplying and then
  // pinning many samples to a boundary. This keeps the timing core's varied
  // output varied while still making READ/RESET roomier and PRESSURE tighter.
  if (scale >= 1) {
    return boundedBase + (upperBound - boundedBase) * (1 - 1 / scale);
  }
  return lowerBound + (boundedBase - lowerBound) * scale;
}

/** Create a reproducible 32-bit PRNG suitable for tests and recorded sessions. */
export function createSeededRng(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError("seed must be an unsigned 32-bit integer.");
  }
  let state = seed >>> 0;
  return function seededRandom() {
    state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

function resolveHandRole(strikeFamily, profile, handRoleRandom) {
  if (strikeFamily === "jab") return "lead";
  if (strikeFamily === "rearStraight") return "rear";
  return weightedChoice(HAND_ROLES, profile.hookHandRole, handRoleRandom);
}

/**
 * Create a stateful, RNG-injectable threat selector. Calling nextThreat() once
 * creates exactly one independent event; no combinations or future schedule
 * are precomputed.
 */
export function createThreatEngine({
  rng = Math.random,
  intensity = "standard",
  initialState,
} = {}) {
  if (typeof rng !== "function") throw new TypeError("rng must be a function.");

  let intensityId = normalizeIntensityId(intensity);
  let state = initialState ?? INTENSITY_PRESETS[intensityId].initialState;
  assertState(state);
  let sequence = 0;
  let lastTimestampMs = null;

  function nextThreat({ round, actualTimestampMs, atMs = actualTimestampMs } = {}) {
    if (!Number.isInteger(round) || round < 1) {
      throw new RangeError("round must be a positive integer.");
    }
    assertFinite(actualTimestampMs, "actualTimestampMs");
    if (actualTimestampMs < 0) {
      throw new RangeError("actualTimestampMs cannot be negative.");
    }
    assertFinite(atMs, "atMs");
    if (atMs < 0) throw new RangeError("atMs cannot be negative.");
    if (lastTimestampMs !== null && actualTimestampMs <= lastTimestampMs) {
      throw new RangeError("Threat timestamps must be strictly monotonic.");
    }

    const stateBefore = state;
    const preset = INTENSITY_PRESETS[intensityId];
    const profile = OPPONENT_THREAT_PROFILES[stateBefore];

    // Consume a stable four RNG samples per event. This makes seeded sessions
    // reproducible even when the selected family has a fixed hand role.
    const familyRandom = readRandom(rng);
    const levelRandom = readRandom(rng);
    const handRoleRandom = readRandom(rng);
    const transitionRandom = readRandom(rng);

    const strikeFamily = weightedChoice(
      STRIKE_FAMILIES,
      profile.strikeFamily,
      familyRandom,
    );
    const targetLevel = weightedChoice(
      TARGET_LEVELS,
      profile.targetLevel,
      levelRandom,
    );
    const handRole = resolveHandRole(
      strikeFamily,
      profile,
      handRoleRandom,
    );
    const nextState = weightedChoice(
      OPPONENT_STATES,
      preset.transitions[stateBefore],
      transitionRandom,
    );

    // Internal assertions make corrupted profile data fail close to its source.
    if (!STRIKE_SET.has(strikeFamily)) throw new Error("Invalid strike family selected.");
    if (!TARGET_SET.has(targetLevel)) throw new Error("Invalid target level selected.");
    if (!HAND_ROLE_SET.has(handRole)) throw new Error("Invalid hand role selected.");
    assertState(nextState);

    sequence += 1;
    state = nextState;
    lastTimestampMs = actualTimestampMs;

    return deepFreeze({
      id: `threat-${sequence}`,
      schemaVersion: 1,
      eventType: "threat",
      sequence,
      strikeFamily,
      targetLevel,
      handRole,
      round,
      actualTimestampMs,
      // Session-relative active time is separate from the monotonic browser
      // timestamp so pause/background time cannot contaminate statistics.
      atMs,
      opponentContext: {
        generatedBy: "opponentEngine",
        intensity: intensityId,
        state: stateBefore,
        nextState,
      },
      stanceContext: {
        athleteStance: "unspecified",
        opponentStance: "unspecified",
      },
    });
  }

  return Object.freeze({
    nextThreat,

    getState() {
      return state;
    },

    getIntensity() {
      return intensityId;
    },

    getSequence() {
      return sequence;
    },

    setIntensity(nextIntensity) {
      intensityId = normalizeIntensityId(nextIntensity);
      return intensityId;
    },

    reset(options = {}) {
      if (options === null || typeof options !== "object" || Array.isArray(options)) {
        throw new TypeError("reset options must be an object.");
      }
      if (Object.hasOwn(options, "intensity")) {
        intensityId = normalizeIntensityId(options.intensity);
      }
      state = options.initialState ?? INTENSITY_PRESETS[intensityId].initialState;
      assertState(state);
      sequence = 0;
      lastTimestampMs = null;
    },
  });
}
