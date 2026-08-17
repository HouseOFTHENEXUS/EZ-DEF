import test from "node:test";
import assert from "node:assert/strict";

import { STRIKE_CODES, getStrikeDefinition } from "./defense-map.js";
import {
  PRODUCTION_FEINTS_ENABLED,
  THREAT_INTENTS,
  VOL_MAX_HP,
  VOL_MODE_CONFIGS,
  VOL_MODE_IDS,
  VOL_STANCE_MODES,
  createSeededVolRng,
  createVolEngine,
  getVolModeConfig,
} from "./vol-core.js";

test("VOL modes share 20 HP while decision depth and intent policy differ", () => {
  assert.deepEqual(VOL_MODE_IDS, ["AMATEUR", "PRO", "CHAMPION"]);
  assert.deepEqual(VOL_STANCE_MODES, ["ORTHODOX", "SOUTHPAW", "MIX"]);
  assert.deepEqual(
    THREAT_INTENTS,
    ["TEST", "ESTABLISH", "BREAK", "PRESSURE", "RESET", "LURE"],
  );
  assert.equal(PRODUCTION_FEINTS_ENABLED, false);
  assert.equal(VOL_MAX_HP, 20);
  assert.deepEqual(
    VOL_MODE_IDS.map((mode) => VOL_MODE_CONFIGS[mode].maxHp),
    [20, 20, 20],
  );
  assert.deepEqual(
    VOL_MODE_IDS.map((mode) => VOL_MODE_CONFIGS[mode].maxBranchDepth),
    [2, 3, 4],
  );
  assert.notDeepEqual(
    VOL_MODE_CONFIGS.AMATEUR.intentWeights,
    VOL_MODE_CONFIGS.CHAMPION.intentWeights,
  );
  for (const mode of VOL_MODE_IDS) {
    const config = getVolModeConfig(mode.toLowerCase());
    assert.equal(config, VOL_MODE_CONFIGS[mode]);
    assert.ok(Object.isFrozen(config));
    assert.deepEqual(Object.keys(config.intentWeights), THREAT_INTENTS);
    assert.ok(!Object.keys(config).some((key) => /speed|interval|lockout/i.test(key)));
  }
});

test("large production samples across every difficulty contain no LURE or feints", () => {
  for (const mode of VOL_MODE_IDS) {
    const engine = createVolEngine({
      mode,
      stance: "ORTHODOX",
      rng: createSeededVolRng(0xabc0 + VOL_MODE_IDS.indexOf(mode)),
    });
    for (let index = 0; index < 1_000; index += 1) {
      const threat = engine.nextThreat({
        round: Math.floor(index / 40) + 1,
        actualTimestampMs: index + 1,
        atMs: index + 0.5,
      });
      const canonical = getStrikeDefinition(threat.code);
      assert.ok(STRIKE_CODES.includes(threat.code));
      assert.equal(threat.number, canonical.number);
      assert.equal(threat.strikeFamily, canonical.family);
      assert.equal(threat.targetLevel, canonical.targetLevel);
      assert.equal(threat.handRole, canonical.handRole);
      assert.equal(threat.damage, canonical.damage);
      assert.ok(THREAT_INTENTS.includes(threat.intent));
      assert.notEqual(threat.intent, "LURE");
      assert.equal(threat.isFeint, false);
      assert.equal(threat.opponentContext.maxHp, 20);
      assert.equal(threat.opponentContext.mode, mode);
      assert.ok(threat.opponentContext.branchDepth >= 1);
      assert.ok(threat.opponentContext.branchDepth <= getVolModeConfig(mode).maxBranchDepth);
      assert.equal(threat.stanceContext.volStance, "orthodox");
      assert.ok(Object.isFrozen(threat));
      assert.ok(Object.isFrozen(threat.opponentContext));
      engine.closeThreatAsUnclear(threat.id);
    }
  }
});

test("seeded VOL runs reproduce selections, branches, and stance changes", () => {
  const first = createVolEngine({
    mode: "CHAMPION",
    stance: "MIX",
    challengeId: "seeded",
    rng: createSeededVolRng(42),
  });
  const second = createVolEngine({
    mode: "CHAMPION",
    stance: "MIX",
    challengeId: "seeded",
    rng: createSeededVolRng(42),
  });

  for (let index = 0; index < 60; index += 1) {
    const input = { round: 1, actualTimestampMs: index + 1 };
    const left = first.nextThreat(input);
    const right = second.nextThreat(input);
    assert.deepEqual(left, right);
    const outcome = index % 4 === 0 ? "wrong" : index % 4 === 1 ? "correct" : "unclear";
    assert.deepEqual(
      first.observeResponse({ threatId: left.id, outcome }),
      second.observeResponse({ threatId: right.id, outcome }),
    );
  }
  assert.deepEqual(first.getSnapshot(), second.getSnapshot());
});

test("one pending threat must be observed before a live branch is selected", () => {
  const engine = createVolEngine({ rng: createSeededVolRng(9) });
  const threat = engine.nextThreat({ round: 1, actualTimestampMs: 10 });
  assert.equal(engine.getPendingThreat(), threat);
  assert.throws(
    () => engine.nextThreat({ round: 1, actualTimestampMs: 11 }),
    /pending threat/,
  );
  assert.throws(
    () => engine.observeResponse({ threatId: "wrong-id", outcome: "unclear" }),
    /does not match/,
  );
  assert.equal(engine.getPendingThreat(), threat);

  const closed = engine.closeThreatAsUnclear(threat.id);
  assert.equal(closed.acceptedAsEvidence, false);
  assert.equal(engine.getPendingThreat(), null);
  const next = engine.nextThreat({ round: 1, actualTimestampMs: 11 });
  assert.equal(next.sequence, 2);
  engine.closeThreatAsUnclear(next.id);
  assert.throws(
    () => engine.nextThreat({ round: 1, actualTimestampMs: 11 }),
    /strictly monotonic/,
  );
});

test("MIX can expose staged stance before cue and commit the real cue timestamp", () => {
  const engine = createVolEngine({
    mode: "CHAMPION",
    stance: "MIX",
    challengeId: "two-phase",
    rng: createSeededVolRng(404),
  });
  const prepared = engine.prepareThreat({ round: 2 });

  assert.equal(prepared.eventType, "VOL_PREPARED_THREAT");
  assert.ok(Object.isFrozen(prepared));
  assert.ok(STRIKE_CODES.includes(prepared.code));
  assert.ok(["orthodox", "southpaw"].includes(prepared.stanceContext.volStance));
  assert.equal(Object.hasOwn(prepared, "actualTimestampMs"), false);
  assert.equal(Object.hasOwn(prepared, "atMs"), false);
  assert.equal(engine.getPreparedThreat(), prepared);
  assert.equal(engine.getSnapshot().sequence, 0);
  assert.equal(engine.getMemorySnapshot().decisionCount, 0);
  assert.throws(() => engine.prepareThreat({ round: 2 }), /prepared threat/);
  assert.throws(
    () => engine.observeResponse({ threatId: prepared.id, outcome: "unclear" }),
    /Commit the prepared threat/,
  );
  assert.throws(
    () => engine.commitPreparedThreat({ actualTimestampMs: -1 }),
    /cannot be negative/,
  );
  assert.equal(engine.getPreparedThreat(), prepared);
  assert.equal(engine.getMemorySnapshot().decisionCount, 0);

  const committed = engine.commitPreparedThreat({
    actualTimestampMs: 9_876.25,
    atMs: 3_210.5,
  });
  assert.equal(committed.eventType, "VOL_THREAT");
  assert.equal(committed.preparationId, prepared.preparationId);
  assert.equal(committed.code, prepared.code);
  assert.equal(committed.intent, prepared.intent);
  assert.deepEqual(committed.stanceContext, prepared.stanceContext);
  assert.equal(committed.round, 2);
  assert.equal(committed.actualTimestampMs, 9_876.25);
  assert.equal(committed.atMs, 3_210.5);
  assert.equal(engine.getPreparedThreat(), null);
  assert.equal(engine.getPendingThreat(), committed);
  assert.equal(engine.getMemorySnapshot().decisionCount, 1);
});

test("cancelPreparedThreat discards staging without observation or tactical memory", () => {
  const engine = createVolEngine({
    mode: "PRO",
    stance: "MIX",
    challengeId: "coach-pause",
    rng: createSeededVolRng(505),
  });
  const before = engine.getSnapshot();
  const first = engine.prepareThreat({ round: 1 });
  const cancellation = engine.cancelPreparedThreat();
  const after = engine.getSnapshot();

  assert.deepEqual(cancellation, {
    cancelled: true,
    preparationId: first.preparationId,
    challengeId: "coach-pause",
  });
  assert.equal(after.sequence, 0);
  assert.equal(after.branchDepth, before.branchDepth);
  assert.equal(after.volStance, before.volStance);
  assert.equal(after.preparedThreatId, null);
  assert.equal(after.pendingThreatId, null);
  assert.equal(after.memory.acceptedObservationCount, 0);
  assert.equal(after.memory.decisionCount, 0);
  assert.throws(() => engine.cancelPreparedThreat(), /no prepared threat/);
  assert.throws(
    () => engine.commitPreparedThreat({ actualTimestampMs: 1 }),
    /no prepared threat/,
  );

  const fresh = engine.prepareThreat({ round: 1 });
  assert.notEqual(fresh.preparationId, first.preparationId);
  assert.notEqual(fresh, first);
  const committed = engine.commitPreparedThreat({ actualTimestampMs: 1 });
  assert.equal(committed.preparationId, fresh.preparationId);
  assert.throws(() => engine.cancelPreparedThreat(), /no prepared threat/);
  engine.closeThreatAsUnclear(committed.id);
});

test("only clear evidence can create an exploit then retest decision", () => {
  const clearEngine = createVolEngine({
    mode: "CHAMPION",
    rng: createSeededVolRng(700),
  });
  const unclearEngine = createVolEngine({
    mode: "CHAMPION",
    rng: createSeededVolRng(700),
  });

  for (let index = 0; index < 3; index += 1) {
    const input = { round: 1, actualTimestampMs: index + 1 };
    const clearThreat = clearEngine.nextThreat(input);
    const unclearThreat = unclearEngine.nextThreat(input);
    const clearResult = clearEngine.observeResponse({
      threatId: clearThreat.id,
      evidence: "CLEAR",
      outcome: "wrong",
      patternKey: "response:outsideSlip",
      responseClass: "outsideSlip",
      exploitCode: "3b",
    });
    const unclearResult = unclearEngine.observeResponse({
      threatId: unclearThreat.id,
      outcome: "unclear",
      patternKey: "response:outsideSlip",
      responseClass: "outsideSlip",
      exploitCode: "3B",
    });
    assert.equal(clearResult.acceptedAsEvidence, true);
    assert.equal(unclearResult.acceptedAsEvidence, false);
  }

  const exploit = clearEngine.nextThreat({ round: 1, actualTimestampMs: 4 });
  const baseline = unclearEngine.nextThreat({ round: 1, actualTimestampMs: 4 });
  assert.equal(exploit.opponentContext.tacticalDirective, "EXPLOIT");
  assert.equal(exploit.opponentContext.memoryPatternKey, "response:outsideSlip");
  assert.ok(["BREAK", "PRESSURE"].includes(exploit.intent));
  assert.equal(baseline.opponentContext.tacticalDirective, "BASELINE");
  assert.equal(unclearEngine.getMemorySnapshot().acceptedObservationCount, 0);

  clearEngine.closeThreatAsUnclear(exploit.id);
  unclearEngine.closeThreatAsUnclear(baseline.id);
  const retest = clearEngine.nextThreat({ round: 1, actualTimestampMs: 5 });
  assert.equal(retest.opponentContext.tacticalDirective, "RETEST");
  assert.equal(retest.intent, "TEST");
});

test("clear miss or correct-defense evidence is remembered as anti-spam evidence", () => {
  const engine = createVolEngine({ rng: createSeededVolRng(77) });
  const threat = engine.nextThreat({ round: 1, actualTimestampMs: 1 });
  const result = engine.observeResponse({
    threatId: threat.id,
    outcome: "correct",
  });

  assert.equal(result.acceptedAsEvidence, true);
  const pattern = engine.getMemorySnapshot().patterns
    .find((entry) => entry.patternKey === `threat:${threat.code}`);
  assert.equal(pattern.confidence, "NOTICED");
  assert.equal(pattern.missRate, 1);
  assert.equal(pattern.positiveRate, 0);
  assert.equal(pattern.dominantOutcome, "DEFENDED");
});

test("an explicit non-clear signal stays neutral even if an outcome label is present", () => {
  const engine = createVolEngine({ rng: createSeededVolRng(78) });
  const threat = engine.nextThreat({ round: 1, actualTimestampMs: 1 });
  const result = engine.observeResponse({
    threatId: threat.id,
    clear: false,
    outcome: "wrong",
  });

  assert.equal(result.acceptedAsEvidence, false);
  assert.equal(result.observation.evidence, "UNCLEAR");
  assert.equal(engine.getMemorySnapshot().acceptedObservationCount, 0);
});

test("branch depth scales by mode while baseline play remains varied", () => {
  const observedDepths = new Map();
  const depthCounts = new Map();
  for (const [mode, seed] of [["AMATEUR", 1], ["PRO", 2], ["CHAMPION", 2026]]) {
    const engine = createVolEngine({ mode, rng: createSeededVolRng(seed) });
    const depths = new Set();
    const counts = new Map();
    const codes = new Set();
    const intents = new Set();
    for (let index = 0; index < 200; index += 1) {
      const threat = engine.nextThreat({ round: 1, actualTimestampMs: index + 1 });
      depths.add(threat.opponentContext.branchDepth);
      counts.set(
        threat.opponentContext.branchDepth,
        (counts.get(threat.opponentContext.branchDepth) ?? 0) + 1,
      );
      codes.add(threat.code);
      intents.add(threat.intent);
      engine.closeThreatAsUnclear(threat.id);
    }
    observedDepths.set(mode, depths);
    depthCounts.set(mode, counts);
    assert.ok(Math.max(...depths) <= getVolModeConfig(mode).maxBranchDepth);
    assert.ok(codes.size >= 8, `${mode} should preserve strike variety`);
    assert.ok(intents.size >= 4, `${mode} should preserve intent variety`);
  }
  assert.ok(observedDepths.get("AMATEUR").has(2));
  assert.ok(observedDepths.get("PRO").has(3));
  assert.ok(observedDepths.get("CHAMPION").has(4));
  assert.ok(
    depthCounts.get("CHAMPION").get(4) < depthCounts.get("CHAMPION").get(3),
    "four-threat Champion branches should be less common than three-threat branches",
  );
});

test("MIX holds stance and switches only at internal reset boundaries", () => {
  const engine = createVolEngine({
    mode: "CHAMPION",
    stance: "MIX",
    rng: createSeededVolRng(2026),
  });
  let previousStance = null;
  let runLength = 0;
  let switches = 0;
  const seen = new Set();

  for (let index = 0; index < 200; index += 1) {
    const threat = engine.nextThreat({ round: 1, actualTimestampMs: index + 1 });
    const stance = threat.stanceContext.volStance;
    seen.add(stance);
    if (previousStance !== null && stance !== previousStance) {
      switches += 1;
      assert.equal(threat.stanceContext.switchedAtReset, true);
      assert.equal(threat.opponentContext.internalResetBefore, true);
      assert.ok(runLength >= getVolModeConfig("CHAMPION").minStanceInteractions);
      assert.equal(threat.stanceContext.interactionsInPreviousStance, runLength);
      runLength = 0;
    } else {
      assert.equal(threat.stanceContext.switchedAtReset, false);
    }
    runLength += 1;
    previousStance = stance;
    engine.closeThreatAsUnclear(threat.id);
  }

  assert.ok(switches > 0);
  assert.deepEqual([...seen].sort(), ["orthodox", "southpaw"]);
});

test("challenge reset clears learning and may change mode and stance", () => {
  const engine = createVolEngine({
    challengeId: "first",
    mode: "CHAMPION",
    stance: "MIX",
    rng: createSeededVolRng(88),
  });
  const first = engine.nextThreat({ round: 1, actualTimestampMs: 10 });
  engine.observeResponse({ threatId: first.id, outcome: "wrong" });
  assert.equal(engine.getMemorySnapshot().acceptedObservationCount, 1);

  const reset = engine.resetChallenge({
    challengeId: "second",
    mode: "AMATEUR",
    stance: "SOUTHPAW",
  });
  assert.equal(reset.challengeId, "second");
  assert.equal(reset.mode, "AMATEUR");
  assert.equal(reset.maxHp, 20);
  assert.equal(reset.volStance, "southpaw");
  assert.equal(reset.sequence, 0);
  assert.equal(reset.pendingThreatId, null);
  assert.equal(reset.memory.acceptedObservationCount, 0);

  const next = engine.nextThreat({ round: 1, actualTimestampMs: 1 });
  assert.equal(next.id, "vol-threat-1");
  assert.equal(next.opponentContext.challengeId, "second");
  assert.equal(next.opponentContext.maxBranchDepth, 2);
  assert.equal(next.stanceContext.volStance, "southpaw");
});

test("VOL rejects invalid mode, stance, RNG, observation, and timestamps", () => {
  assert.throws(() => createSeededVolRng(-1), /unsigned 32-bit/);
  assert.throws(() => getVolModeConfig("elite"), /Unknown VOL mode/);
  assert.throws(() => createVolEngine({ stance: "switch" }), /Unknown stance mode/);
  const badRngEngine = createVolEngine({ rng: () => 1 });
  assert.throws(
    () => badRngEngine.nextThreat({ round: 1, actualTimestampMs: 1 }),
    /\[0, 1\)/,
  );

  const engine = createVolEngine({ rng: createSeededVolRng(4) });
  assert.throws(
    () => engine.nextThreat({ round: 0, actualTimestampMs: 1 }),
    /positive integer/,
  );
  const threat = engine.nextThreat({ round: 1, actualTimestampMs: 1 });
  assert.throws(
    () => engine.observeResponse({ threatId: threat.id, evidence: "CLEAR", outcome: "maybe" }),
    /Unknown response outcome/,
  );
  assert.equal(engine.getPendingThreat(), threat);
  assert.throws(
    () => engine.observeResponse({ threatId: threat.id, outcome: "wrong", exploitCode: "9H" }),
    /Unknown exploitCode/,
  );
});
