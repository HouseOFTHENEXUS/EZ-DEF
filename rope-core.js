/**
 * Pure two-round Rope curriculum for Vol.
 *
 * Rope teaches observable cue/response mappings. It intentionally has no HP,
 * score, multiplier, opponent tactics, feints, or challenge memory. Camera
 * output enters only as an already classified response class.
 */

import {
  STRIKE_CODES,
  evaluateDefense,
  getDefenseOptions,
  getStrikeDefinition,
} from './defense-map.js';

export const ROPE_ROUNDS = Object.freeze([
  Object.freeze({ number: 1, id: 'coach', label: 'COACH' }),
  Object.freeze({ number: 2, id: 'release', label: 'RELEASE' }),
]);

export const ROPE_PHASES = Object.freeze([
  'awaitingResponse',
  'awaitingRestack',
  'roundBreak',
  'complete',
]);

export const ROPE_ACTIONS = Object.freeze({
  CLEAR_REP: 'CLEAR REP',
  TRY_AGAIN: 'TRY AGAIN',
  RE_STACK: 'RE-STACK',
  NEXT_REP: 'NEXT REP',
  ROUND_COMPLETE: 'ROUND COMPLETE',
  ROPE_COMPLETE: 'ROPE COMPLETE',
});

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function normalizeStance(volStance) {
  if (typeof volStance !== 'string') throw new TypeError('volStance must be a string.');
  const normalized = volStance.trim().toLowerCase();
  if (!['orthodox', 'southpaw'].includes(normalized)) {
    throw new RangeError('Rope volStance must be orthodox or southpaw.');
  }
  return normalized;
}

function optionKey(option) {
  return `${option.type}:${option.responseClass}`;
}

function optionLabel(option) {
  if (option.type === 'outsideSlip') return `OUTSIDE SLIP ${option.direction.toUpperCase()}`;
  if (option.type === 'parry') return 'PARRY';
  if (option.type === 'bodyShield') {
    const side = option.responseClass === 'elbowTuckLeft' ? 'LEFT' : 'RIGHT';
    return `${side} ELBOW TUCK / BODY SHIELD · OPPOSITE HAND HOME`;
  }
  if (option.type === 'pull') return 'PULL / CONTROLLED LEAN-BACK';
  return String(option.responseClass || option.type).replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase();
}

function makeRep({ round, code, option = null, ordinal, reinforcement = false, sourceRepId = null }) {
  const definition = getStrikeDefinition(code);
  return deepFreeze({
    id: `rope-r${round}-${ordinal}`,
    round,
    code: definition.code,
    strike: definition,
    assignedDefense: option,
    assignedDefenseKey: option ? optionKey(option) : null,
    assignedDefenseLabel: option ? optionLabel(option) : null,
    allowAnyCanonicalDefense: round === 2,
    reinforcement,
    sourceRepId,
  });
}

/** Build the fixed base curriculum before response-driven reinforcement. */
export function createRopeCurriculum({ volStance = 'orthodox' } = {}) {
  const stance = normalizeStance(volStance);
  let roundOneOrdinal = 0;
  const roundOne = [];
  for (const code of STRIKE_CODES) {
    for (const option of getDefenseOptions(code, { volStance: stance })) {
      roundOneOrdinal += 1;
      roundOne.push(makeRep({
        round: 1,
        code,
        option,
        ordinal: roundOneOrdinal,
      }));
    }
  }
  const roundTwo = STRIKE_CODES.map((code, index) => makeRep({
    round: 2,
    code,
    ordinal: index + 1,
  }));
  return deepFreeze({
    rounds: [
      { ...ROPE_ROUNDS[0], reps: roundOne },
      { ...ROPE_ROUNDS[1], reps: roundTwo },
    ],
    volStance: stance,
  });
}

function normalizeObservation(observation) {
  if (typeof observation === 'string') {
    return {
      responseClass: observation,
      confidence: null,
      oppositeHandHome: null,
      structure: null,
    };
  }
  if (!observation || typeof observation !== 'object' || Array.isArray(observation)) {
    throw new TypeError('observation must be a response class or object.');
  }
  if (typeof observation.responseClass !== 'string' || !observation.responseClass) {
    throw new TypeError('observation.responseClass must be a non-empty string.');
  }
  return {
    responseClass: observation.responseClass,
    confidence: Number.isFinite(observation.confidence) ? observation.confidence : null,
    oppositeHandHome: typeof observation.oppositeHandHome === 'boolean'
      ? observation.oppositeHandHome
      : null,
    structure: observation.structure && typeof observation.structure === 'object'
      ? observation.structure
      : null,
  };
}

function observableOppositeHandHome(rep, observed, stance) {
  if (observed.oppositeHandHome !== null) return observed.oppositeHandHome;
  if (!observed.structure || observed.structure.reliable === false) return false;
  const options = rep.assignedDefense
    ? [rep.assignedDefense]
    : getDefenseOptions(rep.code, { volStance: stance });
  const bodyShield = options.find((option) => (
    option.type === 'bodyShield' && option.responseClass === observed.responseClass
  ));
  if (!bodyShield) return false;
  return bodyShield.incomingHand === 'left'
    ? observed.structure.rightHandHome === true
    : observed.structure.leftHandHome === true;
}

function mappingKey(rep) {
  return `${rep.code}:${rep.assignedDefenseKey ?? 'anyCanonicalDefense'}`;
}

function matchesAssignedOption(rep, evaluation) {
  if (!rep.assignedDefense) return evaluation.outcome === 'correct';
  return evaluation.outcome === 'correct'
    && evaluation.matchedOption?.type === rep.assignedDefense.type
    && evaluation.matchedOption?.responseClass === rep.assignedDefense.responseClass;
}

/**
 * Stateful, deterministic Rope controller. Curriculum order never adapts
 * tactically; only explicit teaching corrections append later clean reps.
 */
export function createRopeSession({ volStance = 'orthodox' } = {}) {
  const curriculum = createRopeCurriculum({ volStance });
  const stance = curriculum.volStance;
  const queues = curriculum.rounds.map((round) => [...round.reps]);
  let roundIndex = 0;
  let repIndex = 0;
  let phase = 'awaitingResponse';
  let currentAttempt = 0;
  let revealAfterResponse = false;
  let lastOutcome = null;
  let currentFirstClearOutcome = null;
  let currentFirstRestackOutcome = null;
  let currentHadCorrection = false;
  let reinforcementSerial = 0;
  const reinforcementOutstanding = new Set();
  const metrics = {
    presentedCues: 0,
    clearResponses: 0,
    correctResponses: 0,
    unclearResponses: 0,
    firstClearResponses: 0,
    correctFirstResponses: 0,
    restackOpportunities: 0,
    cleanRestacks: 0,
    unclearRestacks: 0,
    correctionsByCode: Object.fromEntries(STRIKE_CODES.map((code) => [code, 0])),
    reinforcementByMapping: new Map(),
    extraRepsScheduled: 0,
    extraRepsCompleted: 0,
    completedReps: 0,
  };

  function currentRep() {
    return queues[roundIndex]?.[repIndex] ?? null;
  }

  function presentation() {
    const rep = currentRep();
    if (!rep) return null;
    const coachRound = rep.round === 1;
    const reveal = coachRound || revealAfterResponse || phase === 'awaitingRestack';
    const revealedDefenseOptions = !coachRound && revealAfterResponse && lastOutcome === 'wrong'
      ? getDefenseOptions(rep.code, { volStance: stance }).map(optionLabel)
      : null;
    return deepFreeze({
      round: rep.round,
      roundName: ROPE_ROUNDS[rep.round - 1].label,
      soundFirst: !coachRound && !revealAfterResponse,
      visibleCode: reveal ? rep.code : null,
      visibleDefenseAssignment: coachRound ? rep.assignedDefenseLabel : null,
      visibleDefenseOptions: revealedDefenseOptions,
      result: revealAfterResponse ? lastOutcome : null,
      action: phase === 'awaitingRestack'
        ? ROPE_ACTIONS.RE_STACK
        : lastOutcome === 'wrong'
          ? ROPE_ACTIONS.TRY_AGAIN
          : lastOutcome === 'unclear'
            ? ROPE_ACTIONS.CLEAR_REP
            : null,
    });
  }

  function result(action, extra = {}) {
    return deepFreeze({
      action,
      phase,
      round: roundIndex + 1,
      rep: currentRep(),
      presentation: presentation(),
      ...extra,
    });
  }

  function scheduleReinforcement(rep) {
    const key = mappingKey(rep);
    if (reinforcementOutstanding.has(key)) return false;
    reinforcementSerial += 1;
    const queue = queues[rep.round - 1];
    const reinforcement = makeRep({
      round: rep.round,
      code: rep.code,
      option: rep.assignedDefense,
      ordinal: `${queue.length + 1}-x${reinforcementSerial}`,
      reinforcement: true,
      sourceRepId: rep.sourceRepId ?? rep.id,
    });
    queue.push(reinforcement);
    reinforcementOutstanding.add(key);
    metrics.extraRepsScheduled += 1;
    const previous = metrics.reinforcementByMapping.get(key) ?? {
      code: rep.code,
      defense: rep.assignedDefenseLabel ?? 'ANY CANONICAL DEFENSE',
      scheduled: 0,
      completed: 0,
      corrections: 0,
    };
    previous.scheduled += 1;
    metrics.reinforcementByMapping.set(key, previous);
    return true;
  }

  function recordCorrection(rep) {
    metrics.correctionsByCode[rep.code] += 1;
    const key = mappingKey(rep);
    const previous = metrics.reinforcementByMapping.get(key) ?? {
      code: rep.code,
      defense: rep.assignedDefenseLabel ?? 'ANY CANONICAL DEFENSE',
      scheduled: 0,
      completed: 0,
      corrections: 0,
    };
    previous.corrections += 1;
    metrics.reinforcementByMapping.set(key, previous);
    scheduleReinforcement(rep);
  }

  function resetRepAttemptState() {
    currentAttempt = 0;
    revealAfterResponse = false;
    lastOutcome = null;
    currentFirstClearOutcome = null;
    currentFirstRestackOutcome = null;
    currentHadCorrection = false;
  }

  function finishRep() {
    const completed = currentRep();
    metrics.completedReps += 1;
    metrics.firstClearResponses += currentFirstClearOutcome === null ? 0 : 1;
    metrics.correctFirstResponses += currentFirstClearOutcome === 'correct' ? 1 : 0;
    metrics.cleanRestacks += currentFirstRestackOutcome === 'clean' ? 1 : 0;
    if (completed.reinforcement) {
      metrics.extraRepsCompleted += 1;
      const key = mappingKey(completed);
      reinforcementOutstanding.delete(key);
      const record = metrics.reinforcementByMapping.get(key);
      if (record) record.completed += 1;
      // A correction during the reinforcement itself earns a later clean rep,
      // not an infinite immediate loop and not a skipped weak link.
      if (currentHadCorrection) scheduleReinforcement(completed);
    }

    repIndex += 1;
    resetRepAttemptState();
    if (repIndex < queues[roundIndex].length) {
      phase = 'awaitingResponse';
      return result(ROPE_ACTIONS.NEXT_REP, { completedRep: completed });
    }

    if (roundIndex === 0) {
      phase = 'roundBreak';
      return result(ROPE_ACTIONS.ROUND_COMPLETE, { completedRep: completed, completedRound: 1 });
    }
    phase = 'complete';
    return result(ROPE_ACTIONS.ROPE_COMPLETE, { completedRep: completed, completedRound: 2 });
  }

  return Object.freeze({
    /** Internal ground truth used to play the cue; presentation controls leaks. */
    getCurrentRep() {
      return currentRep();
    },

    /** Athlete-facing fields. Round 2 returns no code before a clear response. */
    getPresentation() {
      return presentation();
    },

    recordCuePlayed() {
      if (phase !== 'awaitingResponse') {
        throw new Error('A Rope cue may play only while awaiting a response.');
      }
      metrics.presentedCues += 1;
      currentAttempt += 1;
      return result(null, { cuePlayed: true, attempt: currentAttempt });
    },

    recordResponse(observation) {
      if (phase !== 'awaitingResponse') {
        throw new Error('Rope is not awaiting a defensive response.');
      }
      const rep = currentRep();
      const observed = normalizeObservation(observation);
      if (observed.responseClass === 'unclear') {
        metrics.unclearResponses += 1;
        lastOutcome = 'unclear';
        // UNCLEAR is neutral: it neither becomes a correction nor reveals a
        // hidden Round 2 code as if Vol knew what the athlete intended.
        return result(ROPE_ACTIONS.CLEAR_REP, {
          outcome: 'unclear',
          advance: false,
          tacticalLearningEligible: false,
        });
      }

      metrics.clearResponses += 1;
      const evaluation = evaluateDefense({
        code: rep.code,
        volStance: stance,
        responseClass: observed.responseClass,
        oppositeHandHome: observableOppositeHandHome(rep, observed, stance),
        // Rope gates re-stack separately. This true value isolates whether the
        // first defensive movement matches a canonical option.
        recovered: true,
      });
      const correct = rep.round === 1
        ? matchesAssignedOption(rep, evaluation)
        : evaluation.outcome === 'correct';
      if (currentFirstClearOutcome === null) currentFirstClearOutcome = correct ? 'correct' : 'wrong';
      revealAfterResponse = rep.round === 2;

      if (!correct) {
        lastOutcome = 'wrong';
        currentHadCorrection = true;
        recordCorrection(rep);
        return result(ROPE_ACTIONS.TRY_AGAIN, {
          outcome: 'wrong',
          advance: false,
          retrySameRep: true,
          replaySameCode: true,
          tacticalLearningEligible: false,
        });
      }

      metrics.correctResponses += 1;
      metrics.restackOpportunities += 1;
      phase = 'awaitingRestack';
      lastOutcome = 'correct';
      return result(ROPE_ACTIONS.RE_STACK, {
        outcome: 'correct',
        advance: false,
        requiresExplicitRestack: true,
        tacticalLearningEligible: false,
      });
    },

    recordRestack(observation) {
      if (phase !== 'awaitingRestack') throw new Error('Rope is not awaiting re-stack.');
      const observed = normalizeObservation(observation);
      if (observed.responseClass === 'unclear') {
        metrics.unclearRestacks += 1;
        return result(ROPE_ACTIONS.CLEAR_REP, {
          outcome: 'unclear',
          advance: false,
          tacticalLearningEligible: false,
        });
      }
      const organized = ['restack', 'ready'].includes(observed.responseClass);
      if (currentFirstRestackOutcome === null) currentFirstRestackOutcome = organized ? 'clean' : 'unfinished';
      if (!organized) {
        return result(ROPE_ACTIONS.RE_STACK, {
          outcome: 'unfinished',
          advance: false,
          tacticalLearningEligible: false,
        });
      }
      return finishRep();
    },

    continueToRoundTwo() {
      if (phase !== 'roundBreak' || roundIndex !== 0) {
        throw new Error('Round 2 can begin only after Rope Round 1 is complete.');
      }
      roundIndex = 1;
      repIndex = 0;
      phase = 'awaitingResponse';
      resetRepAttemptState();
      return result(null, { roundStarted: 2 });
    },

    getState() {
      return deepFreeze({
        mode: 'rope',
        round: roundIndex + 1,
        roundName: ROPE_ROUNDS[roundIndex]?.label ?? null,
        phase,
        repIndex,
        curriculumRepCount: queues[roundIndex]?.length ?? 0,
        currentRep: currentRep(),
        presentation: presentation(),
      });
    },

    getReadinessReport() {
      const clearResponses = metrics.clearResponses;
      const completedReps = metrics.completedReps;
      const reinforced = [...metrics.reinforcementByMapping.values()]
        .filter((entry) => entry.scheduled > 0 || entry.corrections > 0)
        .sort((a, b) => b.corrections - a.corrections
          || b.scheduled - a.scheduled
          || a.code.localeCompare(b.code))
        .map((entry) => ({ ...entry }));
      return deepFreeze({
        reportType: 'ropeObservableReadiness',
        complete: phase === 'complete',
        roundsCompleted: phase === 'complete' ? 2 : phase === 'roundBreak' ? 1 : roundIndex,
        cueResponseAccuracy: {
          correct: metrics.correctResponses,
          clear: clearResponses,
          ratio: clearResponses ? metrics.correctResponses / clearResponses : null,
        },
        correctFirstResponses: metrics.correctFirstResponses,
        clearFirstResponses: metrics.firstClearResponses,
        cleanRestacks: metrics.cleanRestacks,
        restackOpportunities: metrics.restackOpportunities,
        correctionsByCode: { ...metrics.correctionsByCode },
        extraRepsNeeded: metrics.extraRepsScheduled,
        extraRepsCompleted: metrics.extraRepsCompleted,
        mostReinforcedCodesAndDefenses: reinforced,
        observableRepsCompleted: completedReps,
        unclearResponses: metrics.unclearResponses,
        unclearRestacks: metrics.unclearRestacks,
      });
    },

    /** Rope teaching evidence is categorically ineligible as tactical memory. */
    toChallengeMemorySeed() {
      return null;
    },
  });
}
