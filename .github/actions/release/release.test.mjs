import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { installers, publish, source, verifyTag } from "./release.mjs";

const sha = "a".repeat(40);
const tag = "v1.20.0";
const env = { GITHUB_SHA: sha, GITHUB_REF: `refs/tags/${tag}`, GITHUB_EVENT_NAME: "push" };
const automatic = source(env, sha);
const manual = source({ ...env, GITHUB_EVENT_NAME: "workflow_dispatch", CALLER_VERSION: "" }, sha);

test("only the triggering tag's checkout and exact bare caller version are accepted", () => {
  assert.equal(source({ ...env, CALLER_VERSION: "1.20.0" }, sha).version, "1.20.0");
  assert.equal(manual.manual, true);
  for (const ref of [
    "refs/heads/v1.20.0",
    "refs/tags/1.20.0",
    "refs/tags/v01.2.0",
    "refs/tags/v1.2.3-rc",
    `${env.GITHUB_REF}\nversion=9`,
    `${env.GITHUB_REF}$(id)`,
  ]) {
    assert.throws(() => source({ ...env, GITHUB_REF: ref }, sha), /tag/);
  }
  assert.throws(() => source({ ...env, CALLER_VERSION: "1.2.0" }, sha), /Caller/);
  assert.throws(() => source({ ...env, GITHUB_EVENT_NAME: "pull_request" }, sha), /tag/);
  assert.throws(() => source(env, "b".repeat(40)), /checkout/);
});

const commit = JSON.stringify({ object: { type: "commit", sha } });
test("peels annotated tags, rejects moved or non-commit tags", () => {
  const annotated = "b".repeat(40);
  verifyTag(automatic, (op, path) => {
    assert.equal(op, "api");
    if (path === `repos/{owner}/{repo}/git/ref/tags/${tag}`) {
      return JSON.stringify({ object: { type: "tag", sha: annotated } });
    }
    assert.equal(path, `repos/{owner}/{repo}/git/tags/${annotated}`);
    return commit;
  });
  assert.throws(() => verifyTag(automatic, () => commit.replace(sha, annotated)), /moved/);
  assert.throws(() => verifyTag(automatic, () => commit.replace("commit", "tree")), /moved/);
});

const prefix = "DSH.NSH_1.20.0.";
const matrix = [
  ["standard-linux-x64", "amd64.AppImage", "amd64.deb"],
  ["standard-linux-arm64", "aarch64.AppImage", "arm64.deb"],
  ["standard-macos-arm64", "aarch64.dmg"],
  ["standard-macos-x64", "x64.dmg"],
  ["standard-windows-x64", "x64.exe", "x64.msi"],
  ["standard-windows-arm64", "arm64.exe", "arm64.msi"],
  ["offline-linux-x64", "Offline.deb"],
  ["offline-macos-arm64", "Offline.aarch64.dmg"],
  ["offline-macos-x64", "Offline.x64.dmg"],
  ["offline-windows-x64", "Offline.exe"],
];

function fixture(t, context = automatic) {
  const root = mkdtempSync(join(tmpdir(), "desktop release "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [group, ...files] of matrix) {
    if (context.manual && group.startsWith("standard")) continue;
    mkdirSync(join(root, group));
    for (const file of files) writeFileSync(join(root, group, prefix + file), "ok");
  }
  return root;
}

test("rejects missing, duplicate, extra, empty, misrouted and wrong-version files before GitHub access", (t) => {
  const root = fixture(t);
  assert.equal(installers(root, automatic).size, 14);
  const reject = () =>
    assert.throws(
      () => publish(root, automatic, () => assert.fail("GitHub accessed")),
      /Expected|Invalid file/,
    );
  const dir = join(root, "offline-linux-x64");
  const file = join(dir, prefix + "Offline.deb");
  const duplicate = join(root, "standard-linux-x64", basename(file));
  writeFileSync(duplicate, "ok");
  reject();
  rmSync(duplicate);
  writeFileSync(file, "");
  reject();
  rmSync(file);
  reject();
  mkdirSync(file);
  reject();
  rmSync(file, { recursive: true });
  writeFileSync(file, "ok");
  for (const path of [duplicate, join(dir, "DSH.NSH_1.2.0.Offline.deb"), join(dir, "extra")]) {
    renameSync(file, path);
    reject();
    renameSync(path, file);
  }
  mkdirSync(join(root, "unexpected"));
  reject();
  rmSync(join(root, "unexpected"), { recursive: true });
  rmSync(dir, { recursive: true });
  reject();
  symlinkSync(join(root, "offline-windows-x64"), dir, "junction");
  reject();
});

const assets = matrix.flatMap(([, ...files]) =>
  files.map((suffix) => ({ name: prefix + suffix, size: 2, state: "uploaded" })),
);
const released = { tagName: tag, isDraft: false, assets };
const draft = { tagName: tag, isDraft: true, assets: [] };
const notFound = Object.assign(new Error("missing"), { stderr: "release not found\n" });

// Scripted responses only: this test suite never runs gh or reads a token.
function github(...responses) {
  const writes = [];
  function gh(op, cmd, ...args) {
    if (op === "api") return commit;
    assert.equal(op, "release");
    assert.equal(args[0], tag);
    if (cmd !== "view") return writes.push([cmd, ...args]);
    const result = responses.shift();
    if (result instanceof Error) throw result;
    return JSON.stringify(result);
  }
  return { gh, writes };
}

test("creates a draft only on not found, uploads 14 and publishes after remote verification", (t) => {
  const { gh, writes } = github(notFound, draft, { ...draft, assets });
  publish(fixture(t), automatic, gh);
  assert.deepEqual(
    writes.map(([cmd]) => cmd),
    ["create", "upload", "edit"],
  );
  assert.ok(
    writes[0].includes("--verify-tag") && writes[0].includes("--draft") && writes[0].includes(sha),
  );
  assert.equal(writes[1].slice(3).length, 14);
  assert.deepEqual(writes[2], ["edit", tag, "--draft=false"]);
});

test("resumes a partial draft but leaves a published release intact", (t) => {
  const root = fixture(t);
  const retry = github({ ...draft, assets: assets.slice(0, 2) }, { ...draft, assets });
  publish(root, automatic, retry.gh);
  assert.deepEqual(
    retry.writes.map(([cmd]) => cmd),
    ["upload", "edit"],
  );
  const done = github({
    ...released,
    assets: assets.map((asset) => ({ ...asset, state: "UPLOADED" })),
  });
  publish(root, automatic, done.gh);
  assert.deepEqual(done.writes, []);
});

test("bad uploads remain drafts; lookup errors never create releases", (t) => {
  const root = fixture(t);
  const failure = github(new Error("network"));
  assert.throws(() => publish(root, automatic, failure.gh), /network/);
  assert.deepEqual(failure.writes, []);
  for (const invalid of [
    assets.slice(1),
    [...assets, assets[0]],
    [...assets, { name: "extra" }],
    [{ ...assets[0], size: 1 }, ...assets.slice(1)],
    [{ ...assets[0], state: "starter" }, ...assets.slice(1)],
  ]) {
    const { gh, writes } = github(draft, { ...draft, assets: invalid });
    assert.throws(() => publish(root, automatic, gh), /asset/);
    assert.deepEqual(
      writes.map(([cmd]) => cmd),
      ["upload"],
    );
  }
});

test("manual runs only replace four offline files on the matching published release", (t) => {
  const root = fixture(t, manual);
  assert.throws(() => installers(fixture(t), manual), /Expected/);
  for (const before of [released, { ...released, assets: assets.slice(0, 10) }]) {
    const { gh, writes } = github(before, released);
    publish(root, manual, gh);
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].slice(0, 3), ["upload", tag, "--clobber"]);
    assert.deepEqual(
      writes[0]
        .slice(3)
        .map((path) => basename(path))
        .sort(),
      assets
        .slice(10)
        .map(({ name }) => name)
        .sort(),
    );
  }
  for (const before of [
    notFound,
    draft,
    { ...released, tagName: "v1.2.3" },
    { ...released, assets: assets.slice(1) },
  ]) {
    const { gh, writes } = github(before);
    assert.throws(() => publish(root, manual, gh), /missing|published|Missing/);
    assert.deepEqual(writes, []);
  }
});
