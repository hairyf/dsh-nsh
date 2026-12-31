import { cpSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = join(import.meta.dir, '..')
const out = join(import.meta.dir, '.local/realdist')
mkdirSync(dirname(out), { recursive: true })
const app = mkdtempSync(join(dirname(out), 'dsh-nsh-demo-'))

// Only patch the staged entry. Fail the build if a renamed control no longer matches.
function configure(file: string, changes: [string, string][]) {
  const path = join(app, 'client/app', file)
  let source = readFileSync(path, 'utf8')
  for (const [match, replacement] of changes) {
    if (!source.includes(match)) throw new Error('Missing demo target in ' + file + ': ' + match)
    source = source.replaceAll(match, replacement)
  }
  writeFileSync(path, source)
}

// NSH ships only assets inside the entry directory. Stage the same TSX and
// theme that the installed app uses, with browser adapters for OS-only APIs.
try {
  for (const path of ['client', 'plugins/builtin', 'scripts/screenshots/app', 'assets', 'website/native',
      'website/src/components/demos/atlas.ts', 'theme.json', 'runtime/agent-host/LICENSE']) {
    cpSync(join(root, path), join(app, path), {
      recursive: true,
      filter: file => !file.endsWith('.nsh') && !file.endsWith('node_modules'),
    })
  }
  for (const path of ['client/app/pages/devices/pair-scan.ts', 'plugins/builtin/speech/shared/voice.ts',
      'plugins/builtin/speech/tui/terminal.tsx',
      'client/app/shell/shell.tsx', 'client/app/utils/notify/native.ts',
      'plugins/builtin/forge/app/settings/editor.ts', 'plugins/builtin/forge/app/worktree/source.ts']) {
    const file = join(app, path)
    if (!await Bun.file(file).exists()) continue
    const adapter = relative(dirname(file), join(app, 'website/native/hardware')).replaceAll(String.fromCharCode(92), '/')
    const code = readFileSync(file, 'utf8').replace(/from ["'](dsh-native|nsh-extra|nsh[/]desktop|[.][/]desktop-lifecycle)["']/g, 'from ' + JSON.stringify(adapter))
    writeFileSync(file, code)
  }
  // Start wide demos in the existing Review tab instead of an empty workspace launcher.
  configure('shell/detail-layout.ts', [['return "new";', 'return platform.desktop ? "changes" : "new";']])
  // Keep the live session and mode controls, with native disabled semantics for
  // destinations that require a real installation or connected computer.
  configure('features/sessions/sessions-drawer.tsx', [['disabled={locked}', 'disabled={true}']])
  configure('features/sessions/sidebar-header.tsx', [
    ['testID="app-nav-chats"', 'disabled testID="app-nav-chats"'],
    ['testID="app-nav-plugins"', 'disabled testID="app-nav-plugins"'],
    ['!!p.classic && rail()', '!p.disabled && !!p.classic && rail()'],
    ['pin={p.classic ? { pinned: !row.close, label: pinLabel(), toggle } : undefined}', ''],
    ['!p.rail && more().length > 0', '!p.disabled && !p.rail && more().length > 0'],
    ['when={p.rail && more().length > 0}', 'when={!p.disabled && p.rail && more().length > 0}'],
  ])
  configure('shell/shell.tsx', [
    ['[keys.newChat]: create,', ''],
    ['[keys.settings]: () => navigate("settings"),', ''],
    ['[keys.devices]: () => navigate("devices"),', ''],
  ])
  writeFileSync(join(app, 'index.ts'), "import './website/native/app'")
  copyFileSync(join(import.meta.dir, 'native/nsh.json'), join(app, 'nsh.json'))
  const lock = await Bun.file(join(root, 'nsh.lock')).json()
  lock.packages = lock.packages.filter((pkg: {name: string}) => pkg.name === 'nsh-query')
  writeFileSync(join(app, 'nsh.lock'), JSON.stringify(lock))
  const result = spawnSync('nsh', ['package', app, '--target', 'web', '-o', out], { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error('NSH web packaging failed')
} finally {
  rmSync(app, { recursive: true, force: true })
}
