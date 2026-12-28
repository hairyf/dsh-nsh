import { appInfo } from "nsh";

// The offline packaging step marks this bundle so it keeps the embedded runtime.
export const offlineBundle = false;
export const projectUrl = "https://github.com/hairyf/dsh-nsh";
export const releasesUrl = projectUrl + "/releases";
const api = "https://api.github.com/repos/hairyf/dsh-nsh/releases";

interface Release {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string;
  assets: { name: string }[];
}

// GitHub lists by release date. Publishing a maintenance release can put it ahead of a newer alpha.
export function selectRelease(releases: Release[], preview: boolean) {
  let best: Release | undefined;
  let highest: number[] = [];
  for (const release of releases) {
    const match = /^v(\d+)\.(\d+)\.(\d+)(?:-alpha\.(\d+))?$/.exec(release.tag_name);
    if (!match || release.draft || (!preview && (release.prerelease || match[4]))) continue;
    if (
      !["latest.json", "latest.json.sig"].every((name) =>
        release.assets.some((a) => a.name === name),
      )
    )
      continue;
    const version = [
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      match[4] ? Number(match[4]) : Infinity,
    ];
    const part = version.findIndex((n, i) => n !== highest[i]);
    if (!best || (part >= 0 && version[part] > highest[part])) {
      best = release;
      highest = version;
    }
  }
  return best;
}

export async function latestRelease(preview = !!appInfo().version?.includes("-alpha.")) {
  const headers = { "User-Agent": "DSH-NSH" };
  const response = await fetch(api + "?per_page=30", { headers });
  if (!response.ok) throw Error(`GitHub HTTP ${response.status}`);
  const releases = (await response.json()) as Release[];
  if (releases.length === 30 && !releases.some((r) => !r.prerelease && !r.draft)) {
    const latest = await fetch(api + "/latest", { headers });
    if (latest.ok) releases.push((await latest.json()) as Release);
    else if (latest.status !== 404) throw Error(`GitHub HTTP ${latest.status}`);
  }
  return selectRelease(releases, preview);
}
