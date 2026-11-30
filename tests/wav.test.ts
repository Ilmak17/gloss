import assert from "node:assert/strict";
import { test } from "node:test";
import { appendSilence } from "../lib/wav";
import { pcmToWav } from "../lib/speko";

test("silence added to a clip lengthens it by exactly that long and leaves the voice as it was", () => {
  const voice = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const wav = new Uint8Array(pcmToWav(voice, 24000));
  const out = appendSilence(wav, .5);
  const view = new DataView(out.buffer, out.byteOffset);
  assert.equal(out.length, wav.length + 24000, "half a second of 24 kHz 16-bit mono");
  assert.equal(view.getUint32(4, true), out.length - 8);
  assert.equal(view.getUint32(40, true), voice.length + 24000);
  assert.deepEqual(out.slice(44, 52), voice);
  assert.ok(out.slice(52).every(b => b === 0));
});

test("audio that is not a plain WAV plays as it came", () => {
  const mp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x00, 1, 2, 3]);
  assert.equal(appendSilence(mp3, .5), mp3);
  const wav = new Uint8Array(pcmToWav(new Uint8Array(4), 24000));
  assert.equal(appendSilence(wav, 0), wav);
});
