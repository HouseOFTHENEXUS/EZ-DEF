/**
 * Pure timing helpers for EZ-DIT.
 *
 * The module deliberately owns no timers. The UI/state machine decides when to
 * call it, which keeps pause, backgrounding, and teardown behavior explicit.
 * All time values are monotonic milliseconds (for example, performance.now()).
 */

export const DEFAULT_TIMING_CONFIG = Object.freeze({
  rounds: 3,
  roundDurationMs: 3 * 60 * 1000,
  restDurationMs: 60 * 1000,
  minCueIntervalMs: 2500,
  maxCueIntervalMs: 6000,
  recoveryLockoutMs: 1250,
  roundEndGuardMs: 1000,
});

const CONFIG_KEYS = Object.freeze(Object.keys(DEFAULT_TIMING_CONFIG));

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function addFiniteNumberError(errors, config, key, label) {
  if (!isFiniteNumber(config[key])) {
    errors[key] = `${label} must be a finite number.`;
    return true;
  }
  return false;
}

/**
 * Validate a partial timing configuration after merging it with the defaults.
 * Invalid input is never silently repaired.
 *
 * @returns {{valid: boolean, config: Readonly<object>|null,
 *   errors: Record<string, string>}}
 */
export function validateTimingConfig(input = {}) {
  const errors = {};

  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return {
      valid: false,
      config: null,
      errors: { config: "Timing configuration must be an object." },
    };
  }

  const merged = {};
  for (const key of CONFIG_KEYS) {
    merged[key] = Object.hasOwn(input, key)
      ? input[key]
      : DEFAULT_TIMING_CONFIG[key];
  }

  if (
    !addFiniteNumberError(errors, merged, "rounds", "Rounds") &&
    (!Number.isInteger(merged.rounds) || merged.rounds < 1 || merged.rounds > 12)
  ) {
    errors.rounds = "Rounds must be an integer from 1 through 12.";
  }

  if (
    !addFiniteNumberError(
      errors,
      merged,
      "roundDurationMs",
      "Round duration",
    ) &&
    merged.roundDurationMs <= 0
  ) {
    errors.roundDurationMs = "Round duration must be greater than zero.";
  }

  if (
    !addFiniteNumberError(
      errors,
      merged,
      "restDurationMs",
      "Rest duration",
    ) &&
    merged.restDurationMs < 0
  ) {
    errors.restDurationMs = "Rest duration cannot be negative.";
  }

  if (
    !addFiniteNumberError(
      errors,
      merged,
      "minCueIntervalMs",
      "Minimum cue interval",
    ) &&
    merged.minCueIntervalMs <= 0
  ) {
    errors.minCueIntervalMs = "Minimum cue interval must be greater than zero.";
  }

  addFiniteNumberError(
    errors,
    merged,
    "maxCueIntervalMs",
    "Maximum cue interval",
  );

  if (
    !("minCueIntervalMs" in errors) &&
    !("maxCueIntervalMs" in errors) &&
    merged.maxCueIntervalMs <= merged.minCueIntervalMs
  ) {
    errors.maxCueIntervalMs =
      "Maximum cue interval must be greater than the minimum cue interval.";
  }

  if (
    !addFiniteNumberError(
      errors,
      merged,
      "recoveryLockoutMs",
      "Recovery lockout",
    ) &&
    merged.recoveryLockoutMs < 0
  ) {
    errors.recoveryLockoutMs = "Recovery lockout cannot be negative.";
  }

  if (
    !("recoveryLockoutMs" in errors) &&
    !("minCueIntervalMs" in errors) &&
    merged.recoveryLockoutMs > merged.minCueIntervalMs
  ) {
    errors.recoveryLockoutMs =
      "Recovery lockout cannot exceed the minimum cue interval.";
  }

  if (
    !addFiniteNumberError(
      errors,
      merged,
      "roundEndGuardMs",
      "Round-end guard",
    ) &&
    merged.roundEndGuardMs < 0
  ) {
    errors.roundEndGuardMs = "Round-end guard cannot be negative.";
  }

  if (
    !("roundEndGuardMs" in errors) &&
    !("roundDurationMs" in errors) &&
    merged.roundEndGuardMs >= merged.roundDurationMs
  ) {
    errors.roundEndGuardMs =
      "Round-end guard must be shorter than the round duration.";
  }

  const valid = Object.keys(errors).length === 0;
  return {
    valid,
    config: valid ? Object.freeze(merged) : null,
    errors,
  };
}

/** Return a frozen, validated config or throw a RangeError with field errors. */
export function normalizeTimingConfig(input = {}) {
  const result = validateTimingConfig(input);
  if (result.valid) return result.config;

  const error = new RangeError(Object.values(result.errors).join(" "));
  error.errors = result.errors;
  throw error;
}

function assertFinite(value, name) {
  if (!isFiniteNumber(value)) {
    throw new TypeError(`${name} must be a finite number.`);
  }
}

function readRandom(rng) {
  const value = rng();
  if (!isFiniteNumber(value) || value < 0 || value >= 1) {
    throw new RangeError("rng() must return a finite number in [0, 1).");
  }
  return value;
}

/**
 * Build a dynamic cue-gap generator. Values are sampled only when next() is
 * called; no round schedule is precomputed. Recent values are kept apart and a
 * bounded farthest-point fallback prevents a pathological RNG from hanging.
 */
export function createIntervalGenerator({
  minMs,
  maxMs,
  rng = Math.random,
  historySize = 4,
  minSeparationRatio = 0.08,
  maxAttempts = 8,
} = {}) {
  assertFinite(minMs, "minMs");
  assertFinite(maxMs, "maxMs");
  if (minMs < 0) throw new RangeError("minMs cannot be negative.");
  if (maxMs <= minMs) {
    throw new RangeError("maxMs must be greater than minMs.");
  }
  if (typeof rng !== "function") throw new TypeError("rng must be a function.");
  if (!Number.isInteger(historySize) || historySize < 1) {
    throw new RangeError("historySize must be a positive integer.");
  }
  if (
    !isFiniteNumber(minSeparationRatio) ||
    minSeparationRatio < 0 ||
    minSeparationRatio > 0.5
  ) {
    throw new RangeError("minSeparationRatio must be between 0 and 0.5.");
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new RangeError("maxAttempts must be a positive integer.");
  }

  const range = maxMs - minMs;
  const minimumSeparation = range * minSeparationRatio;
  const history = [];
  let fallbackRotation = 0;

  function distanceFromRecent(candidate) {
    if (history.length === 0) return Infinity;
    return Math.min(...history.map((previous) => Math.abs(candidate - previous)));
  }

  function avoidsSimpleRhythm(candidate) {
    if (history.length < 2 || minimumSeparation === 0) return true;
    const previous = history.at(-1);
    const beforePrevious = history.at(-2);
    const previousStep = previous - beforePrevious;
    const nextStep = candidate - previous;

    // Reject a near-identical repeated step (for example 3, 4, 5 seconds).
    return Math.abs(nextStep - previousStep) >= minimumSeparation / 2;
  }

  function remember(value) {
    history.push(value);
    if (history.length > historySize) history.shift();
    return value;
  }

  function fallbackCandidate() {
    // Search a small, evenly distributed set. Rotating the starting position
    // prevents deterministic tie-breaking from creating an endpoint pattern.
    const slots = Math.max(17, historySize * 4 + 1);
    let bestCandidate = minMs;
    let bestScore = -1;

    for (let offset = 0; offset < slots; offset += 1) {
      const index = (offset + fallbackRotation) % slots;
      const candidate = minMs + (range * index) / (slots - 1);
      const rhythmPenalty = avoidsSimpleRhythm(candidate) ? 0 : minimumSeparation;
      const score = distanceFromRecent(candidate) - rhythmPenalty;
      if (score > bestScore) {
        bestScore = score;
        bestCandidate = candidate;
      }
    }

    fallbackRotation = (fallbackRotation + 5) % slots;
    return bestCandidate;
  }

  return Object.freeze({
    next() {
      if (history.length === 0) {
        return remember(minMs + readRandom(rng) * range);
      }

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const candidate = minMs + readRandom(rng) * range;
        if (
          distanceFromRecent(candidate) >= minimumSeparation &&
          avoidsSimpleRhythm(candidate)
        ) {
          return remember(candidate);
        }
      }

      return remember(fallbackCandidate());
    },

    reset() {
      history.length = 0;
      fallbackRotation = 0;
    },

    getHistory() {
      return history.slice();
    },
  });
}

/**
 * Decide whether a scheduled cue is safe to fire at `nowMs`.
 * Delayed browser callbacks are checked against the current round-end guard,
 * so a stale timeout cannot leak a cue into the bell/rest transition.
 */
export function isCueEligible({
  nowMs,
  scheduledCueAtMs,
  roundEndsAtMs,
  lastCueAtMs = null,
  recoveryLockoutMs = 0,
  endGuardMs = 1000,
} = {}) {
  assertFinite(nowMs, "nowMs");
  assertFinite(scheduledCueAtMs, "scheduledCueAtMs");
  assertFinite(roundEndsAtMs, "roundEndsAtMs");
  assertFinite(recoveryLockoutMs, "recoveryLockoutMs");
  assertFinite(endGuardMs, "endGuardMs");
  if (lastCueAtMs !== null) assertFinite(lastCueAtMs, "lastCueAtMs");
  if (recoveryLockoutMs < 0 || endGuardMs < 0) {
    throw new RangeError("Lockout and round-end guard cannot be negative.");
  }

  if (nowMs < scheduledCueAtMs) return false;
  if (nowMs >= roundEndsAtMs) return false;
  if (roundEndsAtMs - nowMs < endGuardMs) return false;
  if (lastCueAtMs !== null) {
    if (lastCueAtMs > nowMs) return false;
    if (nowMs - lastCueAtMs < recoveryLockoutMs) return false;
  }
  return true;
}

/**
 * Calculate summary data from cue timestamps captured when cues actually fire.
 * Cross-round gaps are intentionally excluded from interval statistics.
 */
export function calculateCueStats(cues) {
  if (!Array.isArray(cues)) throw new TypeError("cues must be an array.");

  const cuesPerRound = {};
  const intervalsMs = [];
  let previous = null;

  for (const cue of cues) {
    if (cue === null || typeof cue !== "object" || Array.isArray(cue)) {
      throw new TypeError("Each cue must be an object with round and atMs.");
    }
    if (!Number.isInteger(cue.round) || cue.round < 1) {
      throw new RangeError("Cue round must be a positive integer.");
    }
    assertFinite(cue.atMs, "Cue atMs");
    if (cue.atMs < 0) throw new RangeError("Cue atMs cannot be negative.");

    if (previous !== null) {
      if (cue.round < previous.round) {
        throw new RangeError("Cue rounds must be monotonic.");
      }
      if (cue.atMs <= previous.atMs) {
        throw new RangeError("Cue timestamps must be strictly monotonic.");
      }
      if (cue.round === previous.round) {
        intervalsMs.push(cue.atMs - previous.atMs);
      }
    }

    cuesPerRound[cue.round] = (cuesPerRound[cue.round] ?? 0) + 1;
    previous = cue;
  }

  const totalIntervalMs = intervalsMs.reduce((sum, interval) => sum + interval, 0);
  return Object.freeze({
    totalCues: cues.length,
    cuesPerRound: Object.freeze(cuesPerRound),
    intervalsMs: Object.freeze(intervalsMs),
    averageIntervalMs:
      intervalsMs.length === 0 ? null : totalIntervalMs / intervalsMs.length,
    shortestIntervalMs:
      intervalsMs.length === 0 ? null : Math.min(...intervalsMs),
    longestIntervalMs:
      intervalsMs.length === 0 ? null : Math.max(...intervalsMs),
  });
}

/** Format a non-negative millisecond countdown, rounding partial seconds up. */
export function formatDuration(ms) {
  assertFinite(ms, "ms");
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
