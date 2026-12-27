import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test, { type TestContext } from "node:test";
import { renderNotes } from "./notes.ts";
import {
  type GitHubCLI,
  type Release,
  installers,
  mobileTarget,
  prepare,
  prepareMobile,
  publish as publishRelease,
  publishMobile,
  requestedMobile,
  source,
  verifyTag,
} from "./release.ts";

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
    "refs/tags/v0.1.0-alpha.1",
    "refs/tags/app-v0.1.0",
    "refs/tags/app-v0.1.0-alpha.2",
    "refs/tags/app-v0.1.0-alpha.1-retry.1",
    "refs/tags/tui-v0.1.0-alpha.1",
    "refs/heads/app-v0.1.0-alpha.1",
    `${env.GITHUB_REF}\nversion=9`,
    `${env.GITHUB_REF}$(id)`,
  ]) {
    assert.throws(() => source({ ...env, GITHUB_REF: ref }, sha), /tag|version/);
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

const mobileMatrix = [
  ["mobile-android", "apk"],
  ["mobile-ios", "unsigned.ipa"],
];

function fixture(t: TestContext, context = automatic, groups = matrix) {
  const root = mkdtempSync(join(tmpdir(), "release "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [group, ...files] of groups) {
    if (context.manual && group.startsWith("standard")) continue;
    mkdirSync(join(root, group));
    for (const file of files)
      writeFileSync(join(root, group, `DSH.NSH_${context.version}.${file}`), "ok");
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
const repository = "owner/project";
const desktopEnv = { GITHUB_REPOSITORY: repository, RELEASE_VISIBILITY: "private" };
function fixtureNotes(version: string) {
  return {
    title: "v" + version,
    body: '## 更新 / Changes\n中文与 English · `$HOME` "quotes" $(example) \n---\n' + version,
    assets: assets.map(({ name }) => name.replace("1.20.0", version)),
  };
}
function publish(root: string, context: typeof automatic, gh: GitHubCLI) {
  publishRelease(
    root,
    context,
    gh,
    desktopEnv,
    context.version === automatic.version ? fixtureNotes : undefined,
  );
}
const notes = fixtureNotes(automatic.version);
const metadata = ["--title", notes.title, "--notes", notes.body];
const released = {
  tagName: tag,
  name: notes.title,
  body: notes.body,
  isDraft: false,
  isPrerelease: false,
  assets,
};
const draft = { ...released, isDraft: true, assets: [] };
const notFound = Object.assign(new Error("missing"), { stderr: "release not found\n" });

// Scripted responses only: this test suite never runs gh or reads a token.
function github(...responses: (Release | Error)[]) {
  return githubFor(tag, ...responses);
}

function githubFor(expectedTag: string, ...responses: (Release | Error)[]) {
  const writes: string[][] = [];
  const gh: GitHubCLI = (op, cmd, ...args) => {
    if (op === "api") return commit;
    assert.equal(op, "release");
    assert.equal(args[0], expectedTag);
    if (cmd !== "view") {
      writes.push([cmd, ...args]);
      return "";
    }
    assert.deepEqual(args.slice(1), ["--json", "tagName,name,body,isDraft,isPrerelease,assets"]);
    const result = responses.shift();
    if (result instanceof Error) throw result;
    assert.ok(result, "Unexpected release lookup");
    return JSON.stringify(result);
  };
  return { gh, writes };
}

test("desktop preflight and publishing independently render for the exact repository and visibility", (t) => {
  const root = fixture(t);
  for (const visibility of ["", "internal", "private", "public", "PUBLIC"]) {
    const input = { ...desktopEnv, RELEASE_VISIBILITY: visibility };
    const calls: unknown[][] = [];
    const render = (version: string, repo: string, isPublic = false) => {
      calls.push([version, repo, isPublic]);
      return { ...notes, assets: notes.assets.toReversed() };
    };
    const { gh, writes } = github(released);
    prepare(automatic, gh, input, render);
    publishRelease(root, automatic, gh, input, render);
    const expected = [automatic.version, repository, visibility === "public"];
    assert.deepEqual(calls, [expected, expected]);
    assert.deepEqual(writes, []);
  }
});

test("missing, blank or incorrectly mapped desktop notes fail both gates before writes", (t) => {
  const root = fixture(t);
  const { gh, writes } = github();
  for (const render of [
    () => {
      throw new Error("Missing release notes");
    },
    () => ({ ...notes, title: " " }),
    () => ({ ...notes, body: "\n" }),
    () => ({ ...notes, assets: notes.assets.slice(1) }),
    () => ({ ...notes, assets: [...notes.assets, notes.assets[0]] }),
    () => ({ ...notes, assets: [notes.assets[1], ...notes.assets.slice(1)] }),
    () => ({ ...notes, assets: [prefix + "apk", ...notes.assets.slice(1)] }),
    () => fixtureNotes("1.21.0"),
  ]) {
    assert.throws(() => prepare(automatic, gh, desktopEnv, render), /release notes/i);
    assert.throws(() => publishRelease(root, automatic, gh, desktopEnv, render), /release notes/i);
  }
  assert.throws(() => publishRelease(root, automatic, gh, {}, fixtureNotes), /GITHUB_REPOSITORY/);
  assert.deepEqual(writes, []);
});

test("Offline and Android tag verification never require release notes", (t) => {
  const { gh, writes } = github(released, released);
  const reject = () => assert.fail("Unexpected notes lookup");
  prepare(manual, gh, desktopEnv, reject);
  prepare(automatic, gh, { CALLER_VERSION: automatic.version }, reject);
  prepare(automatic, gh, { GITHUB_JOB: "sign" }, reject);
  publishRelease(fixture(t, manual), manual, gh, {}, reject);
  assert.deepEqual(
    writes.map(([command]) => command),
    ["upload"],
  );
});

test("creates a draft only on not found, uploads 14 and publishes after remote verification", (t) => {
  const { gh, writes } = github(notFound, draft, { ...draft, assets }, released);
  publish(fixture(t), automatic, gh);
  assert.deepEqual(
    writes.map(([cmd]) => cmd),
    ["create", "upload", "edit"],
  );
  assert.ok(
    writes[0].includes("--verify-tag") && writes[0].includes("--draft") && writes[0].includes(sha),
  );
  assert.equal(writes[1].slice(3).length, 14);
  assert.deepEqual(writes[0].slice(-4), metadata);
  assert.ok(!writes[0].includes("--generate-notes"));
  assert.deepEqual(writes[2], ["edit", tag, "--draft=false", ...metadata]);
});

test("resumes a partial draft but leaves a published release intact", (t) => {
  const root = fixture(t);
  const retry = github({ ...draft, assets: assets.slice(0, 2) }, { ...draft, assets }, released);
  publish(root, automatic, retry.gh);
  assert.deepEqual(
    retry.writes.map(([cmd]) => cmd),
    ["upload", "edit"],
  );
  const done = github({
    ...released,
    name: "Editorial title",
    body: "Published notes edited by the maintainer",
    assets: assets.map((asset) => ({ ...asset, state: "UPLOADED" })),
  });
  publish(root, automatic, done.gh);
  assert.deepEqual(done.writes, []);
});

test("a stale draft is repaired and rechecked before uploading, with CRLF tolerated", (t) => {
  const root = fixture(t);
  const synced = { ...draft, body: notes.body.replaceAll("\n", "\r\n") };
  for (const stale of [
    { ...draft, body: "old" },
    { ...draft, name: "old" },
  ]) {
    const { gh, writes } = github(stale, synced, { ...synced, assets }, released);
    publish(root, automatic, gh);
    assert.deepEqual(writes[0], ["edit", tag, "--draft", ...metadata]);
    assert.equal(writes[1][0], "upload");
    assert.deepEqual(writes[2], ["edit", tag, "--draft=false", ...metadata]);
  }
});

test("incorrect draft metadata after create, repair or upload blocks publication", (t) => {
  const root = fixture(t);
  for (const stale of [
    { ...draft, name: "wrong" },
    { ...draft, body: "wrong" },
  ]) {
    const created = github(notFound, stale);
    const repaired = github(stale, stale);
    const uploaded = github(draft, { ...stale, assets });
    for (const { gh, writes } of [created, repaired, uploaded]) {
      assert.throws(() => publish(root, automatic, gh), /notes do not match/);
      assert.equal(writes.length, 1);
      assert.ok(!writes[0].includes("--draft=false"));
    }
    assert.equal(created.writes[0][0], "create");
    assert.equal(repaired.writes[0][0], "edit");
    assert.equal(uploaded.writes[0][0], "upload");
  }
  for (const changed of [
    { ...draft, isPrerelease: true },
    { ...draft, tagName: "v1.2.3" },
    { ...draft, assets: [apk] },
  ]) {
    const { gh, writes } = github({ ...changed, body: "stale" });
    assert.throws(() => publish(root, automatic, gh), /channel|draft|asset/);
    assert.deepEqual(writes, []);
  }
  const changed = github(draft, { ...draft, assets }, { ...released, body: "unexpected" });
  assert.throws(() => publish(root, automatic, changed.gh), /notes do not match/);
});

test("bad uploads remain drafts; lookup errors never create releases", (t) => {
  const root = fixture(t);
  const failure = github(new Error("network"));
  assert.throws(() => publish(root, automatic, failure.gh), /network/);
  assert.deepEqual(failure.writes, []);
  for (const invalid of [
    assets.slice(1),
    [...assets, assets[0]],
    [...assets, { name: "extra", size: 2, state: "uploaded" }],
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

const apk = { name: prefix + "apk", size: 2, state: "uploaded" };
const ipa = { name: prefix + "unsigned.ipa", size: 2, state: "uploaded" };
const full = { ...released, assets: [...assets, apk, ipa] };

test("desktop retries and Offline updates preserve zero, one or both published mobile assets", (t) => {
  const all = fixture(t);
  const offline = fixture(t, manual);
  for (const mobile of [[], [apk], [ipa], [apk, ipa]]) {
    const current = { ...released, assets: [...assets, ...mobile] };
    const retry = github(current);
    publish(all, automatic, retry.gh);
    assert.deepEqual(retry.writes, []);
    const repair = github({ ...released, assets: [...assets.slice(0, 10), ...mobile] }, current);
    publish(offline, manual, repair.gh);
    assert.equal(repair.writes.length, 1);
    assert.equal(repair.writes[0].slice(3).length, 4);
    assert.ok(
      repair.writes[0].slice(3).every((path) => basename(path).startsWith(prefix + "Offline.")),
    );
  }
  const early = github({ ...draft, assets: [apk] });
  assert.throws(() => publish(all, automatic, early.gh), /Unexpected/);
  assert.deepEqual(early.writes, []);
});

test("mobile preflight requires a matching published tag with 14 valid desktop files", () => {
  for (const invalid of [
    notFound,
    draft,
    { ...released, tagName: "v2.0.0" },
    { ...released, assets: assets.slice(1) },
    { ...released, assets: [{ ...assets[0], size: 0 }, ...assets.slice(1)] },
    { ...released, assets: [...assets, apk, apk] },
    { ...released, assets: [...assets, { ...ipa, name: prefix + "ipa" }] },
    { ...released, assets: [...assets, { ...apk, name: "DSH.NSH_1.2.0.apk" }] },
  ]) {
    for (const context of [automatic, manual]) {
      const { gh, writes } = github(invalid);
      assert.throws(() => prepareMobile(context, gh), /missing|published|asset/);
      assert.deepEqual(writes, []);
    }
  }
  assert.throws(
    () => prepareMobile({ ...automatic, version: "2100.0.0" }, () => assert.fail()),
    /range/,
  );
  assert.throws(() => prepareMobile(automatic, () => commit.replace(sha, "b".repeat(40))), /moved/);
});

test("mobile validates exactly two isolated nonempty files before any API access", (t) => {
  const root = fixture(t, automatic, mobileMatrix);
  const reject = () =>
    assert.throws(
      () => publishMobile(root, automatic, () => assert.fail("GitHub accessed")),
      /Expected|Invalid file/,
    );
  const file = join(root, "mobile-ios", ipa.name);
  for (const other of [
    join(root, "mobile-ios", prefix + "ipa"),
    join(root, "mobile-ios", "DSH.NSH_2.0.0.unsigned.ipa"),
    join(root, "mobile-android", ipa.name),
  ]) {
    renameSync(file, other);
    reject();
    renameSync(other, file);
  }
  const extra = join(root, "mobile-extra");
  mkdirSync(extra);
  reject();
  rmSync(extra, { recursive: true });
  writeFileSync(file, "");
  reject();
  rmSync(file);
  reject();
});

test("automatic mobile retries only add missing assets and never clobber", (t) => {
  const root = fixture(t, automatic, mobileMatrix);
  for (const existing of [[], [apk], [ipa], [apk, ipa]]) {
    // Already uploaded assets can differ in size from a rebuild.
    const kept = existing.map((asset) => ({ ...asset, size: 5 }));
    const missing = [apk, ipa].filter((asset) => !existing.includes(asset));
    const { gh, writes } = github(
      { ...released, assets: [...assets, ...kept] },
      { ...released, assets: [...assets, ...kept, ...missing] },
    );
    publishMobile(root, automatic, gh);
    assert.deepEqual(
      writes,
      missing.length
        ? [
            [
              "upload",
              tag,
              ...missing.map((asset) =>
                join(root, asset === apk ? "mobile-android" : "mobile-ios", asset.name),
              ),
            ],
          ]
        : [],
    );
  }
});

test("manual repair may replace only the APK and unsigned IPA; automatic and desktop reject broken mobile assets", (t) => {
  const root = fixture(t, manual, mobileMatrix);
  const desktop = fixture(t);
  const offline = fixture(t, manual);
  const broken = { ...released, assets: [...assets, { ...apk, size: 0, state: "starter" }, ipa] };
  for (const current of [released, full, broken]) {
    const { gh, writes } = github(current, full);
    publishMobile(root, manual, gh);
    assert.deepEqual(writes, [
      [
        "upload",
        tag,
        "--clobber",
        join(root, "mobile-android", apk.name),
        join(root, "mobile-ios", ipa.name),
      ],
    ]);
  }
  for (const run of [
    (gh: GitHubCLI) => publishMobile(root, automatic, gh),
    (gh: GitHubCLI) => publish(desktop, automatic, gh),
    (gh: GitHubCLI) => publish(offline, manual, gh),
  ]) {
    const { gh, writes } = github(broken);
    assert.throws(() => run(gh), /Invalid release asset/);
    assert.deepEqual(writes, []);
  }
});

test("mobile postflight requires 14 desktop assets plus both successful uploads", (t) => {
  const root = fixture(t, automatic, mobileMatrix);
  for (const after of [
    assets,
    full.assets.slice(1),
    [...assets, apk],
    [...assets, ipa, { ...apk, size: 3 }],
    [...assets, apk, { ...ipa, state: "starter" }],
  ]) {
    const { gh, writes } = github(released, { ...released, assets: after });
    assert.throws(() => publishMobile(root, automatic, gh), /asset/);
    assert.deepEqual(
      writes.map(([cmd]) => cmd),
      ["upload"],
    );
  }
});

const alphaTag = "app-v0.1.0-alpha.1";
const alphaEnv = { ...env, GITHUB_REF: `refs/tags/${alphaTag}`, CALLER_VERSION: "0.1.0-alpha.1" };
const alpha = source(alphaEnv, sha);
const alphaNotes = renderNotes(alpha.version, repository);
const alphaRelease = {
  ...released,
  name: alphaNotes.title,
  body: alphaNotes.body,
  tagName: alphaTag,
  isPrerelease: true,
  assets: assets.map((asset) => ({ ...asset, name: asset.name.replace("1.20.0", alpha.version) })),
};

test("App alpha keeps the exact tag, caller version, asset names and pre-release flags", (t) => {
  assert.equal(alpha.tag, alphaTag);
  assert.equal(alpha.version, "0.1.0-alpha.1");
  assert.throws(() => source({ ...alphaEnv, CALLER_VERSION: "0.1.0" }, sha), /Caller/);
  const start = { ...alphaRelease, isDraft: true, assets: [] };
  const { gh, writes } = githubFor(
    alphaTag,
    notFound,
    start,
    { ...alphaRelease, isDraft: true },
    alphaRelease,
  );
  prepare(alpha, gh, desktopEnv);
  publishRelease(fixture(t, alpha), alpha, gh, desktopEnv);
  assert.deepEqual(
    writes.map(([cmd]) => cmd),
    ["create", "upload", "edit"],
  );
  for (const args of [writes[0], writes[2]]) {
    assert.ok(args.includes("--prerelease") && args.includes("--latest=false"));
    assert.deepEqual(args.slice(-4), ["--title", alphaNotes.title, "--notes", alphaNotes.body]);
  }
  assert.deepEqual(
    writes[1]
      .slice(3)
      .map((path) => basename(path))
      .sort(),
    alphaRelease.assets.map((asset) => asset.name).sort(),
  );
  const retry = githubFor(alphaTag, alphaRelease);
  publish(fixture(t, alpha), alpha, retry.gh);
  assert.deepEqual(retry.writes, []);
});

test("the checked-in alpha notes repair a draft without making it latest or stable", (t) => {
  const ready = { ...alphaRelease, isDraft: true };
  const stale = { ...ready, name: alphaTag, body: "generated" };
  const { gh, writes } = githubFor(alphaTag, stale, ready, ready, alphaRelease);
  publishRelease(fixture(t, alpha), alpha, gh, { GITHUB_REPOSITORY: repository });
  for (const [index, flag] of [
    [0, "--draft"],
    [2, "--draft=false"],
  ] as const) {
    assert.deepEqual(writes[index], [
      "edit",
      alphaTag,
      flag,
      "--prerelease",
      "--latest=false",
      "--title",
      alphaNotes.title,
      "--notes",
      alphaNotes.body,
    ]);
  }
});

test("wrong release channel blocks desktop, Offline, and mobile; publication is rechecked", (t) => {
  const wrong = { ...alphaRelease, isPrerelease: false };
  const offline = source(
    { ...alphaEnv, GITHUB_EVENT_NAME: "workflow_dispatch", CALLER_VERSION: "" },
    sha,
  );
  for (const context of [alpha, offline]) {
    const { gh, writes } = githubFor(alphaTag, wrong, wrong);
    assert.throws(() => publish(fixture(t, context), context, gh), /channel/);
    assert.throws(() => prepareMobile(context, gh), /channel/);
    assert.deepEqual(writes, []);
  }
  const stable = github({ ...released, isPrerelease: true });
  assert.throws(() => publish(fixture(t), automatic, stable.gh), /channel/);
  const alphaDraft = { ...alphaRelease, isDraft: true };
  const invalidDraft = githubFor(alphaTag, { ...wrong, isDraft: true });
  assert.throws(() => publish(fixture(t, alpha), alpha, invalidDraft.gh), /channel/);
  assert.deepEqual(invalidDraft.writes, []);
  const afterEdit = githubFor(alphaTag, alphaDraft, alphaDraft, wrong);
  assert.throws(() => publish(fixture(t, alpha), alpha, afterEdit.gh), /channel/);
});

test("mobile dispatch requires a protected tag, no caller override and an explicit platform", () => {
  const called = { ...alphaEnv, MOBILE_PLATFORM: "both" };
  assert.equal(requestedMobile(called), "mobile");
  assert.throws(() => requestedMobile({ ...called, CALLER_VERSION: "" }), /caller/);
  assert.throws(() => requestedMobile({ ...called, MOBILE_PLATFORM: "android" }), /platform/);
  const direct = {
    ...called,
    GITHUB_EVENT_NAME: "workflow_dispatch",
    CALLER_VERSION: "",
    TAG_PROTECTED: "true",
  };
  assert.equal(requestedMobile(direct), "mobile");
  for (const platform of ["ios", "android"]) {
    assert.equal(requestedMobile({ ...direct, MOBILE_PLATFORM: platform }), platform);
  }
  assert.throws(() => requestedMobile({ ...direct, MOBILE_PLATFORM: "test" }), /platform/);
  assert.throws(() => requestedMobile({ ...direct, TAG_PROTECTED: "false" }), /protected/);
  assert.throws(() => requestedMobile({ ...direct, CALLER_VERSION: alpha.version }), /protected/);
});

test("only successful mobile jobs select artifacts; neither successful denies upload", () => {
  assert.equal(mobileTarget({ ANDROID_RESULT: "success", IOS_RESULT: "success" }), "mobile");
  for (const result of ["failure", "skipped", "cancelled"]) {
    assert.equal(mobileTarget({ ANDROID_RESULT: result, IOS_RESULT: "success" }), "ios");
    assert.equal(mobileTarget({ ANDROID_RESULT: "success", IOS_RESULT: result }), "android");
    assert.throws(
      () => mobileTarget({ ANDROID_RESULT: result, IOS_RESULT: result }),
      /No successful/,
    );
  }
  assert.throws(() => mobileTarget({}), /No successful/);
});

test("iOS can ship alone after signing fails; Android can later complete the same pre-release", (t) => {
  const ipaName = "DSH.NSH_0.1.0-alpha.1.unsigned.ipa";
  const apkName = "DSH.NSH_0.1.0-alpha.1.apk";
  const iosRelease = {
    ...alphaRelease,
    assets: [...alphaRelease.assets, { ...ipa, name: ipaName }],
  };
  const complete = { ...iosRelease, assets: [...iosRelease.assets, { ...apk, name: apkName }] };
  const ios = fixture(t, alpha, [mobileMatrix[1]]);
  const android = fixture(t, alpha, [mobileMatrix[0]]);
  const first = githubFor(alphaTag, alphaRelease, iosRelease);
  publishMobile(ios, alpha, first.gh, "ios");
  assert.deepEqual(first.writes, [["upload", alphaTag, join(ios, "mobile-ios", ipaName)]]);
  const repeated = githubFor(alphaTag, iosRelease);
  publishMobile(ios, alpha, repeated.gh, "ios");
  assert.deepEqual(repeated.writes, []);
  const repair = githubFor(alphaTag, iosRelease, complete);
  publishMobile(android, { ...alpha, manual: true }, repair.gh, "android");
  assert.deepEqual(repair.writes, [
    ["upload", alphaTag, "--clobber", join(android, "mobile-android", apkName)],
  ]);
  for (const missing of [
    iosRelease,
    { ...complete, assets: complete.assets.filter(({ name }) => name !== ipaName) },
  ]) {
    const partial = githubFor(alphaTag, iosRelease, missing);
    assert.throws(() => publishMobile(android, alpha, partial.gh, "android"), /Missing/);
  }
});

test("single-platform uploads reject staging/test APKs, extra platforms and damaged siblings", (t) => {
  for (const groups of [
    [["staging-android", "apk"]],
    [["test-android", "apk"]],
    [["mobile-android", "test.apk"]],
    mobileMatrix,
  ]) {
    const root = fixture(t, automatic, groups);
    assert.throws(
      () => publishMobile(root, automatic, () => assert.fail("GitHub accessed"), "android"),
      /Expected exactly/,
    );
  }
  const ios = fixture(t, manual, [mobileMatrix[1]]);
  const partial = github({ ...released, assets: [...assets, { ...apk, state: "starter" }] });
  assert.throws(() => publishMobile(ios, manual, partial.gh, "ios"), /Invalid release asset/);
  assert.deepEqual(partial.writes, []);
});
