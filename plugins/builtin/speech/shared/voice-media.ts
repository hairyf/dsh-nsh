// NSH Sound accepts encoded bytes, up to five seconds per sound. Never write
// the Host's PCM to a file or assume each base64 frame has the same length.
export function* speechWavs(frames: string[], rate: number) {
  if (!Number.isInteger(rate) || rate < 8000 || rate > 96000) throw Error("Invalid rate");
  const pcm = new Uint8Array(rate * 2 * 4);
  let used = 0;
  function wav() {
    const out = new Uint8Array(44 + used);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x52494646); // RIFF
    view.setUint32(4, 36 + used, true);
    view.setUint32(8, 0x57415645); // WAVE
    view.setUint32(12, 0x666d7420); // fmt
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    view.setUint32(36, 0x64617461); // data
    view.setUint32(40, used, true);
    out.set(pcm.subarray(0, used), 44);
    used = 0;
    return out;
  }
  if (!frames.length) throw Error("Missing audio");
  for (const frame of frames) {
    const raw = atob(frame);
    if (!raw.length || raw.length % 2) throw Error("Invalid PCM");
    for (let i = 0; i < raw.length; i++) {
      pcm[used++] = raw.charCodeAt(i);
      if (used === pcm.length) yield wav();
    }
  }
  if (used) yield wav();
}

// The recognizer emits cumulative replacements, not deltas. Never submit
// a partial hypothesis (even if abort delivered a non-empty transcript).
export function utterance() {
  let final = "";
  let ended = false;
  return {
    result(text: string, isFinal: boolean) {
      if (!ended && isFinal) final = text.trim();
    },
    end(success: boolean) {
      if (ended) return "";
      ended = true;
      return success ? final : "";
    },
  };
}
