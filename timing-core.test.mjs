import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_TIMING_CONFIG,
  calculateCueStats,
  createIntervalGenerator,
  formatDuration,
  isCueEligible,
  normalizeTimingConfig,
  validateTimingConfig,
} from "./timing-core.js";

test("default timing config matches the Turtle Mode specification", () => {
  assert.deepEqual(DEFAULT_TIMING_CONFIG, {
    rounds: 3,
    roundDurationMs: 180_000,
    restDurationMs: 60_000,
    minCueIntervalMs: 2_500,
    maxCueIntervalMs: 6_000,
    recoveryLockoutMs: 1_250,
    roundEndGuardMs: 1_000,
  });
  assert.ok(Object.isFrozen(DEFAULT_TIMING_CONFIG));
});

test("validation merges partial input and returns a frozen config", () => {
  const result = validateTimingConfig({ rounds: 5, minCueIntervalMs: 2_200 });
  assert.equal(result.valid, true);
  assert.equal(result.config.rounds, 5);
  assert.equal(result.config.minCueIntervalMs, 2_200);
  assert.equal(result.config.maxCueIntervalMs, 6_000);
  assert.deepEqual(result.errors, {});
  assert.ok(Object.isFrozen(result.config));
});

test("validation reports bad limits without silently repairing them", () => {
  const result = validateTimingConfig({
    rounds: 0,
    roundDurationMs: 0,
    restDurationMs: -1,
    minCueIntervalMs: 6_000,
    maxCueIntervalMs: 2_500,
    recoveryLockoutMs: -10,
    roundEndGuardMs: -1,
  });

  assert.equal(result.valid, false);
  assert.equal(result.config, null);
  assert.deepEqual(Object.keys(result.errors).sort(), [
    "maxCueIntervalMs",
    "recoveryLockoutMs",
    "restDurationMs",
    "roundDurationMs",
    "roundEndGuardMs",
    "rounds",
  ]);
});

test("validation rejects non-finite values and impossible lockout/guard", () => {
  const nonFinite = validateTimingConfig({ minCueIntervalMs: Number.NaN });
  assert.equal(nonFinite.valid, false);
  assert.match(nonFinite.errors.minCueIntervalMs, /finite/);

  const impossible = validateTimingConfig({
    roundDurationMs: 1_000,
    roundEndGuardMs: 1_000,
    recoveryLockoutMs: 7_000,
  });
  assert.equal(impossible.valid, false);
  assert.ok(impossible.errors.roundEndGuardMs);
  assert.ok(impossible.errors.recoveryLockoutMs);

  const rhythmicLockout = validateTimingConfig({
    minCueIntervalMs: 1_000,
    maxCueIntervalMs: 6_000,
    recoveryLockoutMs: 1_001,
  });
  assert.equal(rhythmicLockout.valid, false);
  assert.match(rhythmicLockout.errors.recoveryLockoutMs, /minimum cue interval/);
});

test("normalization throws a useful field error map", () => {
  assert.throws(
    () => normalizeTimingConfig({ rounds: 1.5 }),
    (error) => {
      assert.ok(error instanceof RangeError);
      assert.ok(error.errors.rounds);
      return true;
    },
  );
});

test("interval generator stays inside its configured bounds", () => {
  let state = 0x12345678;
  const rng = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const generator = createIntervalGenerator({
    minMs: 2_500,
    maxMs: 6_000,
    rng,
  });

  const values = Array.from({ length: 500 }, () => generator.next());
  assert.ok(values.every((value) => value >= 2_500 && value <= 6_000));
  assert.ok(new Set(values.map(Math.round)).size > 100);
});

test("interval generator resists consecutive repeats from a pathological RNG", () => {
  const generator = createIntervalGenerator({
    minMs: 2_500,
    maxMs: 6_000,
    rng: () => 0.5,
    minSeparationRatio: 0.08,
  });

  const values = Array.from({ length: 12 }, () => generator.next());
  const requiredSeparation = (6_000 - 2_500) * 0.08;
  for (let index = 1; index < values.length; index += 1) {
    assert.notEqual(values[index], values[index - 1]);
    assert.ok(
      Math.abs(values[index] - values[index - 1]) >= requiredSeparation,
      `${values[index - 1]} and ${values[index]} were too similar`,
    );
  }
});

test("interval generator avoids an obvious equal-step rhythm", () => {
  const samples = [0.2, 0.4, 0.6, 0.85];
  let index = 0;
  const generator = createIntervalGenerator({
    minMs: 0,
    maxMs: 1_000,
    rng: () => samples[index++ % samples.length],
    maxAttempts: 4,
  });

  const first = generator.next();
  const second = generator.next();
  const third = generator.next();
  assert.equal(first, 200);
  assert.equal(second, 400);
  assert.notEqual(third, 600, "the repeated +200 ms step should be rejected");
});

test("interval generator reset removes anti-repeat history", () => {
  const generator = createIntervalGenerator({
    minMs: 100,
    maxMs: 200,
    rng: () => 0.25,
  });
  assert.equal(generator.next(), 125);
  generator.next();
  assert.ok(generator.getHistory().length > 1);
  generator.reset();
  assert.deepEqual(generator.getHistory(), []);
  assert.equal(generator.next(), 125);
});

test("cue eligibility enforces due time and recovery lockout", () => {
  const base = {
    scheduledCueAtMs: 5_000,
    roundEndsAtMs: 20_000,
    lastCueAtMs: 4_000,
    recoveryLockoutMs: 1_250,
    endGuardMs: 1_000,
  };
  assert.equal(isCueEligible({ ...base, nowMs: 4_999 }), false);
  assert.equal(isCueEligible({ ...base, nowMs: 5_000 }), false);
  assert.equal(isCueEligible({ ...base, nowMs: 5_249 }), false);
  assert.equal(isCueEligible({ ...base, nowMs: 5_250 }), true);
});

test("a delayed callback cannot fire a cue too near or after round end", () => {
  const base = {
    scheduledCueAtMs: 8_000,
    roundEndsAtMs: 10_000,
    lastCueAtMs: null,
    recoveryLockoutMs: 0,
    endGuardMs: 1_000,
  };
  assert.equal(isCueEligible({ ...base, nowMs: 9_000 }), true);
  assert.equal(isCueEligible({ ...base, nowMs: 9_001 }), false);
  assert.equal(isCueEligible({ ...base, nowMs: 10_000 }), false);
});

test("cue statistics use actual timestamps and exclude cross-round gaps", () => {
  const stats = calculateCueStats([
    { round: 1, atMs: 3_100 },
    { round: 1, atMs: 7_000 },
    { round: 1, atMs: 12_200 },
    { round: 2, atMs: 77_000 },
    { round: 2, atMs: 81_100 },
  ]);

  assert.equal(stats.totalCues, 5);
  assert.deepEqual(stats.cuesPerRound, { 1: 3, 2: 2 });
  assert.deepEqual(stats.intervalsMs, [3_900, 5_200, 4_100]);
  assert.equal(stats.averageIntervalMs, 4_400);
  assert.equal(stats.shortestIntervalMs, 3_900);
  assert.equal(stats.longestIntervalMs, 5_200);
  assert.ok(Object.isFrozen(stats));
});

test("cue statistics reject non-monotonic event data", () => {
  assert.throws(
    () =>
      calculateCueStats([
        { round: 1, atMs: 5_000 },
        { round: 1, atMs: 4_999 },
      ]),
    /strictly monotonic/,
  );
  assert.throws(
    () =>
      calculateCueStats([
        { round: 2, atMs: 5_000 },
        { round: 1, atMs: 6_000 },
      ]),
    /rounds must be monotonic/,
  );
});

test("cue statistics handle no measurable interval", () => {
  assert.deepEqual(calculateCueStats([]), {
    totalCues: 0,
    cuesPerRound: {},
    intervalsMs: [],
    averageIntervalMs: null,
    shortestIntervalMs: null,
    longestIntervalMs: null,
  });
});

test("duration formatting is countdown-safe", () => {
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(1), "0:01");
  assert.equal(formatDuration(60_000), "1:00");
  assert.equal(formatDuration(137_001), "2:18");
  assert.equal(formatDuration(3_661_000), "1:01:01");
  assert.equal(formatDuration(-500), "0:00");
});
