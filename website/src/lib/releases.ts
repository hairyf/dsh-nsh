import { repo } from './site'

// Verified packages for offline builds or GitHub rate limits.
export const systems = [
  { name: 'Windows', files: ['x64.exe', 'arm64.exe', 'x64.msi', 'arm64.msi', 'Offline.exe'] },
  { name: 'macOS', files: ['aarch64.dmg', 'x64.dmg', 'Offline.aarch64.dmg', 'Offline.x64.dmg'] },
  { name: 'Linux', files: ['amd64.AppImage', 'aarch64.AppImage', 'amd64.deb', 'arm64.deb', 'Offline.deb'] },
  { name: 'Android', files: ['apk'] },
  { name: 'iOS', files: ['unsigned.ipa'] },
]
const fallback = { tag: 'v0.1.0-alpha.3', files: systems.flatMap(system => system.files) }

type Release = { tag_name: string; draft: boolean; assets: { name: string; state: string }[] }

async function getRelease() {
  try {
    // The latest endpoint skips alpha builds. Only publish a complete set of assets.
    const response = await fetch('https://api.github.com/repos/hairyf/dsh-nsh/releases?per_page=10', {
      signal: AbortSignal.timeout(4000),
    })
    if (response.ok) {
      const releases: Release[] = await response.json()
      for (const release of releases) {
        const tag = release.tag_name
        if (release.draft || !/^v[0-9][a-zA-Z0-9.-]*$/.test(tag)) continue
        const prefix = 'DSH.NSH_' + tag.slice(1) + '.'
        const available = new Set(release.assets.filter(a => a.state === 'uploaded').map(a => a.name))
        const files = fallback.files.filter(suffix => available.has(prefix + suffix))
        if (systems.every(system => files.includes(system.files[0]))) {
          return { tag, files }
        }
      }
    }
  } catch {
    // An offline build should still provide download links.
  }
  console.warn('Using the bundled download list for ' + fallback.tag)
  return fallback
}

export const release = await getRelease()

export function asset(suffix: string) {
  return repo + '/releases/download/' + release.tag + '/DSH.NSH_' + release.tag.slice(1) + '.' + suffix
}
