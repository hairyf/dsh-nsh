import { lstatSync, readFileSync } from "node:fs";
import { appTag, appVersion } from "./version.ts";

const headings = {
  features: "新功能 / Features",
  fixes: "问题修复 / Bug Fixes",
  performance: "性能优化 / Performance",
};

// Standard and Offline installers, in display order. The release gate compares
// the actual filenames against the links returned by this renderer.
const desktop = [
  ["Windows", "0078D4", ["x64.exe", "x64.msi", "arm64.exe", "arm64.msi"], ["Offline.exe"]],
  ["macOS", "555B64", ["x64.dmg", "aarch64.dmg"], ["Offline.x64.dmg", "Offline.aarch64.dmg"]],
  [
    "Linux",
    "D34D17",
    ["amd64.AppImage", "amd64.deb", "aarch64.AppImage", "arm64.deb"],
    ["Offline.deb"],
  ],
] as const;

type Notes = { title: string; body: string; assets: string[] };

function fields(
  value: unknown,
  keys: string[],
  path: string,
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  ) {
    throw new Error(`${path}: expected exactly ${keys.join(", ")}`);
  }
}

// Only the renderer supplies markup, links and line breaks. Reject control and
// directional characters too, since these can be invisible during review.
const markup = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}<>|\\[\]`*_~$@#]|&\w+;|https?:\/\/|www\./iu;
const placeholder =
  /\b(?:todo|tbd|fixme|wip|xxx)\b|^(?:placeholder|coming soon|to be (?:added|confirmed|determined))\b|^(?:待定|待补充|待填|待完善|待翻译|占位|暂无)/i;

function entry(value: unknown, path: string) {
  fields(value, ["scope", "zh", "en"], path);
  const { scope, zh, en } = value;
  if (
    typeof scope !== "string" ||
    scope.length > 24 ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(scope) ||
    placeholder.test(scope)
  ) {
    throw new Error(`${path}.scope: expected a short lowercase scope`);
  }
  for (const [lang, text] of Object.entries({ zh, en })) {
    if (
      typeof text !== "string" ||
      !text ||
      text.trim() !== text ||
      markup.test(text) ||
      placeholder.test(text)
    ) {
      throw new Error(`${path}.${lang}: expected non-placeholder, single-line plain text`);
    }
  }
  if (typeof zh !== "string" || !/\p{Unified_Ideograph}/u.test(zh)) {
    throw new Error(`${path}.zh: expected Simplified Chinese`);
  }
  if (
    typeof en !== "string" ||
    zh === en ||
    /\p{Script=Han}/u.test(en) ||
    !/\b[a-z]{2,}\b.*\b[a-z]{2,}\b/i.test(en)
  ) {
    throw new Error(`${path}.en: expected an English translation`);
  }
  return `- **${scope}** ${zh}<br>${en}`;
}

export function formatNotes(
  version: string,
  repository: string,
  data: unknown,
  isPublic = false,
): Notes {
  const tag = appTag(version);
  if (
    typeof repository !== "string" ||
    !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i.test(repository)
  ) {
    throw new Error("Expected a GitHub repository in owner/repo form");
  }
  fields(data, ["version", ...Object.keys(headings)], "Release notes");
  if (data.version !== version) throw new Error(`Expected release notes for version ${version}`);
  const sections: string[] = [];
  for (const [key, heading] of Object.entries(headings)) {
    const changes = data[key];
    if (!Array.isArray(changes)) throw new Error(`${key}: expected an array`);
    if (!changes.length) continue;
    const items = changes.map((change, i) => entry(change, `${key}[${i}]`));
    sections.push(`### ${heading}\n\n${items.join("\n")}`);
  }
  if (!sections.length) throw new Error("Expected at least one release note");

  const base = `https://github.com/${repository}`;
  const assets: string[] = [];
  const rows = desktop.map(([os, color, standard, offline]) => {
    function link(suffix: string) {
      const name = `DSH.NSH_${version}.${suffix}`;
      assets.push(name);
      // The two Offline files with no architecture in the filename are x64.
      const arch = /arm64|aarch64/.test(suffix) ? "ARM64" : "x64";
      const extension = suffix.split(".").at(-1)!;
      const format = extension === "AppImage" ? extension : extension.toUpperCase();
      const bundled = suffix.startsWith("Offline.");
      const label = bundled ? `Offline ${format}` : format;
      const badge = `https://img.shields.io/badge/${arch}-${encodeURIComponent(label)}-${bundled ? "218644" : color}?style=flat-square`;
      return `[![${os} ${arch} ${label}](${badge})](${base}/releases/download/${tag}/${name})`;
    }
    return `| ${os} | ${standard.map(link).join(" ")}<br>${offline.map(link).join(" ")} |`;
  });

  // Private repository names must never be sent to an external badge service.
  const [alt, badge] =
    isPublic === true
      ? ["下载量 / Downloads", `github/downloads/${repository}/${tag}/total`]
      : [
          `桌面安装包 / Desktop packages: ${assets.length}`,
          `badge/Desktop%20packages-${assets.length}-0078D4`,
        ];
  sections.push(
    `<p align="center"><img alt="${alt}" src="https://img.shields.io/${badge}?style=flat-square&amp;logo=github"></p>`,
    "**按系统下载 / Download by OS**",
    ["| 操作系统 / OS | 下载 / Download |", "| --- | --- |", ...rows].join("\n"),
    "Android 签名 APK 和 iOS 未签名 IPA 可能稍后单独上传，请以下方 **Assets** 为准。<br>Check **Assets** below for a signed Android APK or an unsigned iOS IPA. Either may be added later or be unavailable.",
    `**完整更新记录 / Full changelog**: [ChangeLog](${base}/commits/${tag}/)`,
  );
  return { title: `v${version}`, body: sections.join("\n\n"), assets };
}

export function renderNotes(version: string, repository: string, isPublic = false): Notes {
  const path = `release-notes/${appVersion(version)}.json`;
  const file = new URL(`../../${path}`, import.meta.url);
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Missing release notes: .github/${path}`);
  }
  const source = readFileSync(file, "utf8");
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error(`Invalid JSON: .github/${path}`);
  }
  return formatNotes(version, repository, data, isPublic);
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 3)
      throw new Error("Usage: node .github/scripts/release/notes.ts <version>");
    const { GITHUB_REPOSITORY, RELEASE_VISIBILITY } = process.env;
    const notes = renderNotes(
      process.argv[2],
      GITHUB_REPOSITORY ?? "hairyf/dsh-nsh",
      RELEASE_VISIBILITY === "public",
    );
    console.log(notes.body);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
