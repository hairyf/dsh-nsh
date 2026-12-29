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
    plan([notes, "docs/tui-parity.md", "plugins/adapt/bot/tests/unit/read.test.ts"]),
    empty,
  );
  assert.deepEqual(plan([notes, app]), { ...empty, app: true });
  assert.deepEqual(plan([notes, tui]), { ...empty, tui: true });
  assert.deepEqual(plan([app, tui]), { ...empty, app: true, tui: true });
  assert.deepEqual(plan([notes, "plugins/adapt/bot/app/detail-avatar.tsx"]), {
    ...empty,
    app: true,
    tui: true,
    platforms: ["app-android", "app-ios"],
  });
});

test("cross-host moves and shared inputs select both suites", () => {
  for (const path of [
    "client/shared/sessions.ts",
    "plugins/adapt/search/actions.tsx",
    "client/inject/actions.ts",
    "plugins/registry/app.ts",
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
  assert.deepEqual(plan(["client/app/tests/device-restore.test.ts"]).platforms, [
    "app-android",
    "app-ios",
  ]);
});

test("unknown inputs, native code and absent ranges cover all platforms", () => {
  assert.equal(platforms.length, 8);
  for (const path of [
    "server/src/runtime.rs",
    "plugins/registry/runtime.rs",
    "plugins/adapt/rewind/server/rewind.mjs",
    "runtime/agent-host/index.js",
    "plugins/internal/browser-agent/index.mjs",
    "nsh.lock",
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

test("package selection preserves all affected architectures and products", () => {
  assert.equal(packages.length, 18);
  assert.deepEqual(plan([".github/scripts/package-android/package.ts"]).packages, [
    "mobile-android",
  ]);
  assert.deepEqual(plan([".github/actions/package-windows/action.yml"]).packages, [
    "standard-windows-x64",
    "standard-windows-arm64",
    "offline-windows-x64",
  ]);
  assert.deepEqual(plan([".github/scripts/package-windows/runtime.ts"]), {
    app: true,
    tui: true,
    rust: false,
    platforms: ["app-windows", "tui-windows"],
    packages: [
      "standard-windows-x64",
      "standard-windows-arm64",
      "offline-windows-x64",
      "dnsh-win32-x64",
      "dnsh-win32-arm64",
    ],
  });
  const offline = plan([".github/scripts/offline/prepare.ts"]).packages;
  assert.equal(offline.length, 4);
  for (const pin of ["server/dsh.lock", "server/dsh-version.txt"]) {
    assert.deepEqual(plan([pin]), { ...plan(), packages: offline });
  }
  assert.equal(plan(["packages/tui/bin/index.js"]).packages.length, 6);
  const mixed = plan([
    "nsh.lock",
    ".github/scripts/package-ios/package.ts",
    "packages/tui/package.json",
  ]);
  assert.equal(mixed.packages.length, 7);
  assert.equal(mixed.platforms.length, 8);
  assert.equal(plan([".github/workflows/packages.yml"]).packages.length, 18);
});

test("manual menus and reusable calls resolve the same targets", () => {
  assert.equal(selectTargets("platforms", "", "all", "app").length, 5);
  assert.equal(selectTargets("platforms", "", "all", "tui").length, 3);
  assert.equal(selectTargets("packages", "", "all", "all").length, 18);
  assert.equal(selectTargets("packages", "", "windows", "tui").length, 2);
  assert.equal(selectTargets("packages", "", "macos", "offline").length, 2);
  assert.equal(selectTargets("packages", '["mobile-ios"]', "", "")[0].name, "Mobile (iOS)");
  assert.throws(() => selectTargets("platforms", "", "ios", "tui"));
  assert.throws(() => selectTargets("packages", '["mobile-ios","typo"]', "", ""));
});
