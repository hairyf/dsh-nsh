// DS-Bot e818174f1 (Apache-2.0): the baked rest silhouettes in characters.js
// already include eye dimensions, tilt and decals. Animate those with the same
// engine and face polygons while QuickJS builds the full 3D model in slices.
import { CHARACTERS } from '../../notice/shared/characters.js'
import { eyePolygons } from './face.js'
import { rotation } from './rig.js'

// dev/characters.mjs emits M x y l dx dy ... z, one per contour.
function loopsOf(path) {
  return path.split('M').slice(1).map(part => {
    const points = Float32Array.from(part.match(/-?(?:\d+\.?\d*|\.\d+)/g), Number)
    for (let i = 2; i < points.length; i++) points[i] += points[i - 2]
    return points
  })
}

const outlines = new Map()
export function outlineFrame(shape, frame) {
  const character = CHARACTERS[shape]
  let outline = outlines.get(shape)
  if (!outline) {
    const body = loopsOf(character.body)
    const paints = (character.paints ?? []).map(([path, fill, opacity]) => ({ loops: loopsOf(path), fill, opacity }))
    let bottom = 50
    for (const loop of body) for (let i = 1; i < loop.length; i += 2) bottom = Math.max(bottom, loop[i])
    outline = { body, paints, bottom }
    outlines.set(shape, outline)
  }
  const R = rotation(frame.yaw, frame.pitch, frame.roll)
  const sy = 1 - Math.max(-0.4, Math.min(0.4, frame.sq))
  const s = 1 + frame.scale
  const place = (points, out = new Float32Array(points.length), from = 0) => {
    for (let i = 0; i < points.length; i += 2) {
      const x = points[i] - 50, y = 50 - points[i + 1]
      out[from + i] = 50 + frame.x + (R[0] * x + R[1] * y) * s / sy
      out[from + i + 1] = 50 + frame.y + s * ((outline.bottom - 50) * (1 - sy) - sy * (R[3] * x + R[4] * y))
    }
    return out
  }
  const body = outline.body.map(loop => place(loop))
  const paints = outline.paints.map(({ loops, fill, opacity }) => {
    const points = new Float32Array(loops.reduce((n, loop) => n + loop.length, 0))
    let start = 0
    const ends = loops.map(loop => { place(loop, points, start); start += loop.length; return start })
    return { points, ends, count: ends.length, fill, opacity }
  })
  const eyes = []
  character.eyes.forEach(([x, y, w, h, tilt], index) => {
    const c = Math.cos(tilt * Math.PI / 180), sn = Math.sin(tilt * Math.PI / 180)
    const pupil = 1 + frame.pupil
    for (const poly of eyePolygons(frame.face[index], w * pupil, h * pupil, index ? 1 : -1, frame.closed[index])) {
      for (let i = 0; i < poly.length; i += 2) {
        const u = poly[i], v = poly[i + 1]
        poly[i] = x + 2 * frame.gx + c * u - sn * v
        poly[i + 1] = y + 2 * frame.gy + sn * u + c * v
      }
      eyes.push(place(poly))
    }
  })
  return { body, paints, eyes, accent: frame.accent, offset: [frame.x, frame.y] }
}
