import test from 'node:test';
import assert from 'node:assert/strict';

import {
  COMMITMENT_CLASSES,
  DEFAULT_VISION_CONFIG,
  FRAMING_REASONS,
  LANDMARK_INDEX,
  OBSERVABLE_CLASSES,
  classifyObservableResponse,
  createAnticipationDetector,
  createFrameSignals,
  createTrackingGate,
  evaluateFraming,
} from './vision-core.js';

function landmark(x, y, z = 0, visibility = 0.99) {
  return { x, y, z, visibility };
}

function neutralPose() {
  const pose = Array.from({ length: 33 }, () => landmark(0.5, 0.5));
  Object.assign(pose, {
    [LANDMARK_INDEX.nose]: landmark(0.5, 0.12, -0.2),
    [LANDMARK_INDEX.leftShoulder]: landmark(0.62, 0.26, -0.1),
    [LANDMARK_INDEX.rightShoulder]: landmark(0.38, 0.26, -0.1),
    [LANDMARK_INDEX.leftElbow]: landmark(0.68, 0.39, -0.08),
    [LANDMARK_INDEX.rightElbow]: landmark(0.32, 0.39, -0.08),
    [LANDMARK_INDEX.leftWrist]: landmark(0.62, 0.24, -0.14),
    [LANDMARK_INDEX.rightWrist]: landmark(0.38, 0.24, -0.14),
    [LANDMARK_INDEX.leftHip]: landmark(0.58, 0.52, 0),
    [LANDMARK_INDEX.rightHip]: landmark(0.42, 0.52, 0),
    [LANDMARK_INDEX.leftKnee]: landmark(0.59, 0.71, 0.02),
    [LANDMARK_INDEX.rightKnee]: landmark(0.41, 0.71, 0.02),
    [LANDMARK_INDEX.leftAnkle]: landmark(0.61, 0.88, 0.03),
    [LANDMARK_INDEX.rightAnkle]: landmark(0.39, 0.88, 0.03),
    [LANDMARK_INDEX.leftHeel]: landmark(0.62, 0.91, 0.03),
    [LANDMARK_INDEX.rightHeel]: landmark(0.38, 0.91, 0.03),
    [LANDMARK_INDEX.leftFoot]: landmark(0.66, 0.92, -0.03),
    [LANDMARK_INDEX.rightFoot]: landmark(0.34, 0.92, -0.03),
  });
  return pose;
}

function clonePose(pose) {
  return pose.map((point) => ({ ...point }));
}

function validSignals(overrides = {}) {
  const evidence = {
    parry: 0,
    slipLeft: 0,
    slipRight: 0,
    pull: 0,
    elbowTuckLeft: 0,
    elbowTuckRight: 0,
    highCover: 0,
    roll: 0,
    restack: 0,
    ready: 0,
    compromised: 0,
    ...(overrides.evidence ?? {}),
  };
  return {
    tracking: {
      lightingSufficient: true,
      bodyTracked: true,
      bodyInFrame: true,
      feetVisible: true,
      handsVisible: true,
      elbowsVisible: true,
      torsoVisible: true,
      hipsVisible: true,
      stepBack: false,
      ...(overrides.tracking ?? {}),
    },
    trackingConfidence: overrides.trackingConfidence ?? 1,
    motionMagnitude: overrides.motionMagnitude ?? 0.8,
    commitmentMagnitude: overrides.commitmentMagnitude ?? 0.9,
    neutral: overrides.neutral ?? false,
    evidence,
  };
}

test('vision vocabulary is explicit, stable, and includes UNCLEAR', () => {
  assert.deepEqual(OBSERVABLE_CLASSES, [
    'parry', 'slipLeft', 'slipRight', 'pull', 'elbowTuckLeft', 'elbowTuckRight',
    'highCover', 'roll', 'restack', 'ready', 'compromised', 'unclear',
  ]);
  assert.deepEqual(COMMITMENT_CLASSES, OBSERVABLE_CLASSES.slice(0, 8));
  assert.equal(new Set(Object.values(LANDMARK_INDEX)).size, Object.keys(LANDMARK_INDEX).length);
  assert.ok(Object.isFrozen(OBSERVABLE_CLASSES));
  assert.ok(Object.isFrozen(DEFAULT_VISION_CONFIG));
});

test('normalized landmark adapter produces a valid, frozen neutral baseline', () => {
  const pose = neutralPose();
  const signals = createFrameSignals({ landmarks: pose, worldLandmarks: pose, brightness: 0.7 });
  assert.equal(evaluateFraming(signals).valid, true);
  assert.equal(signals.source, 'normalized-pose-landmarks');
  assert.equal(signals.tracking.feetVisible, true);
  assert.equal(signals.tracking.handsVisible, true);
  assert.ok(signals.trackingConfidence > 0.95);
  assert.equal(signals.structure.leftHandHome, true);
  assert.equal(signals.structure.rightHandHome, true);
  assert.equal(signals.structure.reliable, true);
  assert.ok(Object.isFrozen(signals));
  assert.ok(Object.isFrozen(signals.geometry));
});

test('missing landmarks and low confidence fail closed to UNCLEAR', () => {
  const missing = createFrameSignals({ landmarks: [], brightness: 0.7 });
  const result = classifyObservableResponse(missing);
  assert.equal(result.responseClass, 'unclear');
  assert.equal(result.reason, 'FRAMING');
  assert.equal(result.framingReason, FRAMING_REASONS.BODY_OUT_OF_FRAME);

  const pose = neutralPose();
  pose[LANDMARK_INDEX.leftHip].visibility = 0.2;
  const weak = createFrameSignals({ landmarks: pose, worldLandmarks: pose, brightness: 0.7 });
  assert.equal(classifyObservableResponse(weak).responseClass, 'unclear');
});

test('landmark adapter detects a strong anatomical-left slip relative to baseline', () => {
  const basePose = neutralPose();
  const baseline = createFrameSignals({ landmarks: basePose, worldLandmarks: basePose, brightness: 0.7 });
  const moved = clonePose(basePose);
  // MediaPipe anatomical left is derived from shoulder labels, not hard-coded
  // screen left/right. In this fixture the athlete's left points to +x.
  moved[LANDMARK_INDEX.nose].x += 0.13;
  const signals = createFrameSignals({
    landmarks: moved,
    worldLandmarks: moved,
    brightness: 0.7,
    baseline,
  });
  const result = classifyObservableResponse(signals);
  assert.equal(result.responseClass, 'slipLeft');
  assert.equal(result.clear, true);
  assert.ok(result.confidence >= DEFAULT_VISION_CONFIG.confidenceThreshold);
});

test('every framing failure produces an exact actionable reason', () => {
  const cases = [
    [{ lightingSufficient: false }, FRAMING_REASONS.LIGHTING_LOST],
    [{ bodyInFrame: false }, FRAMING_REASONS.BODY_OUT_OF_FRAME],
    [{ stepBack: true }, FRAMING_REASONS.STEP_BACK],
    [{ feetVisible: false }, FRAMING_REASONS.FEET_NOT_VISIBLE],
    [{ handsVisible: false }, FRAMING_REASONS.HANDS_NOT_VISIBLE],
  ];
  for (const [tracking, reason] of cases) {
    const result = evaluateFraming(validSignals({ tracking }));
    assert.equal(result.valid, false);
    assert.equal(result.reason, reason);
  }
});

test('classifier exposes every coarse movement class using deterministic signals', () => {
  for (const responseClass of COMMITMENT_CLASSES) {
    const result = classifyObservableResponse(validSignals({ evidence: { [responseClass]: 0.96 } }));
    assert.equal(result.responseClass, responseClass);
    assert.equal(result.clear, true);
  }
  const compromised = classifyObservableResponse(validSignals({ evidence: { compromised: 0.96 } }));
  assert.equal(compromised.responseClass, 'compromised');
  const restack = classifyObservableResponse(
    validSignals({ evidence: { restack: 0.96 }, motionMagnitude: 0, commitmentMagnitude: 0, neutral: true }),
    { phase: 'recovery' },
  );
  assert.equal(restack.responseClass, 'restack');
  assert.equal(restack.structure.recovered, true);
  const ready = classifyObservableResponse(
    validSignals({ evidence: { ready: 0.96 }, motionMagnitude: 0, commitmentMagnitude: 0, neutral: true }),
    { phase: 'neutral' },
  );
  assert.equal(ready.responseClass, 'ready');
});

test('ambiguous and below-threshold evidence remains UNCLEAR', () => {
  const ambiguous = classifyObservableResponse(validSignals({ evidence: { parry: 0.9, slipLeft: 0.86 } }));
  assert.equal(ambiguous.responseClass, 'unclear');
  assert.equal(ambiguous.reason, 'AMBIGUOUS');

  const weak = classifyObservableResponse(validSignals({ evidence: { parry: 0.7 } }));
  assert.equal(weak.responseClass, 'unclear');
  assert.equal(weak.reason, 'LOW_CLASS_CONFIDENCE');
});

test('micro motion cannot become a clear defensive commitment', () => {
  const result = classifyObservableResponse(validSignals({
    evidence: { slipRight: 0.98 },
    motionMagnitude: 0.05,
    commitmentMagnitude: 0.98,
  }));
  assert.equal(result.responseClass, 'unclear');
  assert.equal(result.reason, 'MICRO_MOVEMENT');
});

test('tracking gate requires stable initial acquisition', () => {
  const gate = createTrackingGate({ acquireFrames: 3, reacquireFrames: 4 });
  const frame = validSignals({ evidence: { ready: 1 }, motionMagnitude: 0, neutral: true });
  assert.equal(gate.update(frame).greenLight, false);
  assert.equal(gate.update(frame).greenLight, false);
  const acquired = gate.update(frame, { timestampMs: 30 });
  assert.equal(acquired.greenLight, true);
  assert.equal(acquired.event.type, 'trackingAcquired');
  assert.equal(acquired.startAllowed, true);
});

test('tracking loss emits one immediate Coach Pause event and closes the combo', () => {
  const gate = createTrackingGate({ acquireFrames: 1, reacquireFrames: 3 });
  const good = validSignals({ evidence: { ready: 1 }, motionMagnitude: 0, neutral: true });
  gate.update(good);
  const feetLost = validSignals({ tracking: { feetVisible: false } });
  const lost = gate.update(feetLost, { active: true, timestampMs: 44 });
  assert.equal(lost.status, 'lost');
  assert.equal(lost.coachPause, true);
  assert.deepEqual(lost.event, {
    type: 'trackingPause',
    reason: FRAMING_REASONS.FEET_NOT_VISIBLE,
    timestampMs: 44,
    closeActiveCombo: true,
    freezeSession: true,
  });
  assert.equal(gate.update(feetLost, { active: true }).event, null);
});

test('tracking gate rejects one lucky frame and requires stable reacquisition', () => {
  const gate = createTrackingGate({ acquireFrames: 1, reacquireFrames: 3 });
  const good = validSignals({ evidence: { ready: 1 }, motionMagnitude: 0, neutral: true });
  const lost = validSignals({ tracking: { handsVisible: false } });
  gate.update(good);
  gate.update(lost, { active: true });
  assert.equal(gate.update(good, { active: true }).status, 'reacquiring');
  gate.update(lost, { active: true });
  assert.equal(gate.update(good, { active: true }).stableFrames, 1);
  assert.equal(gate.update(good, { active: true }).greenLight, false);
  const resumed = gate.update(good, { active: true, timestampMs: 90 });
  assert.equal(resumed.greenLight, true);
  assert.equal(resumed.event.type, 'trackingResumeReady');
  assert.equal(resumed.event.requiresCountdown, true);
  assert.equal(resumed.event.freshAttackRequired, true);
});

test('one held early commitment emits exactly one anticipation event', () => {
  const detector = createAnticipationDetector({ neutralFramesToRearm: 2 });
  const commitment = {
    responseClass: 'parry',
    clear: true,
    confidence: 0.94,
    motionMagnitude: 0.7,
    commitmentMagnitude: 0.9,
  };
  const first = detector.update(commitment, { timestampMs: 10 });
  assert.deepEqual(first.event, {
    type: 'anticipation',
    responseClass: 'parry',
    timestampMs: 10,
    scoreDelta: -1,
    hpDelta: 0,
    breakMultiplier: true,
  });
  assert.equal(detector.update(commitment, { timestampMs: 20 }).event, null);
  assert.equal(detector.update(commitment, { timestampMs: 30 }).event, null);
});

test('micro movement and UNCLEAR never trigger anticipation', () => {
  const detector = createAnticipationDetector();
  const micro = detector.update({
    responseClass: 'slipLeft',
    clear: true,
    confidence: 0.95,
    motionMagnitude: 0.05,
    commitmentMagnitude: 0.95,
  });
  assert.equal(micro.event, null);
  assert.equal(micro.armed, true);
  const uncertain = detector.update({
    responseClass: 'unclear',
    clear: false,
    confidence: 0.3,
    motionMagnitude: 0.8,
    commitmentMagnitude: 0.8,
  });
  assert.equal(uncertain.event, null);
  assert.equal(uncertain.armed, true);
});

test('anticipation re-arms only after stable explicit neutral frames', () => {
  const detector = createAnticipationDetector({ neutralFramesToRearm: 2 });
  const commitment = {
    responseClass: 'pull', clear: true, confidence: 0.95,
    motionMagnitude: 0.8, commitmentMagnitude: 0.95,
  };
  detector.update(commitment);
  detector.update({ responseClass: 'unclear', clear: false, neutral: true });
  assert.equal(detector.getState().armed, false);
  const neutral = {
    responseClass: 'ready', clear: true, confidence: 0.95,
    motionMagnitude: 0, commitmentMagnitude: 0, neutral: true,
  };
  assert.equal(detector.update(neutral).armed, false);
  assert.equal(detector.update(neutral).armed, true);
  assert.equal(detector.update(commitment).event.type, 'anticipation');
});

test('bell/rest/Coach Pause disabling produces no anticipation and resets latch', () => {
  const detector = createAnticipationDetector();
  const commitment = {
    responseClass: 'roll', clear: true, confidence: 0.95,
    motionMagnitude: 0.8, commitmentMagnitude: 0.95,
  };
  detector.update(commitment);
  assert.equal(detector.setEnabled(false).enabled, false);
  assert.equal(detector.update(commitment).event, null);
  assert.equal(detector.setEnabled(true).armed, true);
  assert.equal(detector.update(commitment).event.type, 'anticipation');
});

test('vision helpers reject invalid gate configuration', () => {
  assert.throws(() => createTrackingGate({ acquireFrames: 0 }), /positive integer/);
  assert.throws(() => createTrackingGate({ reacquireFrames: 1.5 }), /positive integer/);
  assert.throws(() => createAnticipationDetector({ neutralFramesToRearm: 0 }), /positive integer/);
});
