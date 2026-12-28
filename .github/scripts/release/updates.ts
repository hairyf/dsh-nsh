import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash, createPublicKey, verify } from "node:crypto";
import { join } from "node:path";
import { groupNotes, fromLogs } from "./notes.ts";
import { archives } from "./release.ts";
import { contributors, inventory, missingTargets, releaseSource, upload, valid } from "./draft.ts";
import { appVersion, appTag, isAppAlpha } from "./version.ts";

const { RUNNER_TEMP: temp, GITHUB_REPOSITORY: repo, RELEASE_SHA: sha } = process.env;
assert(temp && repo && sha && /^[a-f0-9]{40}$/.test(sha));
const version = appVersion(process.env.VERSION);
const tag = appTag(version);
const at = (file: string) => execFileSync("git", ["show", sha + ":" + file], { encoding: "utf8" });
const app = JSON.parse(at("nsh.json"));
assert.equal(repo, app.updater.github);
assert.equal(app.version, version);
const base = `https://github.com/${repo}/releases`;
const { desktop, feed } = archives(version);
const apk = `DSH.NSH_${version}.apk`;

const path = (file: string) => join(temp, "updates", file);

function sign() {
  const key = process.env.NSH_UPDATE_KEY;
  delete process.env.NSH_UPDATE_KEY;
  assert(key, "Missing NSH_UPDATE_KEY");
  const notes = groupNotes(
    version,
    fromLogs(version, at("CHANGELOG/CHANGELOG.md"), at("CHANGELOG/CHANGELOG.EN.md")),
  );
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
  const repair = process.env.GITHUB_REF === "refs/tags/" + tag;
  const source = { ...releaseSource(version), repair };
  assert.equal(source.sha, sha);
  const draft = inventory(source);
  const names = new Set(draft.assets.filter(valid).map((asset) => asset.name));
  assert.deepEqual(missingTargets(version, names), []);
  const gh = (...args: string[]) => execFileSync("gh", args, { encoding: "utf8" });
  if (command === "download") {
    gh(
      "release",
      "download",
      tag,
      "--dir",
      path(""),
      ...[...desktop, apk].flatMap((name) => ["--pattern", name]),
    );
    for (const name of [...desktop, apk]) {
      const digest = createHash("sha256")
        .update(readFileSync(path(name)))
        .digest("hex");
      assert.equal(draft.assets.find((a) => a.name === name)?.digest, "sha256:" + digest);
    }
    return;
  }
  assert.equal(command, "publish");
  const key = createPublicKey({
    key: Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      Buffer.from(app.updater.publicKey, "base64"),
    ]),
    format: "der",
    type: "spki",
  });
  assert(
    verify(
      null,
      // Match nsh-updater 0.11's framed(manifest) signing input.
      Buffer.concat([Buffer.from("nsh-updater-manifest\0"), readFileSync(path("latest.json"))]),
      key,
      Buffer.from(readFileSync(path("latest.json.sig"), "utf8").trim(), "base64"),
    ),
    "Invalid update signature",
  );
  upload(source, feed.map(path));
  const after = inventory(source);
  for (const asset of after.assets) {
    assert(valid(asset));
    const file = asset.name === apk ? feed[0] : asset.name;
    if (feed.includes(file) || desktop.includes(file)) {
      const digest = createHash("sha256")
        .update(readFileSync(path(file)))
        .digest("hex");
      assert.equal(asset.digest, "sha256:" + digest, asset.name);
    }
  }
  assert.equal(after.assets.length, names.size + [...feed].filter((n) => !names.has(n)).length);
  if (repair) return;
  const authors = contributors(source);
  const notes = source.notes(names);
  const body = notes.body + (authors ? "\n\nThanks to " + authors : "");
  gh(
    "release",
    "edit",
    tag,
    "--draft=false",
    ...(isAppAlpha(version) ? ["--prerelease", "--latest=false"] : ["--prerelease=false"]),
    "--title",
    tag,
    "--notes",
    body,
  );
  const published = JSON.parse(
    gh("release", "view", tag, "--json", "tagName,isDraft,isPrerelease,assets"),
  );
  assert.equal(published.tagName, tag);
  assert.equal(published.isDraft, false);
  assert.equal(published.isPrerelease, isAppAlpha(version));
  assert.equal(published.assets.length, after.assets.length);
}
if (process.argv[2] === "sign") sign();
else publish(process.argv[2]);
