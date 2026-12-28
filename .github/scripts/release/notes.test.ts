import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { formatNotes, renderNotes } from "./notes.ts";

const repository = "example-org/private.app";
const alpha = "0.1.0-alpha.1";
const version = "1.20.0";
const change = { scope: "model-list", zh: "按名称查找模型", en: "Find models by name" };
const data = { version, features: [change], fixes: [], performance: [] };

const installers = {
  Windows: ["x64.exe", "x64.msi", "arm64.exe", "arm64.msi", "Offline.exe"],
  macOS: ["x64.dmg", "aarch64.dmg", "Offline.x64.dmg", "Offline.aarch64.dmg"],
  Linux: ["amd64.AppImage", "amd64.deb", "aarch64.AppImage", "arm64.deb", "Offline.deb"],
};

function checkDownloads(notes: ReturnType<typeof renderNotes>, version: string, tag: string) {
  const { title, body, assets } = notes;
  assert.equal(title, `v${version}`);
  assert(body.startsWith("### "));
  const names = Object.values(installers)
    .flat()
    .map((suffix) => `DSH.NSH_${version}.${suffix}`);
  assert.deepEqual(assets, names);
  assert.equal(new Set(assets).size, 14);
  assert.match(
    body,
    /\*\*按系统下载 \/ Download by OS\*\*\n\n\| 操作系统 \/ OS \| 下载 \/ Download \|/,
  );
  const rows = body.split("\n").filter((line) => line.startsWith("| "));
  assert.equal(rows.length, 5);
  const base = `https://github.com/${repository}`;
  for (const [index, [os, suffixes]] of Object.entries(installers).entries()) {
    const row = rows[index + 2];
    assert(row.startsWith(`| ${os} | `));
    assert.equal(row.split("|").length, 4);
    const links = [...row.matchAll(/\[!\[([^\]]+)\]\(([^)]+)\)\]\(([^)]+)\)/g)];
    assert.equal(links.length, suffixes.length);
    for (const [i, suffix] of suffixes.entries()) {
      const [, alt, badge, href] = links[i];
      assert.equal(href, `${base}/releases/download/${tag}/DSH.NSH_${version}.${suffix}`);
      assert.match(
        badge,
        /^https:\/\/img\.shields\.io\/badge\/.+-[0-9a-f]{6}\?style=flat-square$/i,
      );
      const arch = /^(?:Offline\.)?a(?:arch|rm)64\./.test(suffix) ? "ARM64" : "x64";
      assert(alt.startsWith(`${os} ${arch} `));
      assert(alt.toLowerCase().endsWith(suffix.split(".").at(-1)!.toLowerCase()));
      for (const text of [alt, badge]) {
        assert(text.includes(arch));
        assert.equal(text.includes("Offline"), suffix.startsWith("Offline."));
      }
    }
  }
  assert.equal(body.match(/\/releases\/download\//g)?.length, 14);
  assert.match(
    body,
    /Android 签名 APK.*iOS 未签名 IPA.*Assets.*<br>.*signed Android APK.*unsigned iOS IPA/,
  );
  assert.doesNotMatch(body, /\.(?:apk|ipa)\b|CHANGELOG\.md/i);
  assert(body.endsWith(`**完整更新记录 / Full changelog**: [ChangeLog](${base}/commits/${tag}/)`));
}

test("every checked-in version renders offline; alpha keeps its App tag but not in the title", () => {
  const dir = new URL("../../release-notes/", import.meta.url);
  const files = readdirSync(dir).filter((name) => name.endsWith(".json"));
  assert(files.includes(`${alpha}.json`));
  for (const file of files) {
    const value = file.slice(0, -5);
    checkDownloads(
      renderNotes(value, repository),
      value,
      `${value === alpha ? "app-" : ""}v${value}`,
    );
  }
});

test("stable notes preserve entry order, use bilingual sections, and skip empty groups", () => {
  const fix = { scope: "tui", zh: "修复终端闪烁", en: "Fix terminal flicker" };
  const perf = { scope: "chat", zh: "加快启动速度", en: "Start chats faster" };
  const full = formatNotes(version, repository, {
    performance: [perf],
    fixes: [fix],
    features: [change, fix],
    version,
  });
  checkDownloads(full, version, `v${version}`);
  assert.equal(
    full.body.split("\n\n<p")[0],
    [
      "### 新功能 / Features",
      "- **model-list** 按名称查找模型<br>Find models by name\n- **tui** 修复终端闪烁<br>Fix terminal flicker",
      "### 问题修复 / Bug Fixes",
      "- **tui** 修复终端闪烁<br>Fix terminal flicker",
      "### 性能优化 / Performance",
      "- **chat** 加快启动速度<br>Start chats faster",
    ].join("\n\n"),
  );
  const one = formatNotes(version, repository, { ...data, features: [], fixes: [fix] });
  assert(one.body.startsWith("### 问题修复 / Bug Fixes"));
  assert.equal(one.body.match(/^### /gm)?.length, 1);
});

test("only explicitly public repositories send the tag and repository to Shields", () => {
  const hidden = renderNotes(alpha, repository);
  assert.match(
    hidden.body,
    /<p align="center"><img alt="桌面安装包 \/ Desktop packages: 14" src="https:\/\/img\.shields\.io\/badge\/Desktop%20packages-14-/,
  );
  const badges = [...hidden.body.matchAll(/https:\/\/img\.shields\.io\/[^)"\s]+/g)];
  assert.equal(badges.length, 15);
  for (const [url] of badges) {
    assert.match(url, /[?&]style=flat-square/);
    assert.doesNotMatch(
      decodeURIComponent(url),
      /example-org|private\.app|github\/downloads|alpha/,
    );
  }
  for (const [value, tag] of [
    [version, `v${version}`],
    [alpha, `app-v${alpha}`],
  ]) {
    const { body } = formatNotes(value, repository, { ...data, version: value }, true);
    assert(
      body.includes(
        `https://img.shields.io/github/downloads/${repository}/${tag}/total?style=flat-square`,
      ),
    );
    assert.doesNotMatch(body, /Desktop%20packages/);
  }
});

test("invalid version or repository cannot create a path or change a release link", () => {
  for (const bad of [
    "../1.0.0",
    "v1.20.0",
    "app-v0.1.0-alpha.1",
    "0.1.0-alpha.2",
    "01.0.0",
    "1.2.3\n",
  ]) {
    assert.throws(() => renderNotes(bad, repository), /bare App version/);
  }
  assert.throws(() => renderNotes("99999999.0.0", repository), /Missing release notes/);
  for (const bad of [
    "",
    "repo",
    "/repo",
    "org/",
    "org/..",
    "owner//repo",
    "https://github.com/o/r",
    "org/repo\n",
    "org/r#frag",
    "org/r?x",
    "org/x)![img](x",
  ]) {
    assert.throws(() => formatNotes(version, bad, data), /owner\/repo/);
  }
});

test("validate exact keys, version match, arrays, at least one change and short lowercase scopes", () => {
  for (const bad of [
    null,
    [],
    false,
    {},
    { ...data, version: alpha },
    { ...data, version: 1 },
    { ...data, misc: [] },
    { ...data, features: [] },
  ]) {
    assert.throws(() => formatNotes(version, repository, bad));
  }
  for (const key of ["features", "fixes", "performance"]) {
    const missing: Record<string, unknown> = { ...data };
    delete missing[key];
    assert.throws(() => formatNotes(version, repository, missing), /expected exactly/);
    for (const value of [
      null,
      {},
      "",
      [null],
      [[]],
      [{ ...change, extra: "text" }],
      [{ scope: "app", en: change.en }],
    ]) {
      assert.throws(() => formatNotes(version, repository, { ...data, [key]: value }));
    }
  }
  for (const scope of [
    "",
    "App",
    "x".repeat(25),
    "a b",
    "a--b",
    "a-",
    "_bug_",
    "--",
    "42",
    "todo",
    null,
  ]) {
    assert.throws(
      () => formatNotes(version, repository, { ...data, features: [{ ...change, scope }] }),
      /scope/,
    );
  }
});

test("reject copied translations, placeholders, empty text and unsafe layout in either language", () => {
  const reject = (patch: object) =>
    assert.throws(
      () => formatNotes(version, repository, { ...data, features: [{ ...change, ...patch }] }),
      /features\[0\]/,
    );
  for (const zh of [change.en, "TODO: 添加内容", "待补充", "占位符", "...", 123]) reject({ zh });
  for (const en of [
    change.zh,
    "新增 UI 功能",
    "UI",
    "123",
    "TODO: write this",
    "Coming soon",
    "To be added",
    null,
  ])
    reject({ en });
  for (const text of [
    "",
    " ",
    "\t",
    "\n",
    "\r",
    "\u2028",
    "\u2029",
    "\u200b",
    "\u202e",
    "<br>",
    "&lt;div&gt;",
    "**bold**",
    "[link](x)",
    "`code`",
    "|cell|",
    "https://example.org",
  ]) {
    for (const lang of ["zh", "en"] as const) {
      reject({ [lang]: text });
      if (text) reject({ [lang]: change[lang] + text });
    }
  }
});

test("CLI emits only the preview body and defaults to private visibility", () => {
  const cli = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "notes.ts"), ...args], {
      encoding: "utf8",
      env,
    });
  const defaults = cli([alpha]);
  assert.equal(defaults.status, 0, defaults.stderr);
  assert.equal(defaults.stdout, renderNotes(alpha, "hairyf/dsh-nsh").body + "\n");
  for (const visibility of ["private", "internal", "PUBLIC", "public"]) {
    const result = cli([alpha], { GITHUB_REPOSITORY: repository, RELEASE_VISIBILITY: visibility });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.stdout,
      renderNotes(alpha, repository, visibility === "public").body + "\n",
    );
  }
  for (const args of [[], [alpha, "extra"], ["../bad"], ["99999999.0.0"]]) {
    const result = cli(args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert(result.stderr.trim());
  }
});
