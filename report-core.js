/** Pure report aggregation over immutable scoring events. */

const deepFreeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

function countBy(values) {
  const counts = {};
  values.forEach((value) => {
    if (value == null) return;
    counts[value] = (counts[value] || 0) + 1;
  });
  return counts;
}

export function combineChassisGrades(grades = []) {
  const clear = grades.filter((grade) => ["SLOPPY", "SOLID", "ADVANCED"].includes(grade));
  if (!clear.length) return "UNCLEAR";
  if (clear.includes("SLOPPY")) return "SLOPPY";
  if (clear.every((grade) => grade === "ADVANCED")) return "ADVANCED";
  return "SOLID";
}

export function createRoundReport({ round, events, scorerSnapshot, chassisGrade = "UNCLEAR" } = {}) {
  if (!Number.isInteger(round) || round < 1) throw new RangeError("round must be a positive integer.");
  if (!Array.isArray(events)) throw new TypeError("events must be an array.");
  const roundEvents = events.filter((event) => event.round === round);
  const classifications = roundEvents.filter((event) => event.eventType === "classification");
  const roundEnd = [...roundEvents].reverse().find((event) => event.eventType === "roundEnd");
  return deepFreeze({
    round,
    roundScore: roundEnd?.roundScore
      ?? roundEvents.filter((event) => event.eventType === "score")
        .reduce((sum, event) => sum + (event.scoreDelta || 0), 0),
    successfulDefenses: classifications.filter((event) => event.outcome === "correct").length,
    wrongReads: classifications.filter((event) => event.outcome === "wrong").length,
    hpRemaining: scorerSnapshot.hp,
    chassisGrade,
    runningScore: scorerSnapshot.score,
  });
}

export function createChallengeReport({
  scorerSnapshot,
  events,
  chassisGrades = [],
  mode,
  stanceMode,
} = {}) {
  if (!scorerSnapshot || typeof scorerSnapshot !== "object") {
    throw new TypeError("scorerSnapshot is required.");
  }
  if (!Array.isArray(events)) throw new TypeError("events must be an array.");
  const classifications = events.filter((event) => event.eventType === "classification");
  const damages = events.filter((event) => event.eventType === "damage");
  const anticipation = events.filter((event) => event.eventType === "anticipation");
  const coachPauses = events.filter((event) => event.eventType === "trackingPause");
  const completedRounds = events.filter((event) => event.eventType === "roundEnd").length;
  const roundsSeen = events.map((event) => event.round).filter(Number.isInteger);

  return deepFreeze({
    kind: "challenge",
    result: String(scorerSnapshot.result || "fail").toUpperCase(),
    finalScore: scorerSnapshot.score,
    successfulDefenses: classifications.filter((event) => event.outcome === "correct").length,
    wrongReads: classifications.filter((event) => event.outcome === "wrong").length,
    anticipationErrors: anticipation.length,
    remainingHp: scorerSnapshot.hp,
    roundReached: roundsSeen.length ? Math.max(...roundsSeen) : 0,
    roundsCompleted: completedRounds,
    scheduledRounds: scorerSnapshot.scheduledRounds,
    chassisGrade: combineChassisGrades(chassisGrades),
    missesByCode: countBy(damages.map((event) => event.strikeCode)),
    missesByFamily: countBy(damages.map((event) => event.family)),
    responses: countBy(classifications.map((event) => event.responseClass)),
    unclearCount: classifications.filter((event) => event.outcome === "unclear").length,
    coachPauses: coachPauses.length,
    mode: String(mode || scorerSnapshot.mode || "amateur").toUpperCase(),
    stanceMode: String(stanceMode || "orthodox").toUpperCase(),
  });
}
