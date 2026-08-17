import test from "node:test";
import assert from "node:assert/strict";

import { isCueEligible, validateTimingConfig } from "./timing-core.js";
import {
  HAND_ROLES,
  INTENSITY_IDS,
  INTENSITY_PRESETS,
  OPPONENT_STATES,
  STRIKE_FAMILIES,
  TARGET_LEVELS,
  applyOpponentStateTimingBias,
  createSeededRng,
  createThreatEngine,
  getIntensityPreset,
  getOpponentStateTimingScale,
  getTimingConfigForIntensity,
} from "./threat-core.js";

test("threat vocabulary uses semantic domains", () => {
  assert.deepEqual(STRIKE_FAMILIES, ["jab", "rearStraight", "hook"]);
  assert.deepEqual(TARGET_LEVELS, ["head", "body"]);
  assert.deepEqual(HAND_ROLES, ["lead", "rear"]);
  assert.deepEqual(OPPONENT_STATES, ["read", "probe", "pressure", "reset"]);
  assert.ok([
    STRIKE_FAMILIES,
    TARGET_LEVELS,
    HAND_ROLES,
    OPPONENT_STATES,
  ].every(Object.isFrozen));
});

test("every intensity preset maps to a valid timing-core configuration", () => {
  assert.deepEqual(Object.keys(INTENSITY_PRESETS), INTENSITY_IDS);

  for (const intensity of INTENSITY_IDS) {
    const preset = getIntensityPreset(intensity.toUpperCase());
    const validation = validateTimingConfig(preset.timing);
    assert.equal(validation.valid, true, `${intensity}: ${JSON.stringify(validation.errors)}`);
    assert.equal(getTimingConfigForIntensity(intensity), preset.timing);
    assert.ok(Object.isFrozen(preset));
    assert.ok(Object.isFrozen(preset.timing));

    for (const state of OPPONENT_STATES) {
      const row = preset.transitions[state];
      assert.deepEqual(Object.keys(row), OPPONENT_STATES);
      assert.ok(Object.values(row).every((weight) => weight >= 0));
      assert.ok(Math.abs(Object.values(row).reduce((sum, value) => sum + value, 0) - 1) < 1e-12);
      assert.ok(getOpponentStateTimingScale(intensity, state) > 0);
    }
  }

  assert.ok(
    getTimingConfigForIntensity("technical").minCueIntervalMs >
      getTimingConfigForIntensity("standard").minCueIntervalMs,
  );
  assert.ok(
    getTimingConfigForIntensity("standard").minCueIntervalMs >
      getTimingConfigForIntensity("pressure").minCueIntervalMs,
  );
  assert.ok(
    getTimingConfigForIntensity("pressure").minCueIntervalMs >
      getTimingConfigForIntensity("high").minCueIntervalMs,
  );
});

test("opponent-state timing bias preserves configured bounds", () => {
  const read = applyOpponentStateTimingBias(4_000, {
    intensity: "standard",
    state: "read",
  });
  const pressure = applyOpponentStateTimingBias(4_000, {
    intensity: "standard",
    state: "pressure",
  });
  assert.ok(read > pressure);

  assert.equal(
    applyOpponentStateTimingBias(10_000, {
      intensity: "standard",
      state: "reset",
    }),
    6_000,
  );
  assert.equal(
    applyOpponentStateTimingBias(1_000, {
      intensity: "standard",
      state: "pressure",
      minMs: 2_000,
      maxMs: 5_000,
    }),
    2_000,
  );
});

test("generated threats are structured, valid, frozen ground-truth events", () => {
  const engine = createThreatEngine({
    rng: createSeededRng(0x5eed_1234),
    intensity: "standard",
  });
  const families = new Set();
  const levels = new Set();
  const roles = new Set();
  const states = new Set();

  for (let index = 0; index < 500; index += 1) {
    const event = engine.nextThreat({
      round: Math.floor(index / 100) + 1,
      actualTimestampMs: (index + 1) * 2_000,
      atMs: (index + 1) * 1_750,
    });
    families.add(event.strikeFamily);
    levels.add(event.targetLevel);
    roles.add(event.handRole);
    states.add(event.opponentContext.state);
    states.add(event.opponentContext.nextState);

    assert.equal(event.eventType, "threat");
    assert.ok(STRIKE_FAMILIES.includes(event.strikeFamily));
    assert.ok(TARGET_LEVELS.includes(event.targetLevel));
    assert.ok(HAND_ROLES.includes(event.handRole));
    assert.ok(OPPONENT_STATES.includes(event.opponentContext.state));
    assert.ok(OPPONENT_STATES.includes(event.opponentContext.nextState));
    assert.equal(event.id, `threat-${index + 1}`);
    assert.equal(event.schemaVersion, 1);
    assert.equal(event.actualTimestampMs, (index + 1) * 2_000);
    assert.equal(event.atMs, (index + 1) * 1_750);
    assert.equal(event.opponentContext.generatedBy, "opponentEngine");
    assert.equal(event.stanceContext.athleteStance, "unspecified");
    assert.equal(event.stanceContext.opponentStance, "unspecified");
    assert.ok(Object.isFrozen(event));
    assert.ok(Object.isFrozen(event.opponentContext));
    assert.ok(Object.isFrozen(event.stanceContext));

    if (event.strikeFamily === "jab") assert.equal(event.handRole, "lead");
    if (event.strikeFamily === "rearStraight") assert.equal(event.handRole, "rear");
  }

  assert.deepEqual([...families].sort(), [...STRIKE_FAMILIES].sort());
  assert.deepEqual([...levels].sort(), [...TARGET_LEVELS].sort());
  assert.deepEqual([...roles].sort(), [...HAND_ROLES].sort());
  assert.deepEqual([...states].sort(), [...OPPONENT_STATES].sort());
});

test("seeded RNG reproduces the same selections and transitions", () => {
  const first = createThreatEngine({
    rng: createSeededRng(42),
    intensity: "pressure",
  });
  const second = createThreatEngine({
    rng: createSeededRng(42),
    intensity: "pressure",
  });

  const take = (engine) =>
    Array.from({ length: 30 }, (_, index) =>
      engine.nextThreat({ round: 1, actualTimestampMs: index + 1 }),
    );
  assert.deepEqual(take(first), take(second));
});

test("stub RNG gives an inspectable expected selection and transition", () => {
  const samples = [0, 0, 0.9, 0.99];
  let index = 0;
  const engine = createThreatEngine({
    rng: () => samples[index++ % samples.length],
    intensity: "standard",
    initialState: "read",
  });
  const event = engine.nextThreat({ round: 2, actualTimestampMs: 12_345 });

  assert.equal(event.strikeFamily, "jab");
  assert.equal(event.targetLevel, "head");
  assert.equal(event.handRole, "lead");
  assert.equal(event.round, 2);
  assert.equal(event.actualTimestampMs, 12_345);
  assert.deepEqual(event.opponentContext, {
    generatedBy: "opponentEngine",
    intensity: "standard",
    state: "read",
    nextState: "reset",
  });
  assert.equal(engine.getState(), "reset");
});

test("threat selection is not permanently stuck or a fixed combination", () => {
  const engine = createThreatEngine({
    rng: createSeededRng(7),
    intensity: "high",
  });
  const events = Array.from({ length: 300 }, (_, index) =>
    engine.nextThreat({ round: 1, actualTimestampMs: index + 1 }),
  );

  assert.ok(new Set(events.map((event) => event.strikeFamily)).size > 1);
  assert.ok(new Set(events.map((event) => event.targetLevel)).size > 1);
  assert.ok(new Set(events.map((event) => event.opponentContext.state)).size > 1);

  const followers = new Map();
  for (let index = 1; index < events.length; index += 1) {
    const prior = `${events[index - 1].strikeFamily}:${events[index - 1].targetLevel}`;
    const next = `${events[index].strikeFamily}:${events[index].targetLevel}`;
    if (!followers.has(prior)) followers.set(prior, new Set());
    followers.get(prior).add(next);
  }
  assert.ok(
    [...followers.values()].some((possibilities) => possibilities.size > 1),
    "at least one threat should lead probabilistically to different later threats",
  );
});

test("authoritative recovery and round-end gates prevent prohibited threats", () => {
  const engine = createThreatEngine({ rng: createSeededRng(1) });
  const maybeGenerate = (nowMs) => {
    const eligible = isCueEligible({
      nowMs,
      scheduledCueAtMs: 5_000,
      roundEndsAtMs: 10_000,
      lastCueAtMs: 4_000,
      recoveryLockoutMs: 1_250,
      endGuardMs: 1_000,
    });
    return eligible
      ? engine.nextThreat({ round: 1, actualTimestampMs: nowMs })
      : null;
  };

  assert.equal(maybeGenerate(5_000), null, "recovery lockout remains authoritative");
  const allowed = maybeGenerate(5_250);
  assert.equal(allowed.actualTimestampMs, 5_250);
  assert.equal(maybeGenerate(9_001), null, "round-end guard remains authoritative");
  assert.equal(engine.getSequence(), 1);
});

test("engine validates time, state, intensity, and RNG boundaries", () => {
  assert.throws(() => createSeededRng(-1), /unsigned 32-bit/);
  assert.throws(() => getIntensityPreset("impossible"), /Unknown intensity/);
  assert.throws(
    () => createThreatEngine({ initialState: "attack" }),
    /Unknown opponent state/,
  );

  const engine = createThreatEngine({ rng: () => 0.5 });
  assert.throws(
    () => engine.nextThreat({ round: 0, actualTimestampMs: 1 }),
    /positive integer/,
  );
  engine.nextThreat({ round: 1, actualTimestampMs: 10 });
  assert.throws(
    () => engine.nextThreat({ round: 1, actualTimestampMs: 10 }),
    /strictly monotonic/,
  );

  const badRngEngine = createThreatEngine({ rng: () => 1 });
  assert.throws(
    () => badRngEngine.nextThreat({ round: 1, actualTimestampMs: 1 }),
    /\[0, 1\)/,
  );
});

test("reset clears sequence/timestamp state and can switch intensity", () => {
  const engine = createThreatEngine({ rng: createSeededRng(99) });
  engine.nextThreat({ round: 1, actualTimestampMs: 100 });
  engine.setIntensity("technical");
  engine.reset({ intensity: "HIGH", initialState: "pressure" });

  assert.equal(engine.getIntensity(), "high");
  assert.equal(engine.getState(), "pressure");
  assert.equal(engine.getSequence(), 0);
  const event = engine.nextThreat({ round: 1, actualTimestampMs: 1 });
  assert.equal(event.sequence, 1);
  assert.equal(event.opponentContext.intensity, "high");
  assert.equal(event.opponentContext.state, "pressure");
});
