const tau = 2 * Math.PI;
const { sin, cos, exp } = Math;

function smooth(x: number) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

// Subpixel splats avoid tiny dots blinking as they cross a pixel boundary.
function grain(
  { width, height, data }: ImageData,
  x: number,
  y: number,
  radius: number,
  light: number,
) {
  const right = Math.min(width - 1, Math.floor(x + radius));
  const bottom = Math.min(height - 1, Math.floor(y + radius));
  const inv = 1 / (radius * radius);
  for (let j = Math.max(0, Math.ceil(y - radius)); j <= bottom; j++) {
    const row = 1 - (j - y) ** 2 * inv;
    for (let i = Math.max(0, Math.ceil(x - radius)); i <= right; i++) {
      const f = row - (i - x) ** 2 * inv;
      if (f <= 0) continue;
      const p = 4 * (j * width + i);
      data[p] = data[p + 1] = data[p + 2] = 255;
      data[p + 3] += light * f * f;
    }
  }
}

export function drawField(image: ImageData, progress: number, flowing = false) {
  const { width, height } = image;
  const scale = Math.sqrt((width * height) / (1440 * 400));
  // Begin with both crests raised for the static poster.
  const phase = tau * progress;
  let state = 7483;
  const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;

  // Each bank is a single folded sheet. Near rows spread into loose spray;
  // grazing angles concentrate the light without drawing any solid lines.
  for (const side of [-1, 1]) {
    const t = 2.1 + (flowing ? 0.17 * sin(phase + side) : phase) + side * 0.74;
    for (let row = 0; row < 110; row++) {
      const z = row / 110;
      const front = smooth((z - 0.55) / 0.45);
      const spacing = 2.3 + z * z * 3.8;
      const offset = random();
      const drift = 0.008 * sin(t + 5 * z);
      const crest = 0.4 + 0.085 * sin(4.6 * z + side) + 0.032 * sin(t + z * 5);
      const focus = 0.29 + 0.71 * exp(-13 * (z - 0.37) ** 2);
      // Keep the banner's crests close to their resting positions. Each depth
      // layer traces a small ellipse at a different phase, with no hard turns.
      const current = phase + (z - 0.37) * 3.5 + 0.35 * side;
      const travel = 0.016 * sin(t + z * 6) + 0.021 * sin(current);
      const wave = 0.29 + 0.023 * side + 0.055 * sin(z * 6 - 1.7) + 0.044 * sin(current);
      const columns = flowing ? Math.round((0.9 * 720) / spacing) : 650 / spacing;
      for (let col = flowing ? 0 : -10; col < columns; col++) {
        const spray = random() ** 7;
        const seed = col + offset + random() * 0.38;
        const u = flowing
          ? ((1 + seed / columns + travel) % 1) * 0.9 - 0.04
          : (seed * spacing) / 720 + drift;
        const distance = (u - crest) / (0.2 + 0.08 * z);
        // The wider swell drifts slightly faster than individual grains.
        const swell = ((u - wave) * tau) / 0.66;
        const lift = flowing
          ? 0.18 * exp(-distance * distance) + 0.88 * (0.5 + 0.5 * cos(swell)) ** 1.5
          : exp(-distance * distance);
        const ripple = sin(9 * z + 6 * u - t) + 0.36 * cos(16 * z - 10 * u + t);
        const v =
          0.436 +
          0.45 * z -
          (0.26 + 0.03 * cos(t - 4 * z)) * lift +
          0.07 * cos(8 * z - 4 * u + side) +
          0.039 * ripple +
          (flowing ? 0.025 * sin(swell + z * 7) + 0.032 * cos(current) : 0) +
          (random() - 0.5) * (0.012 + 0.05 * front + spray * 0.18);
        const edge = 0.71 + 0.06 * smooth((Math.abs(v - 0.5) - 0.1) / 0.25);
        const fade = smooth((edge - u) / 0.26) * smooth(z * 7) * smooth((1 - z) * 6);
        const glint = 0.8 + 0.2 * sin(2 * t + random() * tau);
        const intensity = fade * glint * focus * (48 + 190 * random() ** 2);
        const radius = (1.43 + 0.75 * random() ** 2 + front) * scale;
        const x = width * (0.5 + side * (0.5 - 0.5 * u));
        grain(image, x, height * v, radius, intensity);
      }
    }
  }
}
