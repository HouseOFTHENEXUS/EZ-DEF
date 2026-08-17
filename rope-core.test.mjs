import test from 'node:test';
import assert from 'node:assert/strict';

import { STRIKE_CODES, getDefenseOptions } from './defense-map.js';
import {
  ROPE_ACTIONS,
  ROPE_PHASES,
  ROPE_ROUNDS,
  createRopeCurriculum,
  createRopeSession,
} from './rope-core.js';

function correctObservation(rep, stance = 'orthodox', optionIndex = 0) {
  const option = rep.assignedDefense
    ?? getDefenseOptions(rep.code, { volStance: stance })[optionIndex];
  return {
    responseClass: option.responseClass,
    confidence: 0.95,
    oppositeHandHome: option.requires?.oppositeHandHome === true,
  };
}

function completeCurrentRep(session, { stance = 'orthodox', optionIndex = 0 } = {}) {
  const rep = session.getCurrentRep();
  session.recordCuePlayed();
  const response = session.recordResponse(correctObservation(rep, stance, optionIndex));
  assert.equal(response.action, ROPE_ACTIONS.RE_STACK);
  return session.recordRestack({ responseClass: 'restack', confidence: 0.95 });
}

function completeRoundOne(session, stance = 'orthodox') {
  while (session.getState().phase === 'awaitingResponse'
    || session.getState().phase === 'awaitingRestack') {
    if (session.getState().phase === 'awaitingResponse') {
      const rep = session.getCurrentRep();
      session.recordCuePlayed();
      session.recordResponse(correctObservation(rep, stance));
    } else {
      session.recordRestack('restack');
    }
  }
  assert.equal(session.getState().phase, 'roundBreak');
}

function completeRoundTwo(session, stance = 'orthodox') {
  while (session.getState().phase !== 'complete') completeCurrentRep(session, { stance });
}

test('Rope declares exactly two curriculum rounds and no challenge concepts', () => {
  assert.deepEqual(ROPE_ROUNDS.map((round) => round.id), ['coach', 'release']);
  assert.deepEqual(ROPE_PHASES, ['awaitingResponse', 'awaitingRestack', 'roundBreak', 'complete']);
  assert.equal(ROPE_ROUNDS.length, 2);
  const session = createRopeSession();
  const serialized = JSON.stringify(session.getState());
  for (const forbidden of ['"hp"', '"score"', '"multiplier"', '"intent"']) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }
});

test('Round 1 systematically covers all 12 codes and every canonical defense option', () => {
  const curriculum = createRopeCurriculum({ volStance: 'orthodox' });
  assert.equal(curriculum.rounds.length, 2);
  const coach = curriculum.rounds[0].reps;
  assert.equal(coach.length, 13, '1H has two options and the other eleven codes have one');
  assert.deepEqual([...new Set(coach.map((rep) => rep.code))], STRIKE_CODES);
  for (const code of STRIKE_CODES) {
    const expected = getDefenseOptions(code, { volStance: 'orthodox' })
      .map((option) => `${option.type}:${option.responseClass}`);
    const actual = coach.filter((rep) => rep.code === code).map((rep) => rep.assignedDefenseKey);
    assert.deepEqual(actual, expected, code);
  }
});

test('Round 1 exposes code and assigned solution before sound', () => {
  const session = createRopeSession();
  const rep = session.getCurrentRep();
  const view = session.getPresentation();
  assert.equal(view.roundName, 'COACH');
  assert.equal(view.visibleCode, rep.code);
  assert.equal(view.visibleDefenseAssignment, rep.assignedDefenseLabel);
  assert.equal(view.soundFirst, false);
});

test('Round 1 grades the assigned solution, not merely any valid solution', () => {
  const session = createRopeSession({ volStance: 'orthodox' });
  const assigned = session.getCurrentRep();
  assert.equal(assigned.code, '1H');
  assert.equal(assigned.assignedDefense.type, 'outsideSlip');
  session.recordCuePlayed();
  const wrong = session.recordResponse({ responseClass: 'parry', confidence: 0.98 });
  assert.equal(wrong.action, ROPE_ACTIONS.TRY_AGAIN);
  assert.equal(wrong.retrySameRep, true);
  assert.equal(session.getCurrentRep().id, assigned.id);

  session.recordCuePlayed();
  const corrected = session.recordResponse(correctObservation(assigned));
  assert.equal(corrected.action, ROPE_ACTIONS.RE_STACK);
  assert.equal(session.getCurrentRep().id, assigned.id);
});

test('WRONG retries the same item and schedules a later weak-link repetition', () => {
  const session = createRopeSession();
  const first = session.getCurrentRep();
  const baseCount = session.getState().curriculumRepCount;
  session.recordCuePlayed();
  const wrong = session.recordResponse('roll');
  assert.equal(wrong.replaySameCode, true);
  assert.equal(session.getCurrentRep().id, first.id);
  assert.equal(session.getState().curriculumRepCount, baseCount + 1);

  session.recordCuePlayed();
  session.recordResponse(correctObservation(first));
  session.recordRestack('ready');
  assert.notEqual(session.getCurrentRep().id, first.id, 'immediate retry completed');
  const report = session.getReadinessReport();
  assert.equal(report.correctionsByCode['1H'], 1);
  assert.equal(report.extraRepsNeeded, 1);
  assert.equal(report.mostReinforcedCodesAndDefenses[0].code, '1H');
});

test('UNCLEAR is neutral and does not reveal or schedule a correction', () => {
  const session = createRopeSession();
  const first = session.getCurrentRep();
  const count = session.getState().curriculumRepCount;
  session.recordCuePlayed();
  const result = session.recordResponse({ responseClass: 'unclear', confidence: 0.2 });
  assert.equal(result.action, ROPE_ACTIONS.CLEAR_REP);
  assert.equal(result.outcome, 'unclear');
  assert.equal(result.advance, false);
  assert.equal(result.tacticalLearningEligible, false);
  assert.equal(session.getCurrentRep().id, first.id);
  assert.equal(session.getState().curriculumRepCount, count);
  assert.equal(session.getReadinessReport().correctionsByCode['1H'], 0);
});

test('correct defense cannot advance without an explicit organized re-stack', () => {
  const session = createRopeSession();
  const first = session.getCurrentRep();
  session.recordCuePlayed();
  const defense = session.recordResponse(correctObservation(first));
  assert.equal(defense.requiresExplicitRestack, true);
  assert.equal(session.getState().phase, 'awaitingRestack');
  assert.equal(session.getCurrentRep().id, first.id);

  const unclear = session.recordRestack('unclear');
  assert.equal(unclear.action, ROPE_ACTIONS.CLEAR_REP);
  assert.equal(session.getCurrentRep().id, first.id);
  const unfinished = session.recordRestack('compromised');
  assert.equal(unfinished.action, ROPE_ACTIONS.RE_STACK);
  assert.equal(session.getCurrentRep().id, first.id);
  const complete = session.recordRestack('restack');
  assert.equal(complete.action, ROPE_ACTIONS.NEXT_REP);
  assert.notEqual(session.getCurrentRep().id, first.id);
  assert.equal(session.getReadinessReport().cleanRestacks, 0, 'first clear restack was unfinished');
});

test('body-shield assignment requires observable opposite-hand-home evidence', () => {
  const session = createRopeSession();
  while (session.getCurrentRep().code !== '1B') completeCurrentRep(session);
  const bodyRep = session.getCurrentRep();
  assert.equal(bodyRep.assignedDefense.type, 'bodyShield');
  session.recordCuePlayed();
  const wrong = session.recordResponse({
    responseClass: bodyRep.assignedDefense.responseClass,
    oppositeHandHome: false,
  });
  assert.equal(wrong.outcome, 'wrong');
  session.recordCuePlayed();
  const correct = session.recordResponse({
    responseClass: bodyRep.assignedDefense.responseClass,
    oppositeHandHome: true,
  });
  assert.equal(correct.outcome, 'correct');
});

test('body shield can consume conservative per-hand structure evidence', () => {
  const session = createRopeSession({ volStance: 'orthodox' });
  while (session.getCurrentRep().code !== '1B') completeCurrentRep(session);
  const bodyRep = session.getCurrentRep();
  assert.equal(bodyRep.assignedDefense.incomingHand, 'left');
  session.recordCuePlayed();
  const correct = session.recordResponse({
    responseClass: bodyRep.assignedDefense.responseClass,
    structure: {
      leftHandHome: false,
      rightHandHome: true,
      reliable: true,
    },
  });
  assert.equal(correct.outcome, 'correct');
});

test('Round 1 completes by curriculum pass rather than a timer', () => {
  const session = createRopeSession();
  completeRoundOne(session);
  const state = session.getState();
  assert.equal(state.phase, 'roundBreak');
  assert.equal(state.round, 1);
  assert.equal('remainingMs' in state, false);
  assert.equal('roundEndsAt' in state, false);
  const transition = session.continueToRoundTwo();
  assert.equal(transition.roundStarted, 2);
  assert.equal(session.getState().roundName, 'RELEASE');
});

test('Round 2 is sound-first and hides code until a clear response', () => {
  const session = createRopeSession();
  completeRoundOne(session);
  session.continueToRoundTwo();
  assert.equal(session.getCurrentRep().code, '1H', 'ground truth remains available to the sound engine');
  const before = session.getPresentation();
  assert.equal(before.soundFirst, true);
  assert.equal(before.visibleCode, null);
  assert.equal(before.visibleDefenseAssignment, null);

  session.recordCuePlayed();
  const unclear = session.recordResponse('unclear');
  assert.equal(unclear.presentation.visibleCode, null, 'uncertainty does not leak the answer');
  session.recordCuePlayed();
  const wrong = session.recordResponse('roll');
  assert.equal(wrong.presentation.visibleCode, '1H');
  assert.equal(wrong.presentation.result, 'wrong');
  assert.ok(wrong.presentation.visibleDefenseOptions.includes('PARRY'));
  assert.equal(wrong.action, ROPE_ACTIONS.TRY_AGAIN);
});

test('Round 2 accepts any canonical valid defense and still requires re-stack', () => {
  const session = createRopeSession({ volStance: 'orthodox' });
  completeRoundOne(session);
  session.continueToRoundTwo();
  const rep = session.getCurrentRep();
  assert.equal(rep.code, '1H');
  session.recordCuePlayed();
  const parry = session.recordResponse({ responseClass: 'parry', confidence: 0.98 });
  assert.equal(parry.outcome, 'correct');
  assert.equal(parry.action, ROPE_ACTIONS.RE_STACK);
  assert.equal(parry.presentation.visibleCode, '1H');
  assert.equal(session.getCurrentRep().id, rep.id);
  session.recordRestack('ready');
  assert.notEqual(session.getCurrentRep().id, rep.id);
});

test('Round 2 wrong response reveals, retries, and adds later reinforcement', () => {
  const session = createRopeSession();
  completeRoundOne(session);
  session.continueToRoundTwo();
  const first = session.getCurrentRep();
  const baseCount = session.getState().curriculumRepCount;
  session.recordCuePlayed();
  const wrong = session.recordResponse('highCover');
  assert.equal(wrong.presentation.visibleCode, first.code);
  assert.equal(wrong.retrySameRep, true);
  assert.equal(session.getCurrentRep().id, first.id);
  assert.equal(session.getState().curriculumRepCount, baseCount + 1);
});

test('Rope finishes after Round 2 with no third round', () => {
  const session = createRopeSession();
  completeRoundOne(session);
  session.continueToRoundTwo();
  completeRoundTwo(session);
  const state = session.getState();
  assert.equal(state.phase, 'complete');
  assert.equal(state.round, 2);
  assert.equal(session.getPresentation(), null);
  assert.throws(() => session.continueToRoundTwo(), /only after Rope Round 1/);
});

test('readiness report contains observable metrics without fight scoring claims', () => {
  const session = createRopeSession();
  completeCurrentRep(session);
  const report = session.getReadinessReport();
  assert.equal(report.reportType, 'ropeObservableReadiness');
  assert.equal(report.correctFirstResponses, 1);
  assert.equal(report.cleanRestacks, 1);
  assert.equal(report.observableRepsCompleted, 1);
  assert.equal(report.cueResponseAccuracy.correct, 1);
  assert.equal(report.cueResponseAccuracy.clear, 1);
  assert.equal(report.cueResponseAccuracy.ratio, 1);
  const serialized = JSON.stringify(report).toLowerCase();
  for (const forbidden of ['"hp"', '"score"', 'multiplier', 'understood', 'technique quality']) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }
});

test('Rope teaching data can never seed challenge tactical memory', () => {
  const session = createRopeSession();
  completeCurrentRep(session);
  assert.equal(session.toChallengeMemorySeed(), null);
  assert.equal(session.getReadinessReport().tacticalMemory, undefined);
});

test('Rope validates state transitions and stance inputs', () => {
  assert.throws(() => createRopeSession({ volStance: 'mix' }), /orthodox or southpaw/);
  const session = createRopeSession();
  assert.throws(() => session.recordRestack('ready'), /not awaiting re-stack/);
  assert.throws(() => session.continueToRoundTwo(), /only after Rope Round 1/);
  assert.throws(() => session.recordResponse(null), /observation/);
  const rep = session.getCurrentRep();
  session.recordCuePlayed();
  session.recordResponse(correctObservation(rep));
  assert.throws(() => session.recordCuePlayed(), /awaiting a response/);
});
