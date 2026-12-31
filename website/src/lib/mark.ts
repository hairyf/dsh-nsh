function smooth(value: number) {
  const u = Math.max(0, Math.min(1, value))
  return u * u * (3 - 2 * u)
}

export function mountMark(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  const face = canvas.nextElementSibling as SVGSVGElement
  const mark = new Path2D(face.querySelector('path')!.getAttribute('d')!)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const hero = canvas.closest('section')!
  const dots = Array.from({ length: 13800 }, () => {
    let x, y
    do {
      x = Math.random() * 720
      y = Math.random() * 720
    } while (!ctx.isPointInPath(mark, x + 192, y + 152, 'evenodd'))
    return {
      x: x / 720 - .5, y: y / 720 - .5,
      depth: Math.random() - .5,
      source: Math.random(),
      departure: Math.random() * 1.07 + Math.random() * .09,
      scatter: (Math.random() - .5) * Math.random() ** 3,
      radius: .65 + Math.random() * 1.1,
    }
  })
  let width = 0, height = 0, frame = 0, prev = 0
  let visible = false, hover = false
  let px = 0, py = 0, influence = 0
  const start = performance.now()

  function draw(now: number) {
    const still = reduced.matches
    const t = still ? 0 : now * .00065
    const mobile = width <= 760
    const bounds = face.getBoundingClientRect()
    const rect = canvas.getBoundingClientRect()
    const size = bounds.width
    const cx = bounds.left - rect.left + size / 2, cy = bounds.top - rect.top + size / 2
    const seconds = still ? 3.1 : (now - start) * .000635
    const fade = 1 - smooth((seconds - 2.68) / .42)
    influence += ((hover && !still ? 1 : 0) - influence) * .16
    face.style.opacity = String(smooth((seconds - 2.32) / .72))
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = '#f7f7f7'
    const count = mobile ? 8400 : Math.min(dots.length, Math.round(width * 13))
    const band = mobile ? 234 : height * .856
    const rise = mobile ? 112 : height * .52
    const wave = (u: number, depth: number, scatter: number) => {
      const x = u * width
      const crest = Math.sin(10 * u + depth * 1.1 + t * .86) * (mobile ? 12 : 38)
      const offset = (x - cx) / size
      // Bend the entire ribbon under the logo, keeping the outer strand continuous.
      const floor = cy + size * .64 - size * .99 * offset ** 4
      const y = band + crest - rise * u ** 8
      const arc = (floor + y + Math.sqrt((floor - y) ** 2 + 1600)) / 2
      return arc + (depth * depth + scatter) * (mobile ? 38 : 68)
    }
    for (let i = 0; i < count; i++) {
      const point = dots[i]
      const u = i / count
      const {depth, scatter} = point
      const wx = u * width
      const wy = wave(u, depth, scatter)
      const dx = wx - px, dy = wy - py
      const push = influence * (.09 + point.radius * .09) * Math.max(0, 1 - (dx * dx + dy * dy) / 16000) ** 2
      const intensity = (1 - Math.abs(depth)) * (mobile ? .32 : Math.min(1, u * 1.25))
      ctx.globalAlpha = intensity * .77
      ctx.fillRect(wx + dx * push, wy + dy * push, point.radius, point.radius)

      const age = seconds - point.departure
      if (!fade || age <= 0) continue
      // Each grain lifts off from its own place on the moving ribbon. Match the
      // local tangent there and the orbital velocity at the other end of the arc.
      const source = mobile ? .12 + point.source * .76 : .39 + point.source * .51
      const origin = source * width
      const side = origin < cx ? 1 : -1
      const distance = Math.min(1, Math.abs(cx - origin) / (size * 1.65))
      const climb = .32 + .17 * distance
      const phase = Math.max(0, age - climb)
      const angle = .58 + .67 * distance + .22 * depth + phase * 5.8
      const radius = size * (.78 + depth * .11 + scatter * .14)
      const sin = Math.sin(angle), cos = Math.cos(angle)
      let startX = cx + side * radius * sin
      let startY = cy + radius * (.68 * cos + .25 * sin)
      if (age < climb) {
        const p = age / climb, q = 1 - p
        const y = wave(source, depth, scatter)
        const slope = wave(source + 1 / width, depth, scatter) - y
        const run = side * (.3 * Math.abs(origin - cx) + radius * .27) / Math.hypot(1, slope)
        const velocity = climb * radius * 5.8
        const blend = smooth(p)
        startX = origin + blend * (startX - origin) + 3 * p * q * q * run - q * p * p * velocity * side * cos
        startY = y + blend * (startY - y) + 3 * p * q * q * run * slope - q * p * p * velocity * (.25 * cos - .68 * sin)
      }
      const remaining = Math.max(0, 1.24 - phase)
      const lock = 1 - smooth(remaining / 1.04)
      const targetX = cx + (point.x * .895 - .052) * size
      const targetY = cy + (point.y + point.x * 8 / 720) * size
      const enter = smooth(age / .15)
      ctx.globalAlpha = fade * enter * (.47 + .25 * lock + .21 * depth)
      ctx.fillRect(startX + (targetX - startX) * lock, startY + (targetY - startY) * lock, point.radius, point.radius)
    }
  }

  function tick(now: number) {
    if (now - start < 4900 || now - prev >= 30) {
      draw(now)
      prev = now
    }
    frame = requestAnimationFrame(tick)
  }
  function update() {
    cancelAnimationFrame(frame)
    if (!visible || document.hidden) return
    draw(performance.now())
    if (!reduced.matches) frame = requestAnimationFrame(tick)
  }
  hero.addEventListener('pointermove', event => {
    const rect = canvas.getBoundingClientRect()
    px = event.clientX - rect.left
    py = event.clientY - rect.top
    hover = true
  })
  hero.addEventListener('pointerleave', () => { hover = false })
  new ResizeObserver(() => {
    const scale = Math.min(devicePixelRatio, 2)
    width = canvas.clientWidth
    height = canvas.clientHeight
    canvas.width = width * scale
    canvas.height = height * scale
    ctx.scale(scale, scale)
    update()
  }).observe(canvas)
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    update()
  }).observe(canvas)
  reduced.addEventListener('change', update)
  document.addEventListener('visibilitychange', update)
}
