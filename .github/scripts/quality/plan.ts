import { platforms, packages } from "./targets.ts";

export function plan(paths?: string[], release = false) {
  const hosts = new Set<string>();
  const builds = new Set<string>();
  let app = false;
  let tui = false;
  let rust = false;
  function allPlatforms() {
    app = tui = rust = true;
    for (const { id } of platforms) hosts.add(id);
  }
  function appHosts() {
    for (const row of platforms) if (row.product === "App") hosts.add(row.id);
  }
  function terminals() {
    for (const row of platforms) if (row.product === "TUI") hosts.add(row.id);
  }
  function offlinePackages() {
    builds.add("offline-linux-x64");
    builds.add("offline-windows-x64");
  }
  if (!paths || release) allPlatforms();
  if (release) {
    for (const row of packages) builds.add(row.id);
  }
  for (const path of paths ?? []) {
    if (
      /^packages\/extensions\/(?:[^/]+\.d\.ts|tests\/.+\.test\.ts|activation\.ts|package\.json)$/.test(
        path,
      )
    ) {
      app = tui = true;
      continue;
    }
    if (
      path === ".github/actions/test-app/action.yml" ||
      path === ".github/scripts/quality/native-smoke.ts"
    ) {
      app = true;
      appHosts();
      continue;
    }
    if (path === "docs/extensions.md") {
      app = true;
      continue;
    }
    if (
      /^(docs|website|packages\/video|\.agents|\.codex\/skills|\.github\/ISSUE_TEMPLATE|\.github\/release-notes)\//.test(
        path,
      )
    )
      continue;
    if (/^CHANGELOG\/unreleased\/[^/]+\.md$|^packages\/dsh-nsh\/.*\.md$/.test(path)) continue;
    if (
      /^(packages\/dsh-nsh-link\/|\.github\/(scripts\/link\/|workflows\/release-link\.yml))/.test(
        path,
      )
    )
      continue;
    if (["README.md", "README.zh.md", ".github/README.md", "AGENTS.md", "LICENSE"].includes(path))
      continue;
    if (/^\.github\/scripts\/.*\.test\.ts$/.test(path)) continue;
    if (
      path === ".github/workflows/ci.yml" ||
      (path.startsWith(".github/scripts/quality/") && !path.endsWith("/targets.ts")) ||
      [
        "package.json",
        "bun.lock",
        "bunfig.toml",
        ".github/package.json",
        "scripts/test-suites.ts",
      ].includes(path)
    ) {
      app = tui = rust = true;
      continue;
    }
    if (path === "nsh.json") {
      allPlatforms();
      continue;
    }
    if (path.startsWith("server/src/") || /^plugins\/builtin\/.*(?:\/server\/|\.rs$)/.test(path)) {
      app = tui = rust = true;
      if (path === "server/src/pty.rs") terminals();
      if (path.includes("/speech/")) {
        hosts.add("app-android");
        hosts.add("app-ios");
      }
      if (path === "server/src/offline.rs") offlinePackages();
      continue;
    }
    if (
      /^(packages\/dsh-nsh\/|\.github\/(actions\/(test-)?tui\/|scripts\/tui\/|workflows\/release-tui\.yml))/.test(
        path,
      )
    ) {
      tui = true;
      terminals();
      builds.add("dnsh-linux-x64");
      if (path === ".github/scripts/tui/pty.ts") builds.add("dnsh-win32-arm64");
      continue;
    }
    if (path === ".github/scripts/release/notes.ts") continue;
    if (
      /^\.github\/(workflows\/(packages|release)\.yml|actions\/build\/|scripts\/(build|release)\/|scripts\/quality\/targets\.ts)/.test(
        path,
      )
    ) {
      app = tui = true;
      if (path === ".github/scripts/quality/targets.ts") terminals();
      builds.add("standard-linux-x64");
      builds.add("dnsh-linux-x64");
      continue;
    }
    const offlineRuntime = path === "server/dsh-version.txt" || path === "server/dsh.lock";
    if (
      offlineRuntime ||
      /^\.github\/(actions\/offline\/|scripts\/offline\/|workflows\/build-offline-)/.test(path)
    ) {
      app = true;
      if (offlineRuntime) tui = rust = true;
      const os = path.match(/build-offline-(linux|macos|windows)\.yml$/)?.[1];
      if (os) builds.add(os === "macos" ? "offline-macos-arm64" : "offline-" + os + "-x64");
      else offlinePackages();
      continue;
    }
    if (path.startsWith(".github/scripts/apple/")) {
      app = true;
      hosts.add("app-ios");
      hosts.add("app-macos");
      builds.add("mobile-ios");
      builds.add("standard-macos-arm64");
      continue;
    }
    if (path === ".github/workflows/sign-macos.yml") {
      app = true;
      hosts.add("app-macos");
      builds.add("standard-macos-arm64");
      continue;
    }
    if (path === ".github/workflows/release-testflight.yml" || path === "runtime/ios/host.patch") {
      app = true;
      hosts.add("app-ios");
      builds.add("mobile-ios");
      continue;
    }
    if (/^scripts\/android-(proot|runtime)\.ts$/.test(path)) {
      app = true;
      hosts.add("app-android");
      builds.add("mobile-android");
      continue;
    }
    const platform = path.match(
      /^\.github\/(?:(?:scripts|actions)\/package-|workflows\/build-(?:test-)?)(android|ios|linux|macos|windows)(?:\/|[.-])/,
    )?.[1];
    if (platform) {
      app = true;
      hosts.add("app-" + platform);
      if (platform === "android" || platform === "ios") builds.add("mobile-" + platform);
      else
        builds.add(platform === "macos" ? "standard-macos-arm64" : "standard-" + platform + "-x64");
      if (path === ".github/scripts/package-windows/runtime.ts") {
        tui = true;
        hosts.add("tui-windows");
        builds.add("dnsh-win32-arm64");
      }
      continue;
    }
    if (path.endsWith(".rs") || path.includes("/server/")) {
      allPlatforms();
      continue;
    }
    const client = /^(client|plugins\/builtin|examples\/extension)\//.test(path);
    if (client && path.includes("/tests/unit/")) continue;
    const plugin = /^plugins\/builtin\/[^/]+\/(app|tui|tests)\//.exec(path)?.[1];
    if (
      path.startsWith("client/tui/") ||
      plugin === "tui" ||
      (plugin === "tests" && path.includes("/tui/"))
    )
      tui = true;
    else if (
      plugin ||
      (path.startsWith("client/app/") && path !== "client/app/tests/sunset.test.png")
    )
      app = true;
    else if (
      client ||
      path.startsWith("assets/") ||
      ["theme.json", "tsconfig.json"].includes(path)
    ) {
      app = tui = true;
    } else {
      allPlatforms();
      continue;
    }
    // Changes to simulated UI tests do not change what the native smoke entry runs.
    if (path.endsWith(".windows.test.ts")) hosts.add("app-windows");
    if (path.endsWith(".test.ts") && !path.endsWith("/native-smoke.test.ts")) continue;
    if (path.endsWith(".fixture.tsx") && !path.endsWith("/device-restore.fixture.tsx")) {
      if (
        /browser|webview|\.windows\.|\/panel-tools|bot\/tests\/fixtures\/visual\.fixture/.test(path)
      )
        hosts.add("app-windows");
      continue;
    }
    if (path.includes("/tui/")) {
      if (
        /\/(app\.tsx|prompt\/|layout\/|ui\/tui-input|utils\/(quit|cells)|.*keyboard)/.test(path)
      ) {
        terminals();
      }
    } else if (
      path.endsWith("/native-smoke.test.ts") ||
      path.endsWith("/device-restore.fixture.tsx")
    ) {
      appHosts();
    } else {
      if (path.endsWith("/zoom.tsx")) {
        hosts.add("app-linux");
        hosts.add("app-macos");
        hosts.add("app-windows");
      }
      if (/\/browser\/|webview|\.windows\./.test(path)) hosts.add("app-windows");
      if (
        /mobile|onboarding|device-restore|remote-connection|avatar|create-look|photo|notification|speech|camera|\/composer\.tsx$|\.ios\.|\.android\./.test(
          path,
        )
      ) {
        hosts.add("app-ios");
        hosts.add("app-android");
      }
    }
  }
  // A dnsh package job already builds the launcher and runs both the mock and PTY
  // checks. Keep other architectures and the full release matrix independent.
  if (!release) {
    for (const host of platforms) {
      if (host.product !== "TUI" || !hosts.has(host.id)) continue;
      const arch = host.platform === "macos" ? "arm64" : "x64";
      if (
        packages.some(
          (row) =>
            builds.has(row.id) &&
            row.flavor === "dnsh" &&
            "runner" in row &&
            row.runner === host.runner &&
            row.platform === host.platform &&
            row.arch === arch,
        )
      )
        hosts.delete(host.id);
    }
  }
  return {
    app,
    tui,
    rust,
    platforms: platforms.filter((row) => hosts.has(row.id)).map((row) => row.id),
    packages: packages.filter((row) => builds.has(row.id)).map((row) => row.id),
  };
}
