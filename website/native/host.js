// NSH reads the page's launch parameters immediately after createHost returns.
export function createHost(player) {
  const query = new URLSearchParams(location.search)
  const mobile = query.get('mobile') === '1'
  player.options.idiom = mobile ? 'phone' : 'desktop'
  const params = document.createElement('script')
  params.id = 'nsh-params'
  params.type = 'application/json'
  params.textContent = JSON.stringify({ en: query.get('en') === '1', mobile })
  document.head.append(params)

  window.addEventListener('message', ({ origin, source, data }) => {
    if (origin !== location.origin || source !== parent || data?.channel !== 'atlas') return
    player.hostEvent('atlas', data.event)
  })
  return {
    call(name) { throw new Error('Unknown host call: ' + name) },
    post(name, event) {
      if (name === 'atlas' && parent !== window) parent.postMessage({ channel: 'atlas', event }, location.origin)
    },
  }
}
