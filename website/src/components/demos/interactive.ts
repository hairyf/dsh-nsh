import { models } from './atlas'

// The page owns a single, in-memory set of example sessions. No prompts leave the browser.
const demos = document.querySelectorAll<HTMLElement>('[data-atlas]')
const english = document.documentElement.lang === 'en'
let current = 0

export function openSession(index: number) {
  current = index
  for (const demo of demos) {
    demo.querySelectorAll('[data-switch]').forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === index))
    })
    for (const selector of ['[data-title]', '[data-conversation]', '[data-scene]', '[data-terminal]']) {
      demo.querySelectorAll<HTMLElement>(selector).forEach((row, i) => { row.hidden = i !== index })
    }
  }
}

export function changeModel(index: number) {
  for (const demo of demos) {
    const select = demo.querySelector<HTMLSelectElement>('[data-model]')
    if (select) select.selectedIndex = index
    const label = demo.querySelector('[data-model-name]')
    if (label) label.textContent = models[index]
  }
}

export function send(text: string) {
  if (!text.trim()) return
  for (const demo of demos) {
    const chat = demo.querySelectorAll<HTMLElement>('[data-conversation], [data-terminal]')[current]
    const replies = chat.querySelector('[data-replies]')!
    const request = document.createElement('div')
    request.className = 'message'
    request.textContent = text
    const answer = document.createElement('p')
    if (/test|测试|验证/i.test(text)) {
      answer.textContent = chat.querySelector('[data-result]')!.textContent
    } else if (/file|diff|文件|改动/i.test(text)) {
      const panel = document.querySelectorAll('[data-scene]')[current]
      answer.textContent = [...panel.querySelectorAll('[data-path]')].map(file => file.textContent).join(' · ')
    } else {
      answer.textContent = english ? 'In this demo, try “run tests” or “list files”.' : '演示中可试试「运行测试」或「列出文件」。'
    }
    replies.append(request, answer)
    const scroll = chat.closest<HTMLElement>('[data-scroll]') ?? chat
    scroll.scrollTop = scroll.scrollHeight
  }
}

for (const demo of demos) {
  demo.querySelectorAll('[data-switch]').forEach((button, i) => {
    button.addEventListener('click', () => openSession(i))
  })
  const model = demo.querySelector<HTMLSelectElement>('[data-model]')
  model?.addEventListener('change', () => changeModel(model.selectedIndex))
  const form = demo.querySelector<HTMLFormElement>('.conversation form')
  form?.addEventListener('submit', event => {
    event.preventDefault()
    send(form.querySelector('input')!.value.trim())
    form.reset()
  })
  demo.querySelectorAll('[data-test]').forEach(button => button.addEventListener('click', () => {
    send(english ? 'Run tests' : '运行测试')
  }))
}
