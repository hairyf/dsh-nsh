import { animate, scopeMotion, scroll, stagger } from 'motion'

scopeMotion(() => {
  animate('.intro .measure > *', { opacity: [0, 1], y: [22, 0] }, {
    duration: .75, ease: 'easeOut', delay: stagger(.095),
  })
  const effects = [
    ['.workbench', 'translateY(48px) scale(.9)', 'translateY(0px) scale(1)', .34],
    ['.handset', 'translateY(96px) rotate(6deg) scale(.86)', 'translateY(0px) rotate(0deg) scale(1)', .36],
    ['.term', 'translateY(86px) scale(.9)', 'translateY(0px) scale(1)', .32],
    ['.outro .measure', 'translateY(60px)', 'translateY(0px)', .78],
  ] as const
  for (const [selector, start, finish, end] of effects) {
    const el = document.querySelector<HTMLElement>(selector)!
    scroll(animate(el, { transform: [start, finish], opacity: [.48, 1] }, { ease: 'linear' }), {
      target: el, offset: ['start end', [0, end]],
    })
  }
  for (const block of document.querySelectorAll<HTMLElement>('.prose')) {
    scroll(animate(block.children, { y: [56, 0], opacity: [0, 1] }, {
      ease: 'easeOut', delay: stagger(.09), duration: .65,
    }), { target: block, offset: ['start end', 'start 0.38'] })
  }
}, { matchMedia: '(prefers-reduced-motion: no-preference)' })
