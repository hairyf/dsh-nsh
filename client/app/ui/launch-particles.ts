import type { CanvasRenderingContext2D } from "nsh";

export function smooth(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

// Sample the D and its cutout in the 1024-unit coordinate space of assets/icon.svg.
function sampleMark() {
  for (;;) {
    const x = 192 + Math.random() * 704;
    const y = Math.random() * 720 - 360;
    if (x > 536 && (x - 536) ** 2 + y * y > 360 ** 2) continue;
    if (x < 256 && Math.abs(y) > 296 && (x - 256) ** 2 + (Math.abs(y) - 296) ** 2 > 64 ** 2) continue;
    const along = Math.max(0, Math.min(172, (608 - x + Math.abs(y)) / 2));
    if ((x - 608 + along) ** 2 + (Math.abs(y) - along) ** 2 < 68 ** 2) continue;
    return { x: (x - 512) / 1024, y: y / 1024 };
  }
}

export function createParticleField(count: number) {
  // Keep all randomness outside the frame loop so every point follows a continuous path.
  const particles = Array.from({ length: count }, (_, index) => {
    const distance = Math.random();
    const depth = Math.random();
    const arm = Math.random() - 0.5;
    return {
      target: sampleMark(), side: index % 2 ? 1 : -1, depth, distance,
      phase: Math.random() * Math.PI * 2,
      spread: (Math.random() - 0.5) * (0.08 + depth ** 4),
      chevron: index % 5 === 0, arm,
      delay: distance * 0.55 + Math.random() * 0.42,
      diameter: 0.85 + Math.random() ** 3 * 1.95,
    };
  });

  return (ctx: CanvasRenderingContext2D, width: number, height: number, size: number, seconds: number) => {
    if (seconds >= 3.1) return;
    const amplitude = Math.min(height * 0.24, width * 0.22);
    const fade = 1 - smooth((seconds - 2.68) / 0.42);
    for (const point of particles) {
      const { depth, side, phase, distance, delay, target, arm } = point;
      const enter = smooth((seconds - 0.32 * distance) / 0.64);
      if (!enter) continue;
      const gather = smooth((seconds - 0.85 - delay) / 1.04);
      const lead = point.chevron ? smooth((seconds - delay * 0.46) / 1.02) : 0;
      const release = smooth((seconds - 1.62 - 0.2 * depth) / 0.68);
      const lock = point.chevron ? release : gather;

      // Two counterposed currents. The wave travels through them as the orbits tighten.
      const radius = 0.11 + distance * 0.48 + (1 - enter) * 0.14 - seconds * 0.042;
      const angle = 8 * radius - 2.3 * seconds + 0.48 * side;
      const spin = phase + seconds * (1.3 + depth);
      const wave = Math.sin(angle) * 0.43 + Math.cos(1.7 * angle + depth) * 0.14;
      const drift = point.spread + Math.sin(spin) * (0.035 + depth * 0.09);
      const x = side * radius * width + Math.cos(spin) * amplitude * 0.15;
      const y = side * amplitude * (wave + drift);
      const tipX = (0.13 - Math.abs(arm) * 0.44 + point.spread * 0.19) * size;
      const tipY = (arm * 0.44 + point.spread * 0.19) * size;
      const arc = Math.sin(Math.PI * lock) * side * amplitude * (0.16 + depth * 0.52);
      const px = (x + (tipX - x) * lead) * (1 - lock) + target.x * size * lock;
      const py = (y + (tipY - y) * lead) * (1 - lock) + target.y * size * lock + arc;
      const light = 0.68 + 0.26 * Math.sin(phase + seconds * 4);
      ctx.globalAlpha = fade * enter * (light * (1 - depth * 0.65) * (1 - lock) + lock * 0.88);
      const d = point.diameter + lock * 0.65;
      ctx.fillRect(width / 2 + px - d / 2, height / 2 + py - d / 2, d, d);
    }
  };
}
