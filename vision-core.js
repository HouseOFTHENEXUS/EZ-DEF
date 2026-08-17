/**
 * Pure, conservative interpretation helpers for Vol's on-device vision path.
 *
 * This module does not open a camera, touch the DOM, upload video, or claim to
 * judge boxing technique. `createFrameSignals` converts normalized pose output
 * into coarse geometric evidence. The remaining functions operate only on
 * those signals. Low-confidence, missing, or ambiguous evidence is UNCLEAR.
 */

export const LANDMARK_INDEX = Object.freeze({
  nose: 0,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftFoot: 31,
  rightFoot: 32,
});

export const OBSERVABLE_CLASSES = Object.freeze([
  'parry',
  'slipLeft',
  'slipRight',
  'pull',
  'elbowTuckLeft',
  'elbowTuckRight',
  'highCover',
  'roll',
  'restack',
  'ready',
  'compromised',
  'unclear',
]);

export const COMMITMENT_CLASSES = Object.freeze([
  'parry',
  'slipLeft',
  'slipRight',
  'pull',
  'elbowTuckLeft',
  'elbowTuckRight',
  'highCover',
  'roll',
]);

export const FRAMING_REASONS = Object.freeze({
  STEP_BACK: 'STEP BACK',
  FEET_NOT_VISIBLE: 'FEET NOT VISIBLE',
  HANDS_NOT_VISIBLE: 'HANDS NOT VISIBLE',
  BODY_OUT_OF_FRAME: 'BODY OUT OF FRAME',
  LIGHTING_LOST: 'LIGHTING LOST',
});

export const DEFAULT_VISION_CONFIG = deepFreeze({
  minimumVisibility: 0.65,
  minimumBrightness: 0.18,
  edgeMargin: 0.018,
  maximumSubjectHeight: 0.93,
  confidenceThreshold: 0.72,
  ambiguityMargin: 0.08,
  meaningfulMotionThreshold: 0.16,
  commitmentThreshold: 0.55,
  neutralFramesToRearm: 3,
});

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function clamp01(value) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function finitePoint(point) {
  return Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y));
}

function pointConfidence(point) {
  if (!finitePoint(point)) return 0;
  if (Number.isFinite(point.visibility)) return clamp01(point.visibility);
  if (Number.isFinite(point.presence)) return clamp01(point.presence);
  return 1;
}

function visible(point, minimumVisibility) {
  return finitePoint(point) && pointConfidence(point) >= minimumVisibility;
}

function pointAt(points, name) {
  return Array.isArray(points) ? points[LANDMARK_INDEX[name]] : undefined;
}

function distance2d(a, b) {
  if (!finitePoint(a) || !finitePoint(b)) return Number.NaN;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a, b) {
  if (!finitePoint(a) || !finitePoint(b)) return null;
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: (Number(a.z) + Number(b.z)) / 2 || 0,
  };
}

function scoreBetween(value, start, full) {
  if (!Number.isFinite(value) || full === start) return 0;
  return clamp01((value - start) / (full - start));
}

function mean(values) {
  const finite = values.filter(Number.isFinite);
  return finite.length ? finite.reduce((sum, value) => sum + value, 0) / finite.length : 0;
}

function relevantPoints(landmarks) {
  return Object.fromEntries(Object.keys(LANDMARK_INDEX).map((name) => [name, pointAt(landmarks, name)]));
}

function baselineGeometry(baseline) {
  if (!baseline || typeof baseline !== 'object') return null;
  return baseline.geometry ?? baseline;
}

function geometryFromLandmarks(landmarks, worldLandmarks) {
  const points = relevantPoints(landmarks);
  const world = relevantPoints(worldLandmarks);
  const shoulders = midpoint(points.leftShoulder, points.rightShoulder);
  const hips = midpoint(points.leftHip, points.rightHip);
  const shoulderSpan = distance2d(points.leftShoulder, points.rightShoulder);
  const torsoLength = distance2d(shoulders, hips);
  const scale = Math.max(shoulderSpan || 0, torsoLength || 0, 0.001);

  const anatomicalLeftX = Number.isFinite(shoulderSpan) && shoulderSpan > 0
    ? (points.leftShoulder.x - points.rightShoulder.x) / shoulderSpan
    : 1;
  const anatomicalLeftY = Number.isFinite(shoulderSpan) && shoulderSpan > 0
    ? (points.leftShoulder.y - points.rightShoulder.y) / shoulderSpan
    : 0;
  const headDx = finitePoint(points.nose) && shoulders ? points.nose.x - shoulders.x : 0;
  const headDy = finitePoint(points.nose) && shoulders ? points.nose.y - shoulders.y : 0;
  const headLateral = (headDx * anatomicalLeftX + headDy * anatomicalLeftY) / scale;

  const depthPoints = Array.isArray(worldLandmarks) && worldLandmarks.length >= 33 ? world : points;
  const depthShoulders = midpoint(depthPoints.leftShoulder, depthPoints.rightShoulder);
  const noseZ = Number(depthPoints.nose?.z);
  const headDepth = Number.isFinite(noseZ) && depthShoulders && Number.isFinite(depthShoulders.z)
    ? noseZ - depthShoulders.z
    : 0;

  const headVertical = finitePoint(points.nose) && shoulders
    ? (points.nose.y - shoulders.y) / scale
    : 0;
  const wristReachLeft = distance2d(points.leftWrist, points.leftShoulder) / scale;
  const wristReachRight = distance2d(points.rightWrist, points.rightShoulder) / scale;
  const elbowHipLeft = distance2d(points.leftElbow, points.leftHip) / scale;
  const elbowHipRight = distance2d(points.rightElbow, points.rightHip) / scale;
  const wristHeadLeft = distance2d(points.leftWrist, points.nose) / scale;
  const wristHeadRight = distance2d(points.rightWrist, points.nose) / scale;
  const torsoLean = shoulders && hips ? Math.abs(shoulders.x - hips.x) / scale : 0;

  const footXs = [points.leftAnkle?.x, points.rightAnkle?.x].filter(Number.isFinite);
  const bodyCenterX = shoulders && hips ? (shoulders.x + hips.x) / 2 : Number.NaN;
  const outsideBase = footXs.length === 2 && Number.isFinite(bodyCenterX)
    ? scoreBetween(
      Math.max(Math.min(...footXs) - bodyCenterX, bodyCenterX - Math.max(...footXs), 0) / scale,
      0.08,
      0.35,
    )
    : 0;

  const keyPoints = Object.fromEntries(
    Object.entries(points).map(([name, point]) => [name, finitePoint(point)
      ? { x: point.x, y: point.y, z: Number.isFinite(point.z) ? point.z : 0 }
      : null]),
  );

  return {
    shoulderSpan,
    torsoLength,
    scale,
    headLateral,
    headDepth,
    headVertical,
    wristReachLeft,
    wristReachRight,
    elbowHipLeft,
    elbowHipRight,
    wristHeadLeft,
    wristHeadRight,
    torsoLean,
    outsideBase,
    keyPoints,
  };
}

function poseDistance(geometry, baseline) {
  if (!geometry || !baseline?.keyPoints) return 0;
  const distances = [];
  for (const name of Object.keys(LANDMARK_INDEX)) {
    const current = geometry.keyPoints[name];
    const reference = baseline.keyPoints[name];
    if (finitePoint(current) && finitePoint(reference)) {
      distances.push(Math.hypot(
        current.x - reference.x,
        current.y - reference.y,
        (current.z || 0) - (reference.z || 0),
      ));
    }
  }
  // The largest tracked displacement is intentional: averaging over all 17
  // landmarks would incorrectly reduce a clear hand parry or head slip to
  // "micro motion" merely because the feet remained still.
  return (distances.length ? Math.max(...distances) : 0)
    / Math.max(geometry.scale || baseline.scale || 1, 0.001);
}

function evidenceFromGeometry(geometry, baseline) {
  if (!geometry || !baseline) {
    return {
      parry: 0,
      slipLeft: 0,
      slipRight: 0,
      pull: 0,
      elbowTuckLeft: 0,
      elbowTuckRight: 0,
      highCover: 0,
      roll: 0,
      ready: 0,
      restack: 0,
      compromised: clamp01(Math.max(geometry?.outsideBase || 0, scoreBetween(geometry?.torsoLean, 0.35, 0.7))),
    };
  }

  const lateralDelta = geometry.headLateral - baseline.headLateral;
  const depthDelta = geometry.headDepth - baseline.headDepth;
  const levelDrop = geometry.headVertical - baseline.headVertical;
  const leftReach = geometry.wristReachLeft - baseline.wristReachLeft;
  const rightReach = geometry.wristReachRight - baseline.wristReachRight;
  const leftTuck = baseline.elbowHipLeft - geometry.elbowHipLeft;
  const rightTuck = baseline.elbowHipRight - geometry.elbowHipRight;
  const displacement = poseDistance(geometry, baseline);
  const ready = clamp01(1 - displacement / 0.22);
  const lateralMagnitude = scoreBetween(Math.abs(lateralDelta), 0.14, 0.48);
  const dropMagnitude = scoreBetween(levelDrop, 0.1, 0.38);
  const uprightLateralFactor = 1 - dropMagnitude * 0.7;

  return {
    parry: scoreBetween(Math.max(leftReach, rightReach), 0.18, 0.65),
    slipLeft: scoreBetween(lateralDelta, 0.14, 0.48) * uprightLateralFactor,
    slipRight: scoreBetween(-lateralDelta, 0.14, 0.48) * uprightLateralFactor,
    pull: scoreBetween(depthDelta, 0.08, 0.32),
    elbowTuckLeft: scoreBetween(leftTuck, 0.1, 0.42),
    elbowTuckRight: scoreBetween(rightTuck, 0.1, 0.42),
    highCover: scoreBetween(1 - Math.max(geometry.wristHeadLeft, geometry.wristHeadRight), 0.35, 0.72),
    roll: Math.min(lateralMagnitude, dropMagnitude),
    ready,
    restack: ready,
    compromised: clamp01(Math.max(geometry.outsideBase, scoreBetween(geometry.torsoLean, 0.35, 0.7))),
  };
}

function structureFromGeometry(geometry, points, minimumVisibility) {
  const leftTracked = visible(points.leftWrist, minimumVisibility)
    && visible(points.leftElbow, minimumVisibility)
    && visible(points.nose, minimumVisibility);
  const rightTracked = visible(points.rightWrist, minimumVisibility)
    && visible(points.rightElbow, minimumVisibility)
    && visible(points.nose, minimumVisibility);
  // "Home" here is only coarse observable proximity of wrist to the head/
  // guard region. It is not a claim that the hand is technically perfect.
  const leftHandHomeConfidence = leftTracked
    ? scoreBetween(1.05 - geometry.wristHeadLeft, 0.08, 0.45)
    : 0;
  const rightHandHomeConfidence = rightTracked
    ? scoreBetween(1.05 - geometry.wristHeadRight, 0.08, 0.45)
    : 0;
  return {
    leftHandHome: leftTracked && leftHandHomeConfidence >= DEFAULT_VISION_CONFIG.confidenceThreshold,
    rightHandHome: rightTracked && rightHandHomeConfidence >= DEFAULT_VISION_CONFIG.confidenceThreshold,
    leftHandHomeConfidence,
    rightHandHomeConfidence,
    organized: false,
    recovered: false,
    reliable: leftTracked && rightTracked,
  };
}

/**
 * Convert a 33-landmark normalized pose into conservative, unitless signals.
 * The optional baseline should be a prior neutral signal (or its `.geometry`).
 * These heuristics are integration scaffolding, not real-world validation.
 */
export function createFrameSignals({ landmarks, worldLandmarks, brightness, baseline } = {}) {
  const config = DEFAULT_VISION_CONFIG;
  const points = relevantPoints(landmarks);
  const all = Array.isArray(landmarks)
    ? landmarks.filter((point) => visible(point, config.minimumVisibility))
    : [];
  const geometry = geometryFromLandmarks(landmarks, worldLandmarks);
  const reference = baselineGeometry(baseline);

  const torsoTracked = ['leftShoulder', 'rightShoulder', 'leftHip', 'rightHip']
    .every((name) => visible(points[name], config.minimumVisibility));
  const headTracked = visible(points.nose, config.minimumVisibility);
  const feetVisible = ['leftAnkle', 'rightAnkle', 'leftHeel', 'rightHeel', 'leftFoot', 'rightFoot']
    .every((name) => visible(points[name], config.minimumVisibility));
  const handsVisible = ['leftWrist', 'rightWrist', 'leftElbow', 'rightElbow']
    .every((name) => visible(points[name], config.minimumVisibility));
  const bodyTracked = torsoTracked && headTracked;
  const bodyPoints = ['nose', 'leftShoulder', 'rightShoulder', 'leftHip', 'rightHip']
    .map((name) => points[name]);
  const bodyInBounds = bodyTracked && bodyPoints.every((point) => (
    point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1
  ));
  const yValues = all.map((point) => point.y).filter(Number.isFinite);
  const subjectHeight = yValues.length ? Math.max(...yValues) - Math.min(...yValues) : 0;
  const nearEdge = bodyTracked && bodyPoints.some((point) => (
    point.x <= config.edgeMargin || point.x >= 1 - config.edgeMargin
      || point.y <= config.edgeMargin || point.y >= 1 - config.edgeMargin
  ));
  const stepBack = bodyInBounds && (subjectHeight > config.maximumSubjectHeight || nearEdge);
  const lightingSufficient = Number.isFinite(brightness) && brightness >= config.minimumBrightness;
  const visibilityValues = Object.values(points).map(pointConfidence);
  const trackingConfidence = mean(visibilityValues);
  const evidence = evidenceFromGeometry(geometry, reference);
  const motionMagnitude = reference ? poseDistance(geometry, reference) : 0;
  const commitmentMagnitude = Math.max(...COMMITMENT_CLASSES.map((name) => evidence[name] || 0));
  const neutral = Boolean(reference && evidence.ready >= config.confidenceThreshold
    && motionMagnitude < config.meaningfulMotionThreshold);
  const structure = structureFromGeometry(geometry, points, config.minimumVisibility);
  structure.organized = neutral;

  return deepFreeze({
    schemaVersion: 1,
    source: 'normalized-pose-landmarks',
    tracking: {
      lightingSufficient,
      bodyTracked,
      bodyInFrame: bodyInBounds,
      feetVisible,
      handsVisible,
      elbowsVisible: handsVisible,
      torsoVisible: torsoTracked,
      hipsVisible: torsoTracked,
      stepBack,
      subjectHeight,
    },
    trackingConfidence,
    evidence,
    motionMagnitude,
    commitmentMagnitude,
    neutral,
    structure,
    geometry,
  });
}

/** Return the first actionable framing failure, plus all current failures. */
export function evaluateFraming(signals) {
  const tracking = signals?.tracking ?? signals?.framing ?? {};
  const reasons = [];
  if (!tracking.lightingSufficient) reasons.push(FRAMING_REASONS.LIGHTING_LOST);
  if (!tracking.bodyTracked || !tracking.bodyInFrame || !tracking.torsoVisible || !tracking.hipsVisible) {
    reasons.push(FRAMING_REASONS.BODY_OUT_OF_FRAME);
  } else {
    if (tracking.stepBack) reasons.push(FRAMING_REASONS.STEP_BACK);
    if (!tracking.feetVisible) reasons.push(FRAMING_REASONS.FEET_NOT_VISIBLE);
    if (!tracking.handsVisible || !tracking.elbowsVisible) reasons.push(FRAMING_REASONS.HANDS_NOT_VISIBLE);
  }
  const uniqueReasons = [...new Set(reasons)];
  return deepFreeze({
    valid: uniqueReasons.length === 0,
    reason: uniqueReasons[0] ?? null,
    reasons: uniqueReasons,
    confidence: clamp01(signals?.trackingConfidence),
  });
}

function unclear(reason, confidence = 0, framingReason = null, signals = null) {
  return deepFreeze({
    responseClass: 'unclear',
    observableClass: 'unclear',
    confidence: clamp01(confidence),
    clear: false,
    reason,
    framingReason,
    motionMagnitude: clamp01(signals?.motionMagnitude),
    commitmentMagnitude: clamp01(signals?.commitmentMagnitude),
    neutral: false,
    structure: deepFreeze({
      ...(signals?.structure ?? {}),
      organized: false,
      recovered: false,
      reliable: false,
    }),
  });
}

/**
 * Classify one coarse observable response from normalized signals. Ambiguous
 * winners and sub-threshold motion fail closed to UNCLEAR.
 */
export function classifyObservableResponse(signals, {
  confidenceThreshold = DEFAULT_VISION_CONFIG.confidenceThreshold,
  ambiguityMargin = DEFAULT_VISION_CONFIG.ambiguityMargin,
  meaningfulMotionThreshold = DEFAULT_VISION_CONFIG.meaningfulMotionThreshold,
  phase = 'response',
} = {}) {
  const framing = evaluateFraming(signals);
  if (!framing.valid) return unclear('FRAMING', framing.confidence, framing.reason, signals);

  const trackingConfidence = clamp01(signals?.trackingConfidence);
  if (trackingConfidence < confidenceThreshold) return unclear('LOW_TRACKING_CONFIDENCE', trackingConfidence, null, signals);

  const evidence = signals?.evidence ?? {};
  const candidates = phase === 'recovery'
    ? ['restack', 'compromised']
    : phase === 'neutral'
      ? ['ready', 'compromised']
      : [...COMMITMENT_CLASSES, 'compromised'];
  const ranked = candidates
    .map((name) => ({ name, score: clamp01(evidence[name]) }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const winner = ranked[0] ?? { name: 'unclear', score: 0 };
  const runnerUp = ranked[1]?.score ?? 0;
  const confidence = winner.score * trackingConfidence;

  if (confidence < confidenceThreshold) return unclear('LOW_CLASS_CONFIDENCE', confidence, null, signals);
  if (winner.score - runnerUp < ambiguityMargin) return unclear('AMBIGUOUS', confidence, null, signals);
  if (COMMITMENT_CLASSES.includes(winner.name)
    && clamp01(signals?.motionMagnitude) < meaningfulMotionThreshold) {
    return unclear('MICRO_MOVEMENT', confidence, null, signals);
  }

  const recovered = winner.name === 'restack' || winner.name === 'ready';
  return deepFreeze({
    responseClass: winner.name,
    observableClass: winner.name,
    confidence,
    clear: true,
    reason: null,
    framingReason: null,
    motionMagnitude: clamp01(signals?.motionMagnitude),
    commitmentMagnitude: clamp01(signals?.commitmentMagnitude ?? winner.score),
    neutral: Boolean(signals?.neutral),
    structure: {
      ...(signals?.structure ?? {}),
      organized: recovered || Boolean(signals?.structure?.organized),
      recovered,
      reliable: signals?.structure?.reliable !== false,
    },
  });
}

/**
 * Require consecutive good frames before initial GREEN LIGHT and a longer,
 * independent streak after loss. The first bad frame after READY emits an
 * immediate trackingPause event suitable for Coach Pause orchestration.
 */
export function createTrackingGate({ acquireFrames = 5, reacquireFrames = 8 } = {}) {
  if (!Number.isInteger(acquireFrames) || acquireFrames < 1) {
    throw new RangeError('acquireFrames must be a positive integer.');
  }
  if (!Number.isInteger(reacquireFrames) || reacquireFrames < 1) {
    throw new RangeError('reacquireFrames must be a positive integer.');
  }

  let status = 'searching';
  let stableFrames = 0;
  let everReady = false;
  let lossReason = null;

  function snapshot(event = null, framing = null, active = false) {
    const requiredFrames = everReady && status !== 'ready' ? reacquireFrames : acquireFrames;
    return deepFreeze({
      status,
      greenLight: status === 'ready',
      startAllowed: status === 'ready',
      coachPause: Boolean(active && everReady && status !== 'ready'),
      stableFrames,
      requiredFrames,
      reason: lossReason,
      framing,
      event,
    });
  }

  return Object.freeze({
    update(signals, { active = false, timestampMs = null } = {}) {
      const framing = evaluateFraming(signals);
      if (!framing.valid) {
        stableFrames = 0;
        lossReason = framing.reason;
        let event = null;
        if (status === 'ready') {
          status = 'lost';
          event = deepFreeze({
            type: 'trackingPause',
            reason: lossReason,
            timestampMs,
            closeActiveCombo: true,
            freezeSession: Boolean(active),
          });
        } else if (everReady) {
          status = 'lost';
        } else {
          status = 'searching';
        }
        return snapshot(event, framing, active);
      }

      lossReason = null;
      if (status === 'ready') return snapshot(null, framing, active);
      stableFrames += 1;
      const target = everReady ? reacquireFrames : acquireFrames;
      status = everReady ? 'reacquiring' : 'acquiring';
      if (stableFrames < target) return snapshot(null, framing, active);

      status = 'ready';
      stableFrames = target;
      const type = everReady ? 'trackingResumeReady' : 'trackingAcquired';
      const event = deepFreeze({
        type,
        timestampMs,
        requiresCountdown: everReady,
        freshAttackRequired: everReady,
      });
      everReady = true;
      return snapshot(event, framing, active);
    },

    reset() {
      status = 'searching';
      stableFrames = 0;
      everReady = false;
      lossReason = null;
    },

    getState() {
      return snapshot();
    },
  });
}

/**
 * Latch one anticipation event per held, clear commitment. UNCLEAR and small
 * rhythmic motion never penalize and never silently re-arm the detector.
 */
export function createAnticipationDetector({
  commitmentThreshold = DEFAULT_VISION_CONFIG.commitmentThreshold,
  meaningfulMotionThreshold = DEFAULT_VISION_CONFIG.meaningfulMotionThreshold,
  neutralFramesToRearm = DEFAULT_VISION_CONFIG.neutralFramesToRearm,
} = {}) {
  if (!Number.isInteger(neutralFramesToRearm) || neutralFramesToRearm < 1) {
    throw new RangeError('neutralFramesToRearm must be a positive integer.');
  }
  let enabled = true;
  let armed = true;
  let neutralFrames = 0;
  let heldClass = null;

  function state(event = null) {
    return deepFreeze({ enabled, armed, neutralFrames, heldClass, event });
  }

  return Object.freeze({
    update(observation, { active = true, timestampMs = null } = {}) {
      if (!enabled || !active) return state();
      const responseClass = observation?.responseClass ?? observation?.observableClass ?? 'unclear';
      const confidence = clamp01(observation?.confidence);
      const motionMagnitude = clamp01(observation?.motionMagnitude);
      const commitmentMagnitude = clamp01(
        observation?.commitmentMagnitude ?? (COMMITMENT_CLASSES.includes(responseClass) ? confidence : 0),
      );
      const clearCommitment = COMMITMENT_CLASSES.includes(responseClass)
        && observation?.clear !== false
        && confidence >= DEFAULT_VISION_CONFIG.confidenceThreshold
        && motionMagnitude >= meaningfulMotionThreshold
        && commitmentMagnitude >= commitmentThreshold;

      if (clearCommitment) {
        neutralFrames = 0;
        if (!armed) return state();
        armed = false;
        heldClass = responseClass;
        return state(deepFreeze({
          type: 'anticipation',
          responseClass,
          timestampMs,
          scoreDelta: -1,
          hpDelta: 0,
          breakMultiplier: true,
        }));
      }

      // Re-arming requires explicit, clear neutral evidence. UNCLEAR is never
      // interpreted as a return to ready stance.
      const explicitNeutral = observation?.neutral === true
        && responseClass === 'ready'
        && observation?.clear !== false;
      if (!armed && explicitNeutral) {
        neutralFrames += 1;
        if (neutralFrames >= neutralFramesToRearm) {
          armed = true;
          heldClass = null;
          neutralFrames = neutralFramesToRearm;
        }
      } else if (!armed) {
        neutralFrames = 0;
      }
      return state();
    },

    setEnabled(nextEnabled) {
      enabled = Boolean(nextEnabled);
      // Bell/rest/Coach Pause boundaries discard any held camera commitment;
      // re-enabling begins a fresh observation period.
      armed = enabled;
      neutralFrames = 0;
      heldClass = null;
      return state();
    },

    reset() {
      enabled = true;
      armed = true;
      neutralFrames = 0;
      heldClass = null;
      return state();
    },

    getState() {
      return state();
    },
  });
}
