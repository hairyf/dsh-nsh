import assert from "node:assert/strict";
import test from "node:test";
import { changes } from "./changes.ts";
import { plan } from "./plan.ts";
import { packages, platforms, selectTargets } from "./targets.ts";

const notes = "CHANGELOG/unreleased/1798509550941-6e215165.md";
const app = "client/app/app.tsx";
const tui = "client/tui/pages/sessions.tsx";
const empty = { app: false, tui: false, rust: false, platforms: [], packages: [] };

test("an unreachable push base selects the full suites even with a formatting fallback", () => {
  for (const before of ["0".repeat(40), "f".repeat(40)]) {
    const { base, complete } = changes("push", before);
    assert.ok(base);
    assert.equal(complete, false);
  }
  assert.throws(() => changes("push", "--all"), /Invalid format base/);
});

test("release notes do not expand a code change into a full native run", () => {
  assert.deepEqual(
    plan([
      notes,
      "docs/tui-parity.md",
      "website/src/pages/[...lang].astro",
      "plugins/builtin/bot/tests/unit/read.test.ts",
      "packages/dsh-nsh-link/index.js",
      ".github/workflows/release-link.yml",
    ]),
    empty,
  );
  assert.deepEqual(plan([notes, app]), { ...empty, app: true });
  assert.deepEqual(plan([notes, tui]), { ...empty, tui: true });
  assert.deepEqual(plan([app, tui]), { ...empty, app: true, tui: true });
  assert.deepEqual(plan([notes, "plugins/builtin/bot/app/details/detail-avatar.tsx"]), {
    ...empty,
    app: true,
    platforms: ["app-android", "app-ios"],
  });
  assert.deepEqual(plan(["plugins/builtin/rewind/tui/picker.tsx"]), { ...empty, tui: true });
  assert.deepEqual(
    plan([
      "client/app/tests/device-restore.test.ts",
      "plugins/builtin/bot/tests/sidebar/mobile-drawer.test.ts",
    ]),
    { ...empty, app: true },
  );
  assert.deepEqual(plan(["client/tui/prompt/clipboard.fixture.tsx"]), { ...empty, tui: true });
  for (const path of [
    "client/app/tests/native-smoke.test.ts",
    ".github/scripts/quality/native-smoke.ts",
    ".github/actions/test-app/action.yml",
  ]) {
    assert.deepEqual(plan([path]), {
      ...empty,
      app: true,
      platforms: platforms.filter((row) => row.product === "App").map((row) => row.id),
    });
  }
});

test("cross-host moves and shared inputs select both suites", () => {
  for (const path of [
    "packages/extensions/adapters.d.ts",
    "packages/extensions/activation.ts",
    "packages/extensions/tests/author.test.ts",
    "client/shared/sessions.ts",
    "plugins/builtin/sidechat/apply.ts",
    "examples/extension/index.nsh.tsx",
    "client/inject/actions.ts",
    "client/registry/app.ts",
    "client/app/tests/sunset.test.png",
  ]) {
    assert.deepEqual(plan([path]), { ...empty, app: true, tui: true });
  }
  assert.deepEqual(
    plan([
      "client/app/features/browser/browser-page.ts",
      "client/app/tests/webview-search.windows.test.ts",
    ]).platforms,
    ["app-windows"],
  );
  assert.deepEqual(plan(["client/tui/ui/tui-input.tsx"]).platforms, [
    "tui-linux",
    "tui-macos",
    "tui-windows",
  ]);
  assert.deepEqual(plan(["client/components/native/zoom.tsx"]).platforms, [
    "app-linux",
    "app-macos",
    "app-windows",
  ]);
  assert.deepEqual(plan(["client/app/features/chat/composer.tsx"]).platforms, [
    "app-android",
    "app-ios",
  ]);
});

test("backend work uses the core suites and terminal changes add PTY checks", () => {
  const core = { ...empty, rust: true, app: true, tui: true };
  assert.deepEqual(plan(["packages/video/covers/cover-4x3.jpg"]), empty);
  assert.deepEqual(
    plan(["server/src/service.rs", "plugins/builtin/rewind/server/runtime.rs"]),
    core,
  );
  assert.deepEqual(plan(["server/src/pty.rs"]), {
    ...core,
    platforms: ["tui-linux", "tui-macos", "tui-windows"],
  });
});

test("unknown inputs, native bridge and absent ranges cover all platforms", () => {
  assert.equal(platforms.length, 8);
  for (const path of [
    "crates/dsh-native/src/lib.rs",
    "runtime/archive/server/runtime.rs",
    "runtime/agent-host/index.js",
    "runtime/browser-agent/index.mjs",
    "nsh.lock",
    "packages/extensions/native.rs",
    "new-input",
    undefined,
  ]) {
    assert.deepEqual(plan(path ? [app, path] : undefined), {
      app: true,
      tui: true,
      rust: true,
      platforms: platforms.map((p) => p.id),
      packages: [],
    });
  }
});

test("trial builds sample the affected products and release candidates build every target", () => {
  assert.equal(packages.length, 18);
  assert.deepEqual(plan([".github/scripts/package-android/package.ts"]).packages, [
    "mobile-android",
  ]);
  for (const script of ["scripts/android-proot.ts", "scripts/android-runtime.ts"]) {
    assert.deepEqual(plan([script]).packages, ["mobile-android"]);
  }
  assert.deepEqual(plan([".github/actions/package-windows/action.yml"]).packages, [
    "standard-windows-x64",
  ]);
  assert.deepEqual(plan([".github/scripts/package-windows/runtime.ts"]), {
    app: true,
    tui: true,
    rust: false,
    platforms: ["app-windows", "tui-windows"],
    packages: ["standard-windows-x64", "dnsh-win32-arm64"],
  });
  const offline = plan([".github/scripts/offline/prepare.ts"]).packages;
  assert.deepEqual(offline, ["offline-linux-x64", "offline-windows-x64"]);
  for (const pin of ["server/dsh.lock", "server/dsh-version.txt"]) {
    assert.deepEqual(plan([pin]), {
      ...empty,
      app: true,
      tui: true,
      rust: true,
      packages: offline,
    });
  }
  assert.deepEqual(plan(["packages/dsh-nsh/bin/index.js"]).packages, ["dnsh-linux-x64"]);
  const mixed = plan([
    "nsh.lock",
    ".github/scripts/package-ios/package.ts",
    "packages/dsh-nsh/package.json",
  ]);
  assert.deepEqual(mixed.packages, ["dnsh-linux-x64", "mobile-ios"]);
  assert.equal(mixed.platforms.length, 7);
  assert.ok(!mixed.platforms.includes("tui-linux"));
  assert.deepEqual(plan([".github/workflows/packages.yml"]).packages, [
    "standard-linux-x64",
    "dnsh-linux-x64",
  ]);
  assert.equal(plan(["nsh.json"]).packages.length, 0);
  assert.equal(plan(["nsh.json"], true).packages.length, 18);
  assert.equal(plan(["nsh.json"], true).platforms.length, 8);
});

test("matrix edits exercise the TUI on the runners used for its release packages", () => {
  const targets = plan([".github/scripts/quality/targets.ts"]);
  const terminals = platforms.filter((row) => row.product === "TUI");
  assert.deepEqual(targets.platforms, ["tui-macos", "tui-windows"]);
  assert.ok(targets.packages.includes("dnsh-linux-x64"));
  for (const host of terminals) {
    const arch = host.platform === "macos" ? "arm64" : "x64";
    const [pkg] = selectTargets("packages", "", host.platform, "tui", arch);
    assert(pkg && "runner" in pkg);
    assert.equal(host.runner, pkg.runner);
  }
});

test("manual menus and reusable calls resolve the same targets", () => {
  assert.equal(selectTargets("platforms", "", "all", "app").length, 5);
  assert.equal(selectTargets("platforms", "", "all", "tui").length, 3);
  assert.equal(selectTargets("packages", "", "all", "all").length, 18);
  assert.equal(selectTargets("packages", "", "windows", "tui").length, 2);
  assert.deepEqual(
    selectTargets("packages", "", "windows", "tui", "arm64").map((p) => p.id),
    ["dnsh-win32-arm64"],
  );
  assert.deepEqual(
    selectTargets("packages", "", "all", "mobile", "x64").map((p) => p.id),
    ["mobile-android"],
  );
  assert.throws(() => selectTargets("packages", "", "windows", "offline", "arm64"));
  assert.equal(selectTargets("packages", "", "macos", "offline").length, 2);
  assert.equal(selectTargets("packages", '["mobile-ios"]', "", "")[0].name, "Mobile (iOS)");
  assert.throws(() => selectTargets("platforms", "", "ios", "tui"));
  assert.throws(() => selectTargets("packages", '["mobile-ios","typo"]', "", ""));
});

test("shared Apple signing helpers check both Apple app packages", () => {
  const result = plan([".github/scripts/apple/identity.ts"]);
  assert.deepEqual(result.platforms.sort(), ["app-ios", "app-macos"]);
  assert.deepEqual(result.packages.sort(), ["mobile-ios", "standard-macos-arm64"]);
  assert.deepEqual(plan([".github/workflows/sign-macos.yml"]).packages, ["standard-macos-arm64"]);
  assert.deepEqual(plan([".github/workflows/release-testflight.yml"]).packages, ["mobile-ios"]);
});
