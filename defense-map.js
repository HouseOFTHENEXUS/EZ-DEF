/**
 * Canonical Vol strike vocabulary and scored defense map.
 *
 * This module is intentionally DOM- and camera-agnostic. A perception layer
 * reports an observable response class; this module resolves stance-relative
 * directions and decides whether that class satisfies the product's locked
 * defense map.
 */

export const VOL_STANCES = Object.freeze(["orthodox", "southpaw"]);
export const HAND_ROLES = Object.freeze(["lead", "rear"]);
export const TARGET_LEVELS = Object.freeze(["head", "body"]);

export const RESPONSE_CLASSES = Object.freeze({
  PARRY: "parry",
  SLIP_LEFT: "slipLeft",
  SLIP_RIGHT: "slipRight",
  PULL: "pull",
  ELBOW_TUCK_LEFT: "elbowTuckLeft",
  ELBOW_TUCK_RIGHT: "elbowTuckRight",
  HIGH_COVER: "highCover",
  ROLL: "roll",
  RESTACK: "restack",
  READY: "ready",
  COMPROMISED: "compromised",
  UNCLEAR: "unclear",
});

function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

const FAMILY_DEFINITIONS = deepFreeze({
  1: { number: 1, family: "jab", label: "Jab", handRole: "lead", damage: 1 },
  2: { number: 2, family: "cross", label: "Cross / Rear Straight", handRole: "rear", damage: 1 },
  3: { number: 3, family: "leadHook", label: "Lead Hook", handRole: "lead", damage: 3 },
  4: { number: 4, family: "rearHook", label: "Rear Hook", handRole: "rear", damage: 3 },
  5: { number: 5, family: "leadUppercut", label: "Lead Uppercut", handRole: "lead", damage: 4 },
  6: { number: 6, family: "rearUppercut", label: "Rear Uppercut", handRole: "rear", damage: 4 },
});

export const STRIKE_CODES = Object.freeze(
  Object.keys(FAMILY_DEFINITIONS).flatMap((number) => [`${number}H`, `${number}B`]),
);

export const STRIKE_DEFINITIONS = deepFreeze(
  Object.fromEntries(
    STRIKE_CODES.map((code) => {
      const number = Number(code[0]);
      const targetCode = code[1];
      const targetLevel = targetCode === "H" ? "head" : "body";
      const family = FAMILY_DEFINITIONS[number];
      return [
        code,
        {
          code,
          number,
          family: family.family,
          strikeFamily: family.family,
          label: `${family.label} ${targetLevel === "head" ? "Head" : "Body"}`,
          handRole: family.handRole,
          targetCode,
          target: targetLevel,
          targetLevel,
          damage: family.damage,
        },
      ];
    }),
  ),
);

const OUTSIDE_SLIP = Object.freeze({
  type: "outsideSlip",
  responseClass: "outsideSlip",
});
const PARRY = Object.freeze({ type: "parry", responseClass: RESPONSE_CLASSES.PARRY });
const BODY_SHIELD = deepFreeze({
  type: "bodyShield",
  responseClass: "incomingSideElbowTuck",
  requires: { oppositeHandHome: true },
});
const PULL_AND_RECOVER = deepFreeze({
  type: "pull",
  responseClass: RESPONSE_CLASSES.PULL,
  requires: { recovered: true },
});

/**
 * The single unresolved source of truth. Stance-sensitive response classes are
 * resolved only by getDefenseOptions(), so Rope and challenge grading can use
 * exactly the same rules.
 */
export const DEFENSE_MAP = deepFreeze({
  "1H": { options: [OUTSIDE_SLIP, PARRY] },
  "1B": { options: [BODY_SHIELD] },
  "2H": { options: [OUTSIDE_SLIP] },
  "2B": { options: [BODY_SHIELD] },
  "3H": { options: [PULL_AND_RECOVER] },
  "3B": { options: [BODY_SHIELD] },
  "4H": { options: [PULL_AND_RECOVER] },
  "4B": { options: [BODY_SHIELD] },
  "5H": { options: [PULL_AND_RECOVER] },
  "5B": { options: [BODY_SHIELD] },
  "6H": { options: [PULL_AND_RECOVER] },
  "6B": { options: [BODY_SHIELD] },
});

function normalizeEnum(value, allowed, label) {
  if (typeof value !== "string") throw new TypeError(`${label} must be a string.`);
  const normalized = value.trim().toLowerCase();
  if (!allowed.includes(normalized)) {
    throw new RangeError(`${label} must be one of: ${allowed.join(", ")}.`);
  }
  return normalized;
}

export function normalizeStrikeCode(code) {
  if (typeof code !== "string") throw new TypeError("code must be a string.");
  const normalized = code.trim().toUpperCase();
  if (!Object.hasOwn(STRIKE_DEFINITIONS, normalized)) {
    throw new RangeError(`Unknown Vol strike code: ${code}.`);
  }
  return normalized;
}

export function isStrikeCode(code) {
  if (typeof code !== "string") return false;
  return Object.hasOwn(STRIKE_DEFINITIONS, code.trim().toUpperCase());
}

export function getStrikeDefinition(code) {
  return STRIKE_DEFINITIONS[normalizeStrikeCode(code)];
}

/** Resolve semantic lead/rear into Vol's physical incoming hand. */
export function resolveIncomingHand({ volStance, handRole }) {
  const stance = normalizeEnum(volStance, VOL_STANCES, "volStance");
  const role = normalizeEnum(handRole, HAND_ROLES, "handRole");
  if (stance === "orthodox") return role === "lead" ? "left" : "right";
  return role === "lead" ? "right" : "left";
}

/**
 * Product-specific outside-slip direction: the athlete moves outside the
 * incoming hand. This is a scoring rule, not a claim of universal boxing law.
 */
export function resolveOutsideSlipDirection({ volStance, handRole }) {
  const incomingHand = resolveIncomingHand({ volStance, handRole });
  return incomingHand === "left" ? "right" : "left";
}

function resolveOption(option, definition, volStance) {
  if (option.type === "outsideSlip") {
    const direction = resolveOutsideSlipDirection({
      volStance,
      handRole: definition.handRole,
    });
    return deepFreeze({
      ...option,
      direction,
      responseClass: direction === "left"
        ? RESPONSE_CLASSES.SLIP_LEFT
        : RESPONSE_CLASSES.SLIP_RIGHT,
    });
  }

  if (option.type === "bodyShield") {
    const incomingHand = resolveIncomingHand({
      volStance,
      handRole: definition.handRole,
    });
    return deepFreeze({
      ...option,
      incomingHand,
      responseClass: incomingHand === "left"
        ? RESPONSE_CLASSES.ELBOW_TUCK_LEFT
        : RESPONSE_CLASSES.ELBOW_TUCK_RIGHT,
    });
  }

  return option;
}

/**
 * Return defense options derived from DEFENSE_MAP. If stance is omitted the
 * unresolved canonical descriptors are returned for curriculum display.
 */
export function getDefenseOptions(code, { volStance } = {}) {
  const normalizedCode = normalizeStrikeCode(code);
  const canonicalOptions = DEFENSE_MAP[normalizedCode].options;
  if (volStance === undefined) return canonicalOptions;
  const definition = STRIKE_DEFINITIONS[normalizedCode];
  return deepFreeze(
    canonicalOptions.map((option) => resolveOption(option, definition, volStance)),
  );
}

/**
 * Evaluate one observable first response. UNCLEAR is always neutral and never
 * converted into a guessed defense. `recovered` and `oppositeHandHome` are
 * explicit chassis evidence supplied by perception, not inferred here.
 */
export function evaluateDefense({
  code,
  volStance,
  responseClass,
  oppositeHandHome = false,
  recovered = false,
} = {}) {
  const definition = getStrikeDefinition(code);
  const options = getDefenseOptions(definition.code, { volStance });
  if (responseClass === RESPONSE_CLASSES.UNCLEAR) {
    return deepFreeze({
      outcome: "unclear",
      correct: null,
      learningEligible: false,
      code: definition.code,
      responseClass,
      matchedOption: null,
    });
  }
  if (typeof responseClass !== "string" || responseClass.length === 0) {
    throw new TypeError("responseClass must be a non-empty string.");
  }

  const matchedOption = options.find((option) => {
    if (option.responseClass !== responseClass) return false;
    if (option.requires?.oppositeHandHome && oppositeHandHome !== true) return false;
    if (option.requires?.recovered && recovered !== true) return false;
    return true;
  }) ?? null;

  return deepFreeze({
    outcome: matchedOption ? "correct" : "wrong",
    correct: Boolean(matchedOption),
    learningEligible: true,
    code: definition.code,
    responseClass,
    matchedOption,
  });
}
