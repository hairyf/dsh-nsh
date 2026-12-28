import { execFileSync } from "node:child_process";
import { appendFileSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { runners, tuiAsset } from "../tui/packages.ts";
import { mobileBuild } from "./mobile.ts";
import { renderNotes } from "./notes.ts";
import { appTag, appVersion, isAppAlpha } from "./version.ts";

type ReleaseContext = { tag: string; version: string; sha: string; manual: boolean };
type Installer = { path: string; size: number };
type GitObject = { type: string; sha: string };
export type GitHubCLI = (
  command: "api" | "release",
  operation: string,
  ...args: string[]
) => string;
export type Release = {
  tagName: string;
  name: string;
  body: string;
  isDraft: boolean;
  isPrerelease: boolean;
  assets: { name: string; size: number; state: string; digest?: string; id?: number }[];
};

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
export const desktop = { ...standard, ...offline };
const android = { "mobile-android": ["apk"] };
const ios = { "mobile-ios": ["unsigned.ipa"] };
export const mobile = { ...android, ...ios };
const targets = { android, ios, mobile };
type MobileTarget = keyof typeof targets;

export function archives(version: string) {
  const desktop = ["x86_64", "aarch64"].flatMap((arch) => [
    `DSH-NSH-${version}-linux-${arch}.tar.gz`,
    `DSH-NSH-${version}-macos-${arch}.tar.gz`,
    `dsh-nsh-${version}-windows-${arch}.zip`,
  ]);
  const tui = Object.keys(runners).map((key) => tuiAsset(version, key));
  const feed = [`dsh-nsh-${version}-android.apk`, "notes.zh.md", "latest.json", "latest.json.sig"];
  return { desktop, tui, feed };
}

export function requestedMobile(env: NodeJS.ProcessEnv): MobileTarget {
  const { GITHUB_EVENT_NAME: event, MOBILE_PLATFORM: platform } = env;
  if (event === "workflow_dispatch") {
    if (env.TAG_PROTECTED !== "true" || env.CALLER_VERSION !== "") {
      throw new Error("Dispatch directly on the protected release tag");
    }
    if (platform === "ios" || platform === "android") return platform;
  } else if (event !== "push" || !env.CALLER_VERSION) {
    throw new Error("Expected the desktop release caller");
  }
  if (platform !== "both") throw new Error("Unexpected mobile platform");
  return "mobile";
}

export function mobileTarget(env: NodeJS.ProcessEnv): MobileTarget {
  const apk = env.ANDROID_RESULT === "success";
  const ipa = env.IOS_RESULT === "success";
  if (apk && ipa) return "mobile";
  if (apk) return "android";
  if (ipa) return "ios";
  throw new Error("No successful mobile release build");
}
type Groups = Record<string, string[]>;

export function assetNames(groups: Groups, version: string) {
  return new Set(
    Object.values(groups)
      .flat()
      .map((suffix) => `DSH.NSH_${version}.${suffix}`),
  );
}

export function source(env: NodeJS.ProcessEnv, head: string): ReleaseContext {
  const { GITHUB_REF: ref, GITHUB_SHA: sha, GITHUB_EVENT_NAME: event, CALLER_VERSION } = env;
  const manual = event === "workflow_dispatch";
  const match = /^refs\/tags\/(?:app-)?v(.+)$/.exec(ref ?? "");
  if ((!manual && event !== "push") || !match) throw new Error("Expected an App release tag");
  const version = appVersion(match[1]);
  const tag = appTag(version);
  if (ref !== `refs/tags/${tag}`) throw new Error("Wrong tag for App release channel");
  if (CALLER_VERSION !== undefined && CALLER_VERSION !== (manual ? "" : version)) {
    throw new Error("Caller version does not match the release tag");
  }
  if (!sha || !/^[a-f0-9]{40}$/.test(sha) || head !== sha) throw new Error("Wrong checkout commit");
  return { tag, version, sha, manual };
}

// Look up the exact tag, not a branch with the same name. Peel annotated tags.
export function verifyTag({ tag, sha }: ReleaseContext, gh: GitHubCLI) {
  const lookup = (path: string): GitObject =>
    JSON.parse(gh("api", `repos/{owner}/{repo}/git/${path}`)).object;
  let object = lookup(`ref/tags/${tag}`);
  while (object.type === "tag") {
    object = lookup(`tags/${object.sha}`);
  }
  if (object.type !== "commit" || object.sha !== sha) throw new Error("Release tag moved");
}

export function exactEntries(dir: string, expected: string[]) {
  if (!lstatSync(dir).isDirectory()) throw new Error(`Expected directory: ${dir}`);
  const entries = readdirSync(dir);
  if (entries.length !== expected.length || expected.some((name) => !entries.includes(name))) {
    throw new Error(
      `Expected exactly ${expected.join(", ")} in ${dir}; got ${JSON.stringify(entries)}`,
    );
  }
}

export function installers(
  root: string,
  { version, manual }: ReleaseContext,
  kind: "desktop" | MobileTarget = "desktop",
) {
  const groups = kind === "desktop" ? (manual ? offline : desktop) : targets[kind];
  exactEntries(root, Object.keys(groups));
  const files = new Map<string, Installer>();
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

function desktopNotes(version: string, env: NodeJS.ProcessEnv, render: typeof renderNotes) {
  if (!env.GITHUB_REPOSITORY) throw new Error("Missing GITHUB_REPOSITORY");
  const notes = render(version, env.GITHUB_REPOSITORY, env.RELEASE_VISIBILITY === "public");
  if (!notes.title.trim() || !notes.body.trim()) throw new Error("Empty release notes");
  const expected = assetNames(desktop, version);
  if (
    notes.assets.length !== expected.size ||
    [...expected].some((name) => !notes.assets.includes(name))
  ) {
    throw new Error("Release notes must cover exactly the desktop installers");
  }
  return notes;
}

export function prepare(
  context: ReleaseContext,
  gh: GitHubCLI,
  env: NodeJS.ProcessEnv,
  render = renderNotes,
) {
  verifyTag(context, gh);
  // Only the main desktop workflow sets this key. An empty value is private.
  // Offline builds and Android signing reuse this command just to verify the tag.
  if (!context.manual && env.RELEASE_VISIBILITY !== undefined) {
    desktopNotes(context.version, env, render);
  }
}

function view(tag: string, gh: GitHubCLI): Release {
  return JSON.parse(
    gh("release", "view", tag, "--json", "tagName,name,body,isDraft,isPrerelease,assets"),
  );
}

function matchesNotes(release: Release, notes: ReturnType<typeof renderNotes>) {
  return (
    release.name === notes.title &&
    release.body?.replaceAll("\r\n", "\n") === notes.body.replaceAll("\r\n", "\n")
  );
}

// Drafts contain desktop installers only. After publication either mobile asset
// may already exist, including when only one upload in a previous run succeeded.
function checkRelease(
  release: Release,
  { tag, version }: ReleaseContext,
  {
    draft = false,
    notes,
    replacing,
    uploaded,
    requiredMobile,
  }: {
    draft?: boolean;
    notes?: ReturnType<typeof renderNotes>;
    replacing?: ReadonlySet<string>;
    uploaded?: ReadonlyMap<string, Installer>;
    requiredMobile?: ReadonlySet<string>;
  } = {},
) {
  if (release.tagName !== tag || release.isDraft !== draft) {
    throw new Error(draft ? "Expected a release draft" : "Expected an existing published release");
  }
  if (release.isPrerelease !== isAppAlpha(version)) throw new Error("Wrong release channel");
  if (notes && !matchesNotes(release, notes)) throw new Error("Release notes do not match");
  const expected = assetNames(desktop, version);
  const optional = draft ? new Set<string>() : assetNames(mobile, version);
  if (!draft) for (const file of Object.values(archives(version)).flat()) optional.add(file);
  for (const { name, size, state } of release.assets) {
    if (!expected.delete(name) && !optional.delete(name))
      throw new Error("Unexpected or duplicate release asset");
    if (replacing?.has(name)) continue;
    const file = uploaded?.get(name);
    if (state?.toLowerCase() !== "uploaded" || !(size > 0) || (file && file.size !== size)) {
      throw new Error(`Invalid release asset: ${name}`);
    }
  }
  if (replacing) for (const name of replacing) expected.delete(name);
  for (const name of optional) if (requiredMobile?.has(name)) expected.add(name);
  if (expected.size) throw new Error(`Missing release assets: ${[...expected].join(", ")}`);
}

export function prepareMobile(
  context: ReleaseContext,
  gh: GitHubCLI,
  target: MobileTarget = "mobile",
) {
  mobileBuild(context.version);
  verifyTag(context, gh);
  const release = view(context.tag, gh);
  // Manual dispatch can repair a broken mobile upload but never a desktop asset.
  checkRelease(release, context, {
    replacing: context.manual ? assetNames(targets[target], context.version) : undefined,
  });
  return release;
}

export function publishMobile(
  root: string,
  context: ReleaseContext,
  gh: GitHubCLI,
  target: MobileTarget = "mobile",
) {
  const files = installers(root, context, target);
  // Validate under the shared tag lock. Any previously published sibling must survive.
  const release = prepareMobile(context, gh, target);
  const requiredMobile = new Set(files.keys());
  for (const { name } of release.assets) {
    requiredMobile.add(name);
    if (!context.manual) files.delete(name);
  }
  if (!files.size) return;
  gh(
    "release",
    "upload",
    context.tag,
    ...(context.manual ? ["--clobber"] : []),
    ...Array.from(files.values(), (file) => file.path),
  );
  checkRelease(view(context.tag, gh), context, { uploaded: files, requiredMobile });
  verifyTag(context, gh);
}

export function publish(
  root: string,
  context: ReleaseContext,
  gh: GitHubCLI,
  env: NodeJS.ProcessEnv,
  render = renderNotes,
) {
  const { tag, sha, manual } = context;
  const files = installers(root, context);
  const notes = manual ? undefined : desktopNotes(context.version, env, render);
  const metadata = notes ? ["--title", notes.title, "--notes", notes.body] : [];
  const channel = isAppAlpha(context.version) ? ["--prerelease", "--latest=false"] : [];
  verifyTag(context, gh);
  let release: Release | undefined;
  try {
    release = view(tag, gh);
  } catch (error) {
    // Never interpret a network or authentication error as a missing release.
    if (
      manual ||
      !(error instanceof Error) ||
      !("stderr" in error) ||
      typeof error.stderr !== "string" ||
      error.stderr.trim() !== "release not found"
    )
      throw error;
  }
  const before = { draft: !manual, replacing: new Set(files.keys()) };
  if (release === undefined) {
    gh(
      "release",
      "create",
      tag,
      "--verify-tag",
      "--target",
      sha,
      "--draft",
      ...channel,
      ...metadata,
    );
    release = view(tag, gh);
  } else if (!manual && release.isDraft === false) {
    // A retry must not overwrite edits made after publication.
    checkRelease(release, context);
    return;
  } else if (notes && !matchesNotes(release, notes)) {
    // Repair only an existing draft on the right tag and channel, then read it back.
    checkRelease(release, context, before);
    gh("release", "edit", tag, "--draft", ...channel, ...metadata);
    release = view(tag, gh);
  }
  checkRelease(release, context, { ...before, notes });
  gh("release", "upload", tag, "--clobber", ...Array.from(files.values(), (file) => file.path));
  checkRelease(view(tag, gh), context, { draft: !manual, uploaded: files, notes });
  verifyTag(context, gh);
  if (!manual) {
    gh("release", "edit", tag, "--draft=false", ...channel, ...metadata);
    checkRelease(view(tag, gh), context, { uploaded: files, notes });
  }
}

if (import.meta.main) {
  const env = process.env;
  const context = source(
    env,
    execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  );
  const gh: GitHubCLI = (...args) =>
    execFileSync("gh", args, {
      encoding: "utf8",
      env: { ...env, GH_REPO: env.GITHUB_REPOSITORY },
      stdio: ["ignore", "pipe", "pipe"],
    });
  const command = process.argv[2];
  if (command === "prepare" || command === "prepare-mobile") {
    if (command === "prepare-mobile") prepareMobile(context, gh, requestedMobile(env));
    else prepare(context, gh, env);
    if (!env.GITHUB_OUTPUT) throw new Error("Missing GITHUB_OUTPUT");
    appendFileSync(env.GITHUB_OUTPUT, `version=${context.version}\n`);
  } else if (command === "publish" || command === "publish-mobile") {
    if (!env.RUNNER_TEMP) throw new Error("Missing RUNNER_TEMP");
    const root = join(env.RUNNER_TEMP, "installers");
    if (command === "publish-mobile") {
      const requested = requestedMobile(env);
      const target = mobileTarget(env);
      if (requested !== "mobile" && requested !== target)
        throw new Error("Unexpected artifact platform");
      publishMobile(root, context, gh, target);
    } else publish(root, context, gh, env);
  } else {
    throw new Error("Expected prepare, prepare-mobile, publish or publish-mobile");
  }
}
