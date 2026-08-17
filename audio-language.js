/**
 * EZ-DIT's permanent 1–6 compositional cue alphabet.
 *
 * Family identity lives in temporal/timbral shape. Target level changes only
 * the common base pitch register: head is exactly one octave above body.
 * Voices are intentionally centered (no panning) and use conservative gains.
 */

import { getStrikeDefinition } from "./defense-map.js";

export const TARGET_REGISTERS_HZ = Object.freeze({
  head: 720,
  body: 360,
});

const deepFreeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

// Every family has identifying information in its first voice at t=0. The
// patterns avoid square waves and stay short enough for live training.
export const AUDIO_FAMILY_SHAPES = deepFreeze({
  1: [
    { start: 0, duration: 0.078, type: "sine", from: 1.16, to: 0.98, gain: 0.13 },
    { start: 0.018, duration: 0.064, type: "triangle", from: 0.58, to: 0.5, gain: 0.05 },
  ],
  2: [
    { start: 0, duration: 0.07, type: "triangle", from: 0.76, to: 1.02, gain: 0.09 },
    { start: 0.058, duration: 0.102, type: "sine", from: 1.1, to: 0.9, gain: 0.125 },
  ],
  3: [
    { start: 0, duration: 0.142, type: "triangle", from: 0.67, to: 1.3, gain: 0.1 },
    { start: 0.068, duration: 0.098, type: "sine", from: 1.24, to: 0.82, gain: 0.07 },
  ],
  4: [
    { start: 0, duration: 0.105, type: "sine", from: 1.28, to: 0.7, gain: 0.095 },
    { start: 0.052, duration: 0.125, type: "triangle", from: 0.72, to: 1.14, gain: 0.085 },
    { start: 0.118, duration: 0.065, type: "sine", from: 1.08, to: 0.86, gain: 0.045 },
  ],
  5: [
    { start: 0, duration: 0.15, type: "sine", from: 0.54, to: 1.22, gain: 0.105 },
    { start: 0.032, duration: 0.12, type: "triangle", from: 0.42, to: 0.84, gain: 0.055 },
  ],
  6: [
    { start: 0, duration: 0.092, type: "triangle", from: 0.48, to: 0.92, gain: 0.075 },
    { start: 0.07, duration: 0.135, type: "sine", from: 0.62, to: 1.34, gain: 0.105 },
    { start: 0.126, duration: 0.075, type: "triangle", from: 0.9, to: 1.18, gain: 0.04 },
  ],
});

export function createCueVoices(code) {
  const strike = getStrikeDefinition(code);
  const register = TARGET_REGISTERS_HZ[strike.target];
  return deepFreeze(AUDIO_FAMILY_SHAPES[strike.number].map((voice) => ({
    start: voice.start,
    duration: voice.duration,
    type: voice.type,
    frequency: register * voice.from,
    endFrequency: register * voice.to,
    gain: voice.gain,
  })));
}

export function getCueDurationSeconds(code) {
  return Math.max(...createCueVoices(code).map((voice) => voice.start + voice.duration));
}
