export const repo = 'https://github.com/hairyf/dsh-nsh'

export function routes() {
  return [
    { params: { lang: undefined }, props: { en: false } },
    { params: { lang: 'en' }, props: { en: true } },
  ]
}

export function links(en: boolean) {
  const home = en ? '/en/' : '/'
  return {
    home,
    download: home + 'download/',
    docs: repo + '/blob/main/' + (en ? 'README.md' : 'README.zh.md'),
  }
}
