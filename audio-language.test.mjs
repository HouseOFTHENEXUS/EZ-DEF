import test from "node:test";
import assert from "node:assert/strict";

import {
  AUDIO_FAMILY_SHAPES,
  TARGET_REGISTERS_HZ,
  createCueVoices,
  getCueDurationSeconds,
} from "./audio-language.js";

test("all six audio families are frozen, onset-identifiable, and phone-safe", () => {
  assert.deepEqual(Object.keys(AUDIO_FAMILY_SHAPES), ["1", "2", "3", "4", "5", "6"]);
  assert.ok(Object.isFrozen(AUDIO_FAMILY_SHAPES));
  for (const shape of Object.values(AUDIO_FAMILY_SHAPES)) {
    assert.equal(shape[0].start, 0);
    assert.ok(shape.every((voice) => ["sine", "triangle"].includes(voice.type)));
    assert.ok(shape.every((voice) => voice.gain > 0 && voice.gain <= 0.13));
  }
});

test("H and B preserve family shape and differ only by the shared octave register", () => {
  assert.equal(TARGET_REGISTERS_HZ.head / TARGET_REGISTERS_HZ.body, 2);
  for (let family = 1; family <= 6; family += 1) {
    const head = createCueVoices(`${family}H`);
    const body = createCueVoices(`${family}B`);
    assert.equal(head.length, body.length);
    head.forEach((voice, index) => {
      const low = body[index];
      assert.equal(voice.frequency / low.frequency, 2);
      assert.equal(voice.endFrequency / low.endFrequency, 2);
      assert.deepEqual(
        { ...voice, frequency: 0, endFrequency: 0 },
        { ...low, frequency: 0, endFrequency: 0 },
      );
    });
    assert.equal(getCueDurationSeconds(`${family}H`), getCueDurationSeconds(`${family}B`));
  }
});

test("all 12 cues remain in conservative audible ranges", () => {
  for (let family = 1; family <= 6; family += 1) {
    for (const level of ["H", "B"]) {
      const voices = createCueVoices(`${family}${level}`);
      assert.ok(voices.every((voice) => voice.frequency >= 151 && voice.frequency <= 922));
      assert.ok(voices.every((voice) => voice.endFrequency >= 180 && voice.endFrequency <= 965));
      assert.ok(getCueDurationSeconds(`${family}${level}`) <= 0.21);
    }
  }
});
