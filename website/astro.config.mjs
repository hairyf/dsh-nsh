import { defineConfig } from 'astro/config'

export default defineConfig({
  publicDir: './.local/realdist',
  devToolbar: { enabled: false },
  vite: {
    server: { fs: { allow: ['.', '../assets', '../packages/video/recordings/metrics'] } },
  },
})
