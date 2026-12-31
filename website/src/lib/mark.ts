export function mountRibbon(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  const logo = canvas.nextElementSibling!
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const dots = Array.from({ length: 13800 }, () => ({
    depth: Math.random() - .5,
    scatter: (Math.random() - .5) * Math.random() ** 3,
    radius: .65 + Math.random() * 1.1,
  }))
  let visible = false, frame = 0

  function update() {
    cancelAnimationFrame(frame)
    if (!visible || document.hidden) return
    const bounds = logo.getBoundingClientRect()
    const rect = canvas.getBoundingClientRect()
    const { width, height } = rect
    const size = bounds.width
    if (!size || !width) return
    const cx = bounds.left - rect.left + size / 2
    const cy = bounds.top - rect.top + size / 2
    const scale = Math.min(devicePixelRatio, 2)
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    ctx.scale(scale, scale)
    ctx.fillStyle = '#f7f7f7'
    const mobile = width <= 760
    const count = mobile ? 8400 : Math.min(dots.length, Math.round(width * 13))
    const band = mobile ? 234 : height * .856
    const rise = mobile ? 112 : height * .52
    let previous = -Infinity
    function draw(now: number) {
      if (!reduced.matches) frame = requestAnimationFrame(draw)
      if (now - previous < 30) return
      previous = now
      ctx.clearRect(0, 0, width, height)
      for (let i = 0; i < count; i++) {
        const { depth, scatter, radius } = dots[i]
        const u = i / count
        const x = u * width
        const crest = Math.sin(10 * u + depth * 1.1 + now * .00056) * (mobile ? 12 : 38)
        // Bend the whole ribbon under the mark so the right strand stays continuous.
        const floor = cy + size * .64 - size * .99 * ((x - cx) / size) ** 4
        const y = band + crest - rise * u ** 8
        const arc = (floor + y + Math.sqrt((floor - y) ** 2 + 1600)) / 2
        const offset = (depth * depth + scatter) * (mobile ? 38 : 68)
        ctx.globalAlpha = .77 * (1 - Math.abs(depth)) * (mobile ? .32 : Math.min(1, u * 1.25))
        ctx.fillRect(x, arc + offset, radius, radius)
      }
    }
    draw(reduced.matches ? 0 : performance.now())
  }
  new ResizeObserver(update).observe(canvas)
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    update()
  }).observe(canvas)
  reduced.addEventListener('change', update)
  document.addEventListener('visibilitychange', update)
}
