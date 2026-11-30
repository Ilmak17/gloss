/**
 * Adds silence to the end of a 16-bit PCM WAV clip, in seconds. A pause that is
 * part of the sound follows playback everywhere by itself: pausing, seeking and
 * speed need nothing special. Any other audio is returned as it came.
 */
export function appendSilence(wav: Uint8Array, seconds: number): Uint8Array {
  if (seconds <= 0 || wav.length < 44) return wav;
  const head = new DataView(wav.buffer, wav.byteOffset, 44);
  const tag = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE" || tag(36) !== "data" || head.getUint16(34, true) !== 16) return wav;
  const frame = head.getUint16(32, true);
  const silence = Math.round(seconds * head.getUint32(24, true)) * frame;
  const out = new Uint8Array(wav.length + silence);
  out.set(wav);
  const view = new DataView(out.buffer);
  view.setUint32(4, out.length - 8, true);
  view.setUint32(40, head.getUint32(40, true) + silence, true);
  return out;
}
