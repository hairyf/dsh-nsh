import { appInfo } from "nsh";

// The offline packaging step marks this bundle so it keeps the embedded runtime.
export const offlineBundle = false;
const repo = "hairyf/dsh-nsh";
export const releasesUrl = `https://github.com/${repo}/releases`;

export async function latestRelease() {
  const alpha = appInfo().version?.includes("-alpha.");
  const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, {
    headers: { "User-Agent": "DSH-NSH" },
  });
  if (!response.ok) throw Error(`GitHub HTTP ${response.status}`);
  const releases = (await response.json()) as {
    tag_name: string;
    draft: boolean;
    prerelease: boolean;
    assets: { name: string }[];
  }[];
  return releases.find(
    (r) =>
      !r.draft &&
      (alpha || !r.prerelease) &&
      /^v\d+\.\d+\.\d+(-alpha\.\d+)?$/.test(r.tag_name) &&
      r.assets.some((a) => a.name === "latest.json.sig"),
  );
}
