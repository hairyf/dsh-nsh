import { readFileSync } from "node:fs";
import { runners, tuiAsset } from "../tui/packages.ts";
import { appTag, appVersion } from "./version.ts";

export const headings = {
  breaking: { zh: "破坏性变更", en: "Breaking Changes" },
  feat: { zh: "新功能", en: "Features" },
  fix: { zh: "问题修复", en: "Bug Fixes" },
  perf: { zh: "性能优化", en: "Performance" },
  refactor: { zh: "重构", en: "Refactoring" },
  chore: { zh: "其他改动", en: "Maintenance" },
};
export type ChangeType = keyof typeof headings;
export type Change = ReturnType<typeof validateEntry> & { type: ChangeType };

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

export function validateEntry(value: unknown, path: string) {
  fields(value, ["zh", "en"], path);
  const { zh, en } = value;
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
  return { zh, en };
}

export function groupNotes(version: string, data: unknown) {
  const groups = new Map<ChangeType, ReturnType<typeof validateEntry>[]>();
  function add(type: ChangeType, value: unknown, path: string) {
    const items = groups.get(type) ?? [];
    items.push(validateEntry(value, path));
    groups.set(type, items);
  }
  if (data && typeof data === "object" && "changes" in data) {
    fields(data, ["version", "changes"], "Release notes");
    if (!Array.isArray(data.changes)) throw Error("Expected a changes array");
    for (const [i, change] of data.changes.entries()) {
      const path = `changes[${i}]`;
      fields(change, ["type", "zh", "en"], path);
      const { type, ...entry } = change;
      if (typeof type !== "string" || !Object.hasOwn(headings, type))
        throw Error(`${path}: invalid type`);
      add(type as ChangeType, entry, path);
    }
  } else {
    // Original App alpha snapshot.
    const legacy = { features: "feat", fixes: "fix", performance: "perf" } as const;
    fields(data, ["version", ...Object.keys(legacy)], "Release notes");
    for (const [key, type] of Object.entries(legacy)) {
      const items = data[key];
      if (!Array.isArray(items)) throw Error(`${key}: expected an array`);
      items.forEach((item, i) => {
        const path = `${key}[${i}]`;
        fields(item, ["scope", "zh", "en"], path);
        add(type, { zh: item.zh, en: item.en }, path);
      });
    }
  }
  if (data.version !== version) throw Error(`Expected release notes for version ${version}`);
  if (!groups.size) throw Error("Expected at least one release note");
  function language(lang: "zh" | "en") {
    const sections: string[] = [];
    for (const type of Object.keys(headings) as ChangeType[]) {
      const entries = groups.get(type);
      if (!entries) continue;
      const items = entries.map((item) => `- ${item[lang]}`);
      sections.push(`## ${headings[type][lang]}\n\n${items.join("\n")}`);
    }
    const count = [...groups.values()].flat().length;
    const summary =
      lang === "zh"
        ? `本次更新包含 ${count} 项改动。`
        : `This release includes ${count} change${count === 1 ? "" : "s"}.`;
    return [summary, ...sections].join("\n\n");
  }
  return { zh: language("zh"), en: language("en") };
}

export function formatNotes(
  version: string,
  repository: string,
  data: unknown,
  isPublic = false,
  available: ReadonlySet<string> = new Set(),
): Notes {
  const tag = appTag(version);
  if (
    typeof repository !== "string" ||
    !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i.test(repository)
  ) {
    throw new Error("Expected a GitHub repository in owner/repo form");
  }
  const { zh, en } = groupNotes(version, data);
  const base = `https://github.com/${repository}`;
  const assets: string[] = [];
  const rows: string[] = [];
  const row = (os: string, links: string[]) =>
    `<tr><td>${os}</td><td>${links.join("<br>\n")}</td></tr>`;
  const badge = (file: string, format: string, arch: string, color: string, logo: string) => {
    const url = `${base}/releases/download/${tag}/${file}`;
    return `<a href="${url}"><img alt="${format} ${arch}" src="https://img.shields.io/badge/${encodeURIComponent(format)}-${encodeURIComponent(arch)}-${color}.svg?logo=${logo}"></a>`;
  };
  if (available.has(`DSH.NSH_${version}.apk`))
    rows.push(
      row("Android", [badge(`DSH.NSH_${version}.apk`, "APK", "ARM64 + x64", "168039", "android")]),
    );
  if (available.has(`DSH.NSH_${version}.unsigned.ipa`))
    rows.push(
      row("iOS", [badge(`DSH.NSH_${version}.unsigned.ipa`, "IPA", "Unsigned", "000000", "apple")]),
    );
  for (const [os, color, standard, offline] of desktop) {
    const links = [...standard, ...offline].map((suffix) => {
      const name = `DSH.NSH_${version}.${suffix}`;
      assets.push(name);
      const arm = /arm64|aarch64/.test(suffix);
      const arch = os === "macOS" ? (arm ? "Apple Silicon" : "Intel X64") : arm ? "ARM64" : "x64";
      const ext = suffix.split(".").at(-1)!;
      const format =
        ({ exe: "Setup", deb: "DebPackage" } as Record<string, string>)[ext] ??
        (ext === "AppImage" ? ext : ext.toUpperCase());
      const bundled = suffix.startsWith("Offline.");
      return badge(
        name,
        bundled ? `Offline ${format}` : format,
        arch,
        bundled ? "218644" : color,
        os === "macOS" ? "apple" : ext === "deb" ? "debian" : os.toLowerCase(),
      );
    });
    rows.push(row(os, links));
  }
  const terminals = [];
  for (const key of Object.keys(runners)) {
    const name = tuiAsset(version, key);
    if (!available.has(name)) continue;
    const [os, cpu] = key.split("-");
    const label = ({ win32: "Windows", darwin: "macOS", linux: "Linux" } as Record<string, string>)[
      os
    ];
    terminals.push(badge(name, label, cpu, "42536B", "gnometerminal"));
  }
  if (terminals.length) rows.push(row("TUI", terminals));
  const downloads =
    isPublic === true
      ? `github/downloads/${repository}/${tag}/total`
      : `badge/Desktop%20packages-${assets.length}-0078D4`;
  const sections = [
    "[中文](#中文) | [English](#english)",
    "## 中文",
    zh,
    "---",
    "## English",
    en,
    `<div align="center">\n\n[![Release Downloads](https://img.shields.io/${downloads}?style=flat-square&logo=github)](${base}/releases/tag/${tag})\n\n</div>`,
    "**Download based on your OS:**",
    `<div align="left">\n<table>\n<thead align="left"><tr><th>OS</th><th>Download</th></tr></thead>\n<tbody align="left">\n${rows.join("\n")}\n</tbody>\n</table>\n</div>`,
    ...(terminals.length
      ? [
          "TUI · Download the package for your system, then run `npm install -g ./<filename>.tgz` and `dnsh`. Use `dnsh update` to upgrade.",
        ]
      : []),
    `**List of all changes:** [中文](${base}/blob/${tag}/CHANGELOG/CHANGELOG.md) | [English](${base}/blob/${tag}/CHANGELOG/CHANGELOG.EN.md)`,
  ];
  return { title: `v${version}`, body: sections.join("\n\n"), assets };
}

export function versionSection(text: string, version: string) {
  const parts = text
    .replaceAll("\r\n", "\n")
    .split(/^## /m)
    .slice(1)
    .filter((section) => section.split("\n", 1)[0] === appTag(version));
  if (parts.length !== 1) throw Error(`Missing release notes or duplicate version: ${version}`);
  const [, date, ...lines] = parts[0].trim().split("\n");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error(`Invalid date: ${version}`);
  return { date, body: lines.join("\n").trim().replace(/^### /gm, "## ") };
}

// Match the groups and counts across translations before rendering any download links.
export function fromLogs(version: string, zhText: string, enText: string) {
  const zh = versionSection(zhText, version),
    en = versionSection(enText, version);
  if (zh.date !== en.date) throw Error("Mismatched release dates");
  const changes: Change[] = [];
  const entries = (body: string, title: string) => {
    const block = body.split("\n\n");
    const index = block.indexOf(`## ${title}`);
    return index < 0 ? [] : block[index + 1].split("\n").map((line) => line.slice(2));
  };
  for (const type of Object.keys(headings) as ChangeType[]) {
    const cn = entries(zh.body, headings[type].zh),
      english = entries(en.body, headings[type].en);
    if (cn.length !== english.length) throw Error(`Mismatched translations for ${type}`);
    cn.forEach((text, i) => changes.push({ type, zh: text, en: english[i] }));
  }
  const data = { version, changes };
  const expected = groupNotes(version, data);
  if (zh.body !== expected.zh || en.body !== expected.en)
    throw Error(`Invalid changelog layout: ${version}`);
  return data;
}

export function readNotes(version: string) {
  appVersion(version);
  if (version === "0.1.0-alpha.1")
    return JSON.parse(
      readFileSync(new URL(`../../release-notes/${version}.json`, import.meta.url), "utf8"),
    );
  const log = (suffix: string) =>
    readFileSync(new URL(`../../../CHANGELOG/CHANGELOG${suffix}.md`, import.meta.url), "utf8");
  return fromLogs(version, log(""), log(".EN"));
}

export function renderNotes(
  version: string,
  repository: string,
  isPublic = false,
  available?: ReadonlySet<string>,
): Notes {
  return formatNotes(version, repository, readNotes(version), isPublic, available);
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
