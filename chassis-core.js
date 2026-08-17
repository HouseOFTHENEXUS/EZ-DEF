/** Conservative observable chassis aggregation. No style or intent inference. */

export const CHASSIS_GRADES = Object.freeze(["SLOPPY", "SOLID", "ADVANCED", "UNCLEAR"]);
export const RESULTING_STATES = Object.freeze(["READY", "COMPROMISED", "UNCLEAR"]);
export const HARD_ADVANCED_DISQUALIFIERS = Object.freeze([
  "feetCrossed",
  "deadHands",
  "torsoOverKnees",
  "stanceCollapsed",
]);

const deepFreeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

export function createChassisTracker({ minimumClearSamples = 12 } = {}) {
  if (!Number.isInteger(minimumClearSamples) || minimumClearSamples < 3) {
    throw new RangeError("minimumClearSamples must be an integer of at least 3.");
  }
  let clearSamples = 0;
  let unclearSamples = 0;
  let readySamples = 0;
  let compromisedSamples = 0;
  let cleanRestacks = 0;
  let recoveryAttempts = 0;
  const disqualifiers = Object.fromEntries(HARD_ADVANCED_DISQUALIFIERS.map((key) => [key, 0]));
  const reliableHardDisqualifierCoverage = Object.fromEntries(
    HARD_ADVANCED_DISQUALIFIERS.map((key) => [key, false]),
  );

  function record({
    resultingState = "UNCLEAR",
    clear = resultingState !== "UNCLEAR",
    restack = false,
    hardDisqualifiers = {},
    hardDisqualifierCoverage = {},
  } = {}) {
    const state = String(resultingState).toUpperCase();
    if (!RESULTING_STATES.includes(state)) {
      throw new RangeError(`Unknown resulting state: ${resultingState}.`);
    }
    if (!clear || state === "UNCLEAR") {
      unclearSamples += 1;
      return snapshot();
    }
    clearSamples += 1;
    if (state === "READY") readySamples += 1;
    if (state === "COMPROMISED") compromisedSamples += 1;
    if (restack) {
      recoveryAttempts += 1;
      if (state === "READY") cleanRestacks += 1;
    }
    for (const key of HARD_ADVANCED_DISQUALIFIERS) {
      if (hardDisqualifierCoverage[key] === true) {
        reliableHardDisqualifierCoverage[key] = true;
      }
      if (hardDisqualifiers[key] === true) disqualifiers[key] += 1;
    }
    return snapshot();
  }

  function grade() {
    if (clearSamples < minimumClearSamples) return "UNCLEAR";
    const readyRate = readySamples / clearSamples;
    const compromisedRate = compromisedSamples / clearSamples;
    const recoveryRate = recoveryAttempts ? cleanRestacks / recoveryAttempts : 1;
    const hasHardDisqualifier = Object.values(disqualifiers).some((count) => count > 0);
    const hasCompleteHardDisqualifierCoverage = Object.values(reliableHardDisqualifierCoverage)
      .every(Boolean);
    if (hasCompleteHardDisqualifierCoverage && !hasHardDisqualifier
      && readyRate >= 0.9 && compromisedRate <= 0.08 && recoveryRate >= 0.9) {
      return "ADVANCED";
    }
    if (readyRate >= 0.58 && compromisedRate <= 0.42) return "SOLID";
    if (compromisedRate >= 0.48) return "SLOPPY";
    return "UNCLEAR";
  }

  function snapshot() {
    return deepFreeze({
      grade: grade(),
      clearSamples,
      unclearSamples,
      readySamples,
      compromisedSamples,
      cleanRestacks,
      recoveryAttempts,
      hardDisqualifiers: { ...disqualifiers },
      advancedEligibility: {
        sufficientEvidence: Object.values(reliableHardDisqualifierCoverage).every(Boolean),
        missingSignals: HARD_ADVANCED_DISQUALIFIERS.filter(
          (key) => !reliableHardDisqualifierCoverage[key],
        ),
      },
    });
  }

  return Object.freeze({ record, snapshot });
}
