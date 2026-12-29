import { platforms, packages } from "./targets.ts";

export function plan(paths?: string[]) {
  const hosts = new Set<string>();
  const builds = new Set<string>();
  let app = false;
  let tui = false;
  let rust = false;
  const all = () => {
    app = tui = rust = true;
    for (const { id } of platforms) hosts.add(id);
  };
  if (!paths) all();
  for (const path of paths ?? []) {
    if (
      /^(docs|\.agents|\.codex\/skills|\.github\/ISSUE_TEMPLATE|\.github\/release-notes)\//.test(
        path,
      )
    )
      continue;
    if (/^CHANGELOG\/unreleased\/[^/]+\.md$/.test(path)) continue;
    if (["README.md", "README.zh.md", ".github/README.md", "AGENTS.md", "LICENSE"].includes(path))
      continue;
    if (path.endsWith(".rs") || path.includes("/server/")) {
      all();
      continue;
    }
    if (
      /^(packages\/tui\/|\.github\/(actions\/(test-)?tui\/|scripts\/tui\/|workflows\/release-tui\.yml))/.test(
        path,
      )
    ) {
      tui = true;
      for (const row of platforms) if (row.product === "TUI") hosts.add(row.id);
      for (const row of packages) if (row.flavor === "dnsh") builds.add(row.id);
      continue;
    }
    if (
      /^\.github\/(workflows\/packages\.yml|actions\/build\/|scripts\/(build|release)\/)/.test(
        path,
      ) ||
      ["nsh.json", ".github/workflows/release.yml", ".github/scripts/quality/targets.ts"].includes(
        path,
      )
    ) {
      all();
      for (const row of packages) builds.add(row.id);
      continue;
    }
    const offlineRuntime = path === "server/dsh-version.txt" || path === "server/dsh.lock";
    if (offlineRuntime) all();
    const packaging = path.match(
      /^\.github\/(?:(?:scripts|actions)\/(?:package-)?|workflows\/build-(?:test-)?)(android|ios|linux|macos|windows|offline)(?:\/|[.-])/,
    );
    const platform = offlineRuntime ? "offline" : packaging?.[1];
    if (platform) {
      app = true;
      const sharedRuntime = path === ".github/scripts/package-windows/runtime.ts";
      for (const row of packages) {
        if (platform === "offline" ? row.flavor !== "offline" : row.platform !== platform) continue;
        if (row.flavor === "dnsh") {
          if (!sharedRuntime) continue;
          tui = true;
          hosts.add("tui-" + row.platform);
        } else {
          hosts.add("app-" + row.platform);
        }
        builds.add(row.id);
      }
      continue;
    }
    const client = /^(client|plugins\/adapt|plugins\/registry)\//.test(path);
    if (client && path.includes("/tests/unit/")) continue;
    if (path.startsWith("client/app/") && path !== "client/app/tests/sunset.test.png") app = true;
    else if (path.startsWith("client/tui/")) tui = true;
    else if (
      client ||
      path.startsWith("assets/") ||
      ["theme.json", "tsconfig.json"].includes(path)
    ) {
      app = tui = true;
    } else {
      all();
      continue;
    }
    if (path.includes("/tui/")) {
      if (
        /\/(app\.tsx|prompt\/|layout\/|ui\/tui-input|utils\/(quit|cells)|.*keyboard)/.test(path)
      ) {
        for (const row of platforms) if (row.product === "TUI") hosts.add(row.id);
      }
    } else if (
      path.endsWith("/native-smoke.test.ts") ||
      path.endsWith("/device-restore.fixture.tsx")
    ) {
      for (const row of platforms) if (row.product === "App") hosts.add(row.id);
    } else {
      if (path.endsWith("/zoom.tsx") || path.endsWith("/zoom.test.ts")) {
        hosts.add("app-linux");
        hosts.add("app-macos");
        hosts.add("app-windows");
      }
      if (/\/browser\/|webview|\.windows\./.test(path)) hosts.add("app-windows");
      if (
        /mobile|onboarding|device-restore|remote-connection|avatar|create-look|photo|notification|speech|camera|\.ios\.|\.android\./.test(
          path,
        )
      ) {
        hosts.add("app-ios");
        hosts.add("app-android");
      }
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
