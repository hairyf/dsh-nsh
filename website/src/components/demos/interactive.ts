import { atlas, models, reply, type AtlasEvent } from './atlas'

// Only the two NSH surfaces in this document participate. A lazy-loaded phone
// receives the current state after its store is ready, including earlier turns.
const frames = [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-native]')]
const terminal = document.querySelector<HTMLElement>('.tui[data-atlas]')!
const english = document.documentElement.lang === 'en'
const sessions = atlas(english).map(() => ({ model: 0, messages: [] as string[] }))
let current = 0

function scrollPage(event: WheelEvent) {
  if (event.ctrlKey || event.metaKey) {
    // Keep browser zoom available before NSH can consume the gesture.
    event.stopImmediatePropagation()
    return
  }
  const { deltaMode, deltaX, deltaY } = event
  if (!deltaY || event.shiftKey || Math.abs(deltaX) > Math.abs(deltaY)) return
  event.stopImmediatePropagation()
  if (!event.cancelable || event.defaultPrevented) return
  event.preventDefault()
  let pixels = deltaY
  if (deltaMode === WheelEvent.DOM_DELTA_PAGE) pixels *= window.innerHeight
  if (deltaMode === WheelEvent.DOM_DELTA_LINE) {
    const style = getComputedStyle(document.documentElement)
    pixels *= parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2
  }
  window.scrollBy({ top: pixels, behavior: 'instant' })
}

for (const frame of frames) {
  const bind = () => frame.contentWindow?.addEventListener('wheel', scrollPage, { capture: true, passive: false })
  frame.addEventListener('load', bind)
  bind()
}

function emit(frame: HTMLIFrameElement, event: AtlasEvent) {
  frame.contentWindow?.postMessage({channel: 'atlas', event}, location.origin)
}

function sync(event: AtlasEvent, sender?: HTMLIFrameElement) {
  const { index } = event
  const state = sessions[index]
  if (!state) return
  if (event.kind === 'session') {
    current = index
    terminal.querySelectorAll('[data-switch]').forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === index))
    })
    for (const selector of ['[data-title]', '[data-terminal]']) {
      terminal.querySelectorAll<HTMLElement>(selector).forEach((row, i) => { row.hidden = i !== index })
    }
  } else if (event.kind === 'model') {
    if (!models[event.model]) return
    state.model = event.model
  } else if (event.kind === 'send' && event.text.trim()) {
    state.messages.push(event.text)
    const replies = terminal.querySelectorAll('[data-replies]')[index]
    const request = document.createElement('div')
    request.className = 'message'
    request.textContent = event.text
    const answer = document.createElement('p')
    answer.textContent = reply(english, index, event.text)
    replies.append(request, answer)
    const output = terminal.querySelector('[data-scroll]')!
    output.scrollTop = output.scrollHeight
  } else return
  terminal.querySelector('[data-model-name]')!.textContent = models[sessions[current].model]
  for (const frame of frames) {
    if (frame !== sender) emit(frame, event)
  }
}

window.addEventListener('message', ({origin, source, data}) => {
  if (origin !== location.origin || data?.channel !== 'atlas') return
  const frame = frames.find(frame => frame.contentWindow === source)
  if (!frame) return
  if (data.event.kind === 'ready') {
    sessions.forEach(({model, messages}, index) => {
      if (model) emit(frame, {kind: 'model', index, model})
      for (const text of messages) emit(frame, {kind: 'send', index, text})
    })
    if (current) emit(frame, {kind: 'session', index: current})
  } else sync(data.event, frame)
})

terminal.querySelectorAll('[data-switch]').forEach((button, index) => {
  button.addEventListener('click', () => sync({kind: 'session', index}))
})

export function changeModel(model: number) {
  sync({kind: 'model', index: current, model})
}

export function send(text: string) {
  sync({kind: 'send', index: current, text})
}
