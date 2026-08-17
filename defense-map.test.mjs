import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFENSE_MAP,
  RESPONSE_CLASSES,
  STRIKE_CODES,
  STRIKE_DEFINITIONS,
  evaluateDefense,
  getDefenseOptions,
  getStrikeDefinition,
  isStrikeCode,
  normalizeStrikeCode,
  resolveIncomingHand,
  resolveOutsideSlipDirection,
} from "./defense-map.js";

test("the permanent Vol alphabet contains exactly 12 canonical codes", () => {
  assert.deepEqual(STRIKE_CODES, [
    "1H", "1B", "2H", "2B", "3H", "3B",
    "4H", "4B", "5H", "5B", "6H", "6B",
  ]);
  assert.deepEqual(Object.keys(STRIKE_DEFINITIONS), STRIKE_CODES);
  assert.deepEqual(Object.keys(DEFENSE_MAP), STRIKE_CODES);
  assert.ok(Object.isFrozen(STRIKE_CODES));
  assert.ok(Object.isFrozen(STRIKE_DEFINITIONS));
  assert.ok(Object.isFrozen(DEFENSE_MAP));
});

test("number, family, semantic hand role, and target mappings are canonical", () => {
  const expectedFamilies = [
    [1, "jab", "lead"],
    [2, "cross", "rear"],
    [3, "leadHook", "lead"],
    [4, "rearHook", "rear"],
    [5, "leadUppercut", "lead"],
    [6, "rearUppercut", "rear"],
  ];

  for (const [number, family, handRole] of expectedFamilies) {
    const head = getStrikeDefinition(`${number}H`);
    const body = getStrikeDefinition(`${number}B`);
    assert.equal(head.number, number);
    assert.equal(body.number, number);
    assert.equal(head.family, family);
    assert.equal(body.family, family);
    assert.equal(head.strikeFamily, family);
    assert.equal(body.strikeFamily, family);
    assert.equal(head.handRole, handRole);
    assert.equal(body.handRole, handRole);
    assert.equal(head.targetCode, "H");
    assert.equal(body.targetCode, "B");
    assert.equal(head.targetLevel, "head");
    assert.equal(body.targetLevel, "body");
    assert.ok(Object.isFrozen(head));
    assert.ok(Object.isFrozen(body));
  }
});

test("family damage is identical for head and body variants", () => {
  const damageByNumber = { 1: 1, 2: 1, 3: 3, 4: 3, 5: 4, 6: 4 };
  for (const code of STRIKE_CODES) {
    assert.equal(getStrikeDefinition(code).damage, damageByNumber[Number(code[0])]);
  }
});

test("code helpers normalize harmless casing but reject unknown vocabulary", () => {
  assert.equal(normalizeStrikeCode(" 3b "), "3B");
  assert.equal(isStrikeCode("6h"), true);
  assert.equal(isStrikeCode("7H"), false);
  assert.throws(() => getStrikeDefinition("7H"), /Unknown Vol strike code/);
  assert.throws(() => normalizeStrikeCode(null), /must be a string/);
});

test("incoming physical hand remains stance-sensitive and semantic", () => {
  assert.equal(resolveIncomingHand({ volStance: "orthodox", handRole: "lead" }), "left");
  assert.equal(resolveIncomingHand({ volStance: "orthodox", handRole: "rear" }), "right");
  assert.equal(resolveIncomingHand({ volStance: "southpaw", handRole: "lead" }), "right");
  assert.equal(resolveIncomingHand({ volStance: "southpaw", handRole: "rear" }), "left");
});

test("outside-slip resolution follows the locked product map", () => {
  assert.equal(resolveOutsideSlipDirection({ volStance: "orthodox", handRole: "lead" }), "right");
  assert.equal(resolveOutsideSlipDirection({ volStance: "orthodox", handRole: "rear" }), "left");
  assert.equal(resolveOutsideSlipDirection({ volStance: "southpaw", handRole: "lead" }), "left");
  assert.equal(resolveOutsideSlipDirection({ volStance: "southpaw", handRole: "rear" }), "right");

  assert.deepEqual(
    getDefenseOptions("1H", { volStance: "orthodox" }).map((option) => option.responseClass),
    [RESPONSE_CLASSES.SLIP_RIGHT, RESPONSE_CLASSES.PARRY],
  );
  assert.deepEqual(
    getDefenseOptions("2H", { volStance: "southpaw" }).map((option) => option.responseClass),
    [RESPONSE_CLASSES.SLIP_RIGHT],
  );
});

test("MIX must be resolved to Vol's current actual stance before grading", () => {
  assert.throws(
    () => resolveOutsideSlipDirection({ volStance: "mix", handRole: "lead" }),
    /volStance must be one of/,
  );
  assert.throws(
    () => getDefenseOptions("1H", { volStance: "mix" }),
    /volStance must be one of/,
  );
});

test("unresolved curriculum options come directly from the canonical map", () => {
  const options = getDefenseOptions("1H");
  assert.equal(options, DEFENSE_MAP["1H"].options);
  assert.deepEqual(options.map((option) => option.type), ["outsideSlip", "parry"]);
  assert.ok(Object.isFrozen(options));
});

test("1H accepts only its two locked first defenses", () => {
  assert.equal(evaluateDefense({
    code: "1H",
    volStance: "orthodox",
    responseClass: RESPONSE_CLASSES.PARRY,
  }).outcome, "correct");
  assert.equal(evaluateDefense({
    code: "1H",
    volStance: "orthodox",
    responseClass: RESPONSE_CLASSES.SLIP_RIGHT,
  }).outcome, "correct");
  assert.equal(evaluateDefense({
    code: "1H",
    volStance: "orthodox",
    responseClass: RESPONSE_CLASSES.SLIP_LEFT,
  }).outcome, "wrong");
});

test("2H accepts the stance-correct outside slip but not parry", () => {
  assert.equal(evaluateDefense({
    code: "2H",
    volStance: "orthodox",
    responseClass: RESPONSE_CLASSES.SLIP_LEFT,
  }).outcome, "correct");
  assert.equal(evaluateDefense({
    code: "2H",
    volStance: "orthodox",
    responseClass: RESPONSE_CLASSES.PARRY,
  }).outcome, "wrong");
});

test("every body defense resolves to incoming-side tuck and requires opposite hand home", () => {
  for (const code of STRIKE_CODES.filter((candidate) => candidate.endsWith("B"))) {
    const definition = getStrikeDefinition(code);
    for (const volStance of ["orthodox", "southpaw"]) {
      const incomingHand = resolveIncomingHand({
        volStance,
        handRole: definition.handRole,
      });
      const responseClass = incomingHand === "left"
        ? RESPONSE_CLASSES.ELBOW_TUCK_LEFT
        : RESPONSE_CLASSES.ELBOW_TUCK_RIGHT;
      assert.equal(evaluateDefense({
        code,
        volStance,
        responseClass,
        oppositeHandHome: true,
      }).outcome, "correct");
      assert.equal(evaluateDefense({
        code,
        volStance,
        responseClass,
        oppositeHandHome: false,
      }).outcome, "wrong");
    }
  }
});

test("hook and uppercut head defenses score a clear pull before resulting structure", () => {
  for (const code of ["3H", "4H", "5H", "6H"]) {
    assert.equal(evaluateDefense({
      code,
      volStance: "orthodox",
      responseClass: RESPONSE_CLASSES.PULL,
    }).outcome, "correct");
    assert.equal(evaluateDefense({
      code,
      volStance: "orthodox",
      responseClass: RESPONSE_CLASSES.PULL,
      recovered: false,
    }).outcome, "correct");
    assert.equal(evaluateDefense({
      code,
      volStance: "orthodox",
      responseClass: RESPONSE_CLASSES.HIGH_COVER,
      recovered: true,
    }).outcome, "wrong");
  }
});

test("UNCLEAR is neutral, frozen, and explicitly excluded from learning", () => {
  const result = evaluateDefense({
    code: "6B",
    volStance: "southpaw",
    responseClass: RESPONSE_CLASSES.UNCLEAR,
  });
  assert.deepEqual(result, {
    outcome: "unclear",
    correct: null,
    learningEligible: false,
    code: "6B",
    responseClass: RESPONSE_CLASSES.UNCLEAR,
    matchedOption: null,
  });
  assert.ok(Object.isFrozen(result));
});
