import type { CanvasRenderingContext2D } from "nsh";

export function smooth(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

// Coordinates from assets/icon.svg, with y mirrored around the horizontal centerline.
function insideWhiteD(x: number, y: number) {
  if (x < 192 || y > 360) return false;
  if (x > 536 && (x - 536) ** 2 + y ** 2 > 360 ** 2) return false;
  if (x < 256 && y > 296 && (x - 256) ** 2 + (y - 296) ** 2 > 64 ** 2) return false;

  // Rounded inner join and the two caps of the chevron cutout.
  if (y < 36 && x < 536) return x < 440 || (x - 440) ** 2 + y ** 2 < 2 * 36 ** 2;
  const along = Math.max(0, Math.min(172, (608 - x + y) / 2));
  return (x - 608 + along) ** 2 + (y - along) ** 2 > 2 * 48 ** 2;
}

function sampleMark(dark: boolean) {
  for (;;) {
    const x = Math.random() * 1024;
    const y = Math.random() * 1024 - 512;
    const cornerX = Math.max(0, Math.abs(x - 512) - 288);
    const cornerY = Math.max(0, Math.abs(y) - 288);
    if (cornerX ** 2 + cornerY ** 2 > 224 ** 2) continue;
    // In light mode the black surround and chevron carry the particles, leaving the D white.
    if (insideWhiteD(x, Math.abs(y)) !== dark) continue;
    return { x: (x - 512) / 1024, y: y / 1024 };
  }
}

export function createParticleField(count: number, dark: boolean) {
  // Keep all randomness outside the frame loop so every point follows a continuous path.
  const particles = Array.from({ length: count }, () => {
    const target = sampleMark(dark);
    const depth = Math.random();
    const distance = Math.random();
    return {
      target,
      depth,
      distance,
      arrival: 1.02 + distance * 1.67 + Math.random() * 0.22,
      phase: Math.random() * Math.PI * 2,
      spread: (Math.random() - 0.5) * (0.07 + 0.86 * depth ** 4),
      diameter: 0.85 + Math.random() ** 3 * 1.95,
    };
  });

  return (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    size: number,
    seconds: number,
  ) => {
    if (seconds >= 3.1) return;
    const amplitude = Math.min(height * 0.24, width * 0.22);
    const fade = 1 - smooth((seconds - 2.68) / 0.42);
    for (const point of particles) {
      const { depth, phase, distance, target } = point;
      const enter = smooth((seconds - 0.26 * distance) / 0.55);
      if (!enter) continue;

      // Approach the nearest half of the mark continuously, easing only at the destination.
      const remaining = Math.max(0, point.arrival - seconds);
      const radius = remaining * (0.16 + 0.024 * remaining) * (1 - Math.exp(-5 * remaining));
      const side = Math.sign(target.x);
      const px = side * radius * width + target.x * size;
      // Sample the wave at the current position so every particle rides the same crest.
      const angle = (11 * Math.abs(px)) / width - 1.32 * seconds + 0.4 * side;
      const spin = phase + seconds * (1.3 + depth);
      const wave = Math.sin(angle) * 0.43 + Math.cos(1.7 * angle + depth) * 0.14;
      const drift = point.spread + Math.sin(spin) * (0.035 + depth * 0.09);
      const lock = 1 - smooth(remaining / 0.83);
      const py = side * amplitude * (wave + drift) * (1 - lock) + target.y * size * lock;
      const light = 0.68 + 0.26 * Math.sin(phase + seconds * 4);
      ctx.globalAlpha = fade * enter * (light * (1 - depth * 0.65) * (1 - lock) + lock * 0.88);
      const d = point.diameter + lock * 0.65;
      ctx.fillRect(width / 2 + px - d / 2, height / 2 + py - d / 2, d, d);
    }
  };
}
