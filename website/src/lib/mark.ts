// Extrude the app mark along the x-axis and use the same contour for the particle mask.
function silver(ctx: CanvasRenderingContext2D, mark: Path2D, shift: number, light: boolean) {
  const edge = ctx.createLinearGradient(0, 152, 0, 872)
  const edgeColors = ['#101014', '#f9f9ff', '#48484c', '#101013', '#b9b9c1', '#222225', '#111114', '#eeeeef', '#4d4d52']
  edgeColors.forEach((color, index) => edge.addColorStop(index / 8, color))
  ctx.fillStyle = edge
  ctx.strokeStyle = light ? '#76767c' : '#e0e0e7'
  ctx.lineWidth = 1.6
  ctx.translate(91, 0)
  ctx.stroke(mark)
  for (let i = 0; i < 13; i++) {
    ctx.fill(mark, 'evenodd')
    ctx.translate(-7, 0)
  }
  const sheen = ctx.createLinearGradient(220, 132 + shift, 876, 886 + shift)
  const bands = ['#7c7c83', '#fafaff', '#c3c3ca', '#f7f7f9', '#88888f', '#b5b5bc', '#fbfbff', '#c3c3c8']
  bands.forEach((color, index) => sheen.addColorStop(index / 7, color))
  ctx.fillStyle = sheen
  ctx.fill(mark, 'evenodd')
  ctx.lineWidth = 6
  ctx.strokeStyle = light ? '#86868b' : '#fdfdff'
  ctx.stroke(mark)
  ctx.save()
  ctx.clip(mark, 'evenodd')
  ctx.lineWidth = 13
  ctx.strokeStyle = '#00000020'
  ctx.stroke(mark)
  ctx.restore()
}

export function mountMark(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  const mark = new Path2D(canvas.dataset.mark!)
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
      noise: Math.random(), phase: Math.random() * Math.PI * 2,
      scatter: (Math.random() - .5) * Math.random() ** 3,
      radius: .65 + Math.random() * 1.1,
    }
  })
  let width = 0, height = 0, frame = 0, prev = 0
  let visible = false, hover = false, light = false
  let px = 0, py = 0, offsetX = 0, offsetY = 0
  const start = performance.now()

  function draw(now: number) {
    const still = reduced.matches
    const t = still ? 0 : now * .00065
    const mobile = width <= 760
    const size = mobile ? 166 : Math.min(width * .226, height * .55, 310)
    const cx = mobile ? width / 2 : width / 2 + Math.min(width * .238, 315)
    const cy = mobile ? 133 : height * .427
    const progress = still ? 0 : Math.min(1, Math.max(0, -hero.getBoundingClientRect().top / height))
    const intro = still ? 1 : Math.min(1, (now - start) / 1150)
    const drift = Math.min(1, (1 - intro) ** 3 + progress ** 1.7)
    offsetX += ((hover && !still ? (px - cx) * .065 : 0) - offsetX) * .14
    offsetY += ((hover && !still ? (py - cy) * .068 : 0) - offsetY) * .14
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = light ? '#181818' : '#f7f7f7'
    const count = mobile ? 8400 : Math.min(dots.length, Math.round(width * 13))
    const spread = mobile ? width : Math.min(width, 1800)
    const band = mobile ? 234 : height * .856
    const rise = mobile ? 145 : height * .52
    const logoX = cx + offsetX - size * .052
    const logoY = cy + offsetY
    const tilt = offsetY * .22 + 8
    const face = Math.max(0, 1 - drift * 3.6)
    ctx.save()
    ctx.globalAlpha = face
    ctx.translate(logoX, logoY)
    ctx.transform(size * .895 / 720, tilt / 720, 0, size / 720, 0, 0)
    ctx.translate(-552, -512)
    silver(ctx, mark, Math.sin(t) * 44 + offsetX * 2, light)
    ctx.restore()
    for (let i = 0; i < count; i++) {
      const point = dots[i]
      const u = i / count
      const depth = point.noise - .5
      const wave = Math.sin(10 * u + depth * 1.1 + t * .86) * (mobile ? 16 : 44)
      const wx = width / 2 + (u - .5) * spread
      const wy = band + wave + (depth * depth + point.scatter) * 95 - rise * u ** 8
      const intensity = (1 - Math.abs(depth)) * (mobile ? .32 : Math.min(1, u * 1.25))
      ctx.globalAlpha = intensity * (light ? .95 : .77)
      ctx.fillRect(wx, wy, point.radius, point.radius)

      if (face > .98 && point.noise > .16) continue
      const loose = point.scatter * (mobile ? 96 : 168)
      const x = logoX + point.x * size * .895 + loose * Math.cos(t + point.phase)
      const y = logoY + point.y * size + Math.sin(t + point.phase) * loose + point.x * tilt
      const dx = px - x, dy = py - y
      const pull = hover && !still ? .23 * Math.max(0, 1 - (dx * dx + dy * dy) / 9800) ** 2 : 0
      const dissolve = Math.min(1, drift * (1 + point.noise))
      const radius = point.radius * (1 + .72 * drift)
      ctx.globalAlpha = Math.min(1, 1 - face + Math.abs(point.scatter) * .9) * (1 - dissolve * .8)
      ctx.fillRect(x + dx * pull + (wx - x) * dissolve, y + dy * pull + (wy - y) * dissolve, radius, radius)
    }
  }

  function tick(now: number) {
    if (now - prev >= 30) {
      draw(now)
      prev = now
    }
    frame = requestAnimationFrame(tick)
  }
  function update() {
    cancelAnimationFrame(frame)
    if (!visible || document.hidden) return
    light = document.documentElement.dataset.theme === 'light'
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
  new MutationObserver(update).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  reduced.addEventListener('change', update)
  document.addEventListener('visibilitychange', update)
}
