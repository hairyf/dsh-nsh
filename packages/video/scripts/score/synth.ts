export const rate = 48_000;

// A single dry, unpitched switch contact. The local seed keeps each sound
// repeatable without depending on the music or on other keystrokes.
export function click(samples: Float32Array, first: number, enter: boolean) {
  let seed = first + 1;
  let cap = 0;
  let body = 0;
  const count = Math.min(rate * 0.024, samples.length / 2 - first);
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    cap += (seed / 2147483648 - cap) * (enter ? 0.32 : 0.41);
    body += (cap - body) * 0.1;
    const t = i / rate;
    const touch = (1 - Math.exp(-2400 * t)) * Math.exp(-290 * t);
    const v = (enter ? 0.05 : 0.038) * (cap - body) * touch;
    samples[2 * (first + i)] += v;
    samples[2 * (first + i) + 1] += v;
  }
}

// Interleaved 16-bit stereo PCM. Neither master is normalised on export.
export function encodeWave(samples: Float32Array) {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  samples.forEach((v, i) => wav.writeInt16LE(Math.round(v * 32767), 44 + 2 * i));
  return wav;
}
