import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import app from "../../../nsh.json" with { type: "json" };
import { groupNotes, readNotes, renderNotes } from "./notes.ts";
import { archives, prepareMobile, source, type GitHubCLI } from "./release.ts";

const { RUNNER_TEMP: temp, GITHUB_REPOSITORY: repo } = process.env;
assert(temp && repo === app.updater.github);
const { version } = app;
const tag = `v${version}`;
assert.equal(process.env.GITHUB_REF, `refs/tags/${tag}`);
const base = `https://github.com/${repo}/releases`;
const { desktop, tui, feed } = archives(version);
const apk = `DSH.NSH_${version}.apk`;
const ipa = `DSH.NSH_${version}.unsigned.ipa`;
const path = (file: string) => join(temp, "updates", file);

function sign() {
  const key = process.env.NSH_UPDATE_KEY;
  delete process.env.NSH_UPDATE_KEY;
  assert(key, "Missing NSH_UPDATE_KEY");
  const notes = groupNotes(version, readNotes(version));
  const english = join(temp!, "en.md"),
    chinese = join(temp!, "zh.md");
  writeFileSync(english, notes.en);
  writeFileSync(chinese, notes.zh);
  renameSync(path(apk), path(feed[0]));
  const secret = join(temp!, "update.secret");
  writeFileSync(secret, key, { mode: 0o600, flag: "wx" });
  try {
    execFileSync(
      "nsh",
      [
        "update-manifest",
        ...desktop.map(path),
        path(feed[0]),
        "--key",
        secret,
        "--base-url",
        `${base}/download/${tag}`,
        "--notes",
        english,
        "--notes",
        "zh=" + chinese,
        "--link",
        `ios=${base}/tag/${tag}`,
        "-o",
        path(""),
      ],
      { stdio: "inherit" },
    );
  } finally {
    unlinkSync(secret);
  }
  const manifest = JSON.parse(readFileSync(path("latest.json"), "utf8"));
  assert.equal(manifest.version, version);
  assert.equal(Object.keys(manifest.platforms).length, 8);
}

function publish(command: string) {
  const context = source(
    process.env,
    execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  );
  const gh: GitHubCLI = (...args) => execFileSync("gh", args, { encoding: "utf8" });
  const release = prepareMobile(context, gh);
  const names = new Set(release.assets.map((a) => a.name));
  const upload = (files: string[], replace = false) => {
    const pending = files.filter((name) => replace || !names.has(name));
    for (const name of pending) {
      const file = lstatSync(path(name));
      assert(file.isFile() && file.size > 0, name);
    }
    if (pending.length)
      gh("release", "upload", tag, ...(replace ? ["--clobber"] : []), ...pending.map(path));
  };
  if (command === "archives") {
    upload([...desktop, ...tui]);
    return;
  }
  for (const name of [...desktop, ...tui, apk, ipa]) assert(names.has(name), `Missing ${name}`);
  if (command === "download") {
    gh(
      "release",
      "download",
      tag,
      "--dir",
      path(""),
      ...[...desktop, apk].flatMap((name) => ["--pattern", name]),
    );
    return;
  }
  assert.equal(command, "publish");
  upload(feed.slice(0, 2), true);
  upload(feed.slice(2), true);
  const after = prepareMobile(context, gh);
  for (const name of feed)
    assert(
      after.assets.some((a) => a.name === name && a.size === lstatSync(path(name)).size),
      name,
    );
  const visible = process.env.RELEASE_VISIBILITY === "public";
  const initial = renderNotes(version, app.updater.github, visible);
  if (after.body.replaceAll("\r\n", "\n") === initial.body) {
    gh(
      "release",
      "edit",
      tag,
      "--notes",
      renderNotes(version, app.updater.github, visible, names).body,
    );
  }
}
if (process.argv[2] === "sign") sign();
else publish(process.argv[2]);
