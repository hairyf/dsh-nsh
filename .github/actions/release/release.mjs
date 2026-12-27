import { execFileSync } from "node:child_process";
import { appendFileSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const standard = {
  "standard-linux-x64": ["amd64.AppImage", "amd64.deb"],
  "standard-linux-arm64": ["aarch64.AppImage", "arm64.deb"],
  "standard-macos-x64": ["x64.dmg"],
  "standard-macos-arm64": ["aarch64.dmg"],
  "standard-windows-x64": ["x64.exe", "x64.msi"],
  "standard-windows-arm64": ["arm64.exe", "arm64.msi"],
};
const offline = {
  "offline-linux-x64": ["Offline.deb"],
  "offline-macos-x64": ["Offline.x64.dmg"],
  "offline-macos-arm64": ["Offline.aarch64.dmg"],
  "offline-windows-x64": ["Offline.exe"],
};
const all = { ...standard, ...offline };

export function source(env, head) {
  const { GITHUB_REF: ref, GITHUB_SHA: sha, GITHUB_EVENT_NAME: event, CALLER_VERSION } = env;
  const manual = event === "workflow_dispatch";
  if (
    (!manual && event !== "push") ||
    !/^refs\/tags\/v(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(ref)
  ) {
    throw new Error("Expected a vX.Y.Z tag push or dispatch on that tag");
  }
  const tag = ref.slice("refs/tags/".length);
  const version = tag.slice(1);
  if (CALLER_VERSION !== undefined && CALLER_VERSION !== (manual ? "" : version)) {
    throw new Error("Caller version does not match the release tag");
  }
  if (!/^[a-f0-9]{40}$/.test(sha) || head !== sha) throw new Error("Wrong checkout commit");
  return { tag, version, sha, manual };
}

// Look up the exact tag, not a branch with the same name. Peel annotated tags.
export function verifyTag({ tag, sha }, gh) {
  const git = "repos/{owner}/{repo}/git";
  let { object } = JSON.parse(gh("api", `${git}/ref/tags/${tag}`));
  while (object.type === "tag") {
    object = JSON.parse(gh("api", `${git}/tags/${object.sha}`)).object;
  }
  if (object.type !== "commit" || object.sha !== sha) throw new Error("Release tag moved");
}

function exactEntries(dir, expected) {
  if (!lstatSync(dir).isDirectory()) throw new Error(`Expected directory: ${dir}`);
  const entries = readdirSync(dir);
  if (entries.length !== expected.length || expected.some((name) => !entries.includes(name))) {
    throw new Error(
      `Expected exactly ${expected.join(", ")} in ${dir}; got ${JSON.stringify(entries)}`,
    );
  }
}

export function installers(root, { version, manual }) {
  const groups = manual ? offline : all;
  exactEntries(root, Object.keys(groups));
  const files = new Map();
  for (const [group, suffixes] of Object.entries(groups)) {
    const dir = join(root, group);
    const names = suffixes.map((suffix) => `DSH.NSH_${version}.${suffix}`);
    exactEntries(dir, names);
    for (const name of names) {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (!stat.isFile() || !stat.size || files.has(name)) throw new Error(`Invalid file: ${path}`);
      files.set(name, { path, size: stat.size });
    }
  }
  return files;
}

function checkRelease(release, { tag, version, manual }, files, complete) {
  if (release.tagName !== tag || release.isDraft !== !manual) {
    throw new Error(manual ? "Expected an existing published release" : "Expected a release draft");
  }
  const expected = new Set(
    Object.values(all)
      .flat()
      .map((suffix) => `DSH.NSH_${version}.${suffix}`),
  );
  for (const { name, size, state } of release.assets) {
    if (!expected.delete(name)) throw new Error("Unexpected or duplicate release asset");
    // Only the current upload set may be incomplete before a retry.
    if (!complete && files.has(name)) continue;
    if (
      state?.toLowerCase() !== "uploaded" ||
      !(size > 0) ||
      (files.has(name) && files.get(name).size !== size)
    ) {
      throw new Error(`Invalid release asset: ${name}`);
    }
  }
  if (!complete) for (const name of files.keys()) expected.delete(name);
  if (expected.size) throw new Error(`Missing release assets: ${[...expected].join(", ")}`);
}

export function publish(root, context, gh) {
  const { tag, sha, manual } = context;
  const files = installers(root, context);
  const view = () => JSON.parse(gh("release", "view", tag, "--json", "tagName,isDraft,assets"));
  verifyTag(context, gh);
  let release;
  try {
    release = view();
  } catch (error) {
    // Never interpret a network or authentication error as a missing release.
    if (manual || error.stderr?.trim() !== "release not found") throw error;
    gh(
      "release",
      "create",
      tag,
      "--verify-tag",
      "--target",
      sha,
      "--draft",
      "--title",
      tag,
      "--generate-notes",
    );
    release = view();
  }
  if (!manual && release.isDraft === false) {
    // A successful automatic run may be retried after an independent Offline rebuild.
    checkRelease(release, { ...context, manual: true }, new Map(), true);
    return;
  }
  checkRelease(release, context, files, false);
  gh("release", "upload", tag, "--clobber", ...Array.from(files.values(), (file) => file.path));
  checkRelease(view(), context, files, true);
  verifyTag(context, gh);
  if (!manual) gh("release", "edit", tag, "--draft=false");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const context = source(
    env,
    execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  );
  const gh = (...args) =>
    execFileSync("gh", args, {
      encoding: "utf8",
      env: { ...env, GH_REPO: env.GITHUB_REPOSITORY },
      stdio: ["ignore", "pipe", "pipe"],
    });
  if (process.argv[2] === "prepare") {
    verifyTag(context, gh);
    appendFileSync(env.GITHUB_OUTPUT, `version=${context.version}\n`);
  } else if (process.argv[2] === "publish") {
    publish(join(env.RUNNER_TEMP, "installers"), context, gh);
  } else {
    throw new Error("Expected prepare or publish");
  }
}
