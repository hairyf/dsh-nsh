import { expect, open, test } from "nsh/test";

const desktop = { platform: "windows", width: 1100, height: 920, reducedMotion: true } as const;

test("a missing Docker pipe takes priority over the generic elevation message", async () => {
  const app = await open("./ssh-workspace.fixture.tsx", {
    ...desktop,
    storage: { "fixture.failDocker": "1" },
  });
  await app.waitFor("id:workspace-open");
  await app.press("id:workspace-open");
  await app.setViewport(480, 820);
  await app.press("id:wc-source");
  await app.press("id:wc-open-docker");
  await app.waitFor("id:workspace-target-error");
  expect(app.texts("id:workspace-target-error")[0]).toContain("Cannot reach Docker Engine");
  expect(app.layout("id:workspace-target-error")!.height).toBeLessThan(24);
  await app.hover("id:workspace-target-error");
  await app.waitFor("text:/open .*docker_engine/");
  await app.press("id:workspace-discover");
  await app.waitUntil(() => app.enabled("id:workspace-target"));
  expect(app.shows("id:workspace-target-error")).toBe(false);
});

test("missing WSL disk stays in the form with full diagnostics and a retry on narrow screens", async () => {
  const app = await open("./ssh-workspace.fixture.tsx", {
    ...desktop,
    colorScheme: "dark",
    storage: { "fixture.failWsl": "1" },
  });
  await app.waitFor("id:workspace-open");
  await app.press("id:workspace-open");
  await app.setViewport(390, 820);
  await app.press("id:wc-source");
  await app.press("id:wc-open-wsl");
  await app.waitUntil(() => app.enabled("id:workspace-target"));
  await app.press("id:workspace-target");
  await app.press("text:Ubuntu");
  await app.press("id:ssh-browse");
  await app.waitFor("id:ssh-folder-error");
  expect(app.shows("id:ssh-folder-dialog")).toBe(false);
  expect(app.texts("id:ssh-folder-error")[0]).toContain("WSL distribution disk not found");
  expect(app.layout("id:ssh-folder-error")!.height).toBeLessThan(24);
  await app.hover("id:ssh-folder-error");
  await app.waitFor("text:/MountVhd.*ERROR_FILE_NOT_FOUND/");
  await app.press("id:ssh-folder-retry");
  await app.waitFor("id:ssh-folder-dialog >> text:project");
  const home = app.layout("id:ssh-folder-home")!;
  const cancel = app.layout("id:ssh-folder-cancel")!;
  expect(home.y + home.height <= cancel.y).toBe(true);
});

test("changing tabs while the initial folder is loading discards a late SSH connection", async () => {
  const app = await open("./ssh-workspace.fixture.tsx", desktop);
  await app.waitFor("id:workspace-open");
  await app.press("id:fixture-defer-open");
  await app.press("id:workspace-open");
  await app.press("id:wc-tab-remote");
  await app.press("id:wc-source");
  await app.press("id:wc-open-ssh");
  await app.waitUntil(() => app.enabled("id:ssh-browse"));
  await app.press("id:ssh-browse");
  await app.waitFor("id:ssh-browse >> text:Connecting…");
  expect(app.enabled("id:ssh-browse")).toBe(false);
  expect(app.shows("id:ssh-folder-dialog")).toBe(false);
  await app.press("id:wc-tab-local");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:workspace-creator-modal"));
  await app.press("id:fixture-resolve-open");
  await app.waitUntil(() => app.texts("id:fixture-pending-open")[0] === "OpenIdle");
  expect(app.shows("id:ssh-folder-dialog")).toBe(false);
  await app.keyboard.press("control+shift+o");
  await app.waitUntil(() => app.enabled("id:ssh-browse"));
  await app.press("id:ssh-browse");
  await app.waitFor("id:ssh-folder-dialog >> text:project");
});

for (const [provider, name] of [["docker", "worker"], ["wsl", "Ubuntu"]] as const) {
  test(provider + " chooses and opens a target folder, invalidating selection on refresh", async () => {
    const app = await open("./ssh-workspace.fixture.tsx", { ...desktop, colorScheme: provider === "docker" ? "dark" : "light" });
    await app.waitFor("id:workspace-open");
    await app.press("id:workspace-open");
    await app.press("id:wc-source");
    await app.press("id:wc-open-" + provider);
    await app.waitUntil(() => app.enabled("id:workspace-target"));
    expect(app.enabled("id:ssh-browse")).toBe(false);
    await app.press("id:workspace-target");
    if (provider === "docker") await app.waitFor("text:paused · Not running");
    await app.press("text:" + name);
    await app.waitUntil(() => app.enabled("id:ssh-browse"));
    await app.press("id:workspace-discover");
    await app.waitUntil(() => !app.enabled("id:ssh-browse") && app.enabled("id:workspace-target"));
    await app.press("id:workspace-target");
    await app.press("text:" + name);
    await app.press("id:ssh-browse");
    await app.waitFor("id:ssh-folder-dialog >> text:project");
    await app.press("id:ssh-folder-dialog >> text:project");
    await app.waitFor("text:No subfolders");
    await app.press("id:ssh-folder-choose");
    await app.waitUntil(() => app.enabled("id:ssh-connect"));
    await app.press("id:ssh-connect");
    await app.waitFor("text:Opened " + name + " /home/dev/project");
    expect(app.shows("id:workspace-creator-modal")).toBe(false);
    const prompt = "Check " + name;
    await app.type("id:app-composer-input", prompt);
    await app.press("id:app-composer-send");
    await app.waitFor("text:ssh-project received " + prompt);
    expect(app.value("id:app-composer-input")).toBe("");
  });
}

test("SSH development services drop stale ports after errors and retry", async () => {
  const app = await open("./ssh-workspace.fixture.tsx", desktop);
  await app.waitFor("id:workspace-open");
  await app.keyboard.press("control+shift+o");
  await app.waitFor("id:ssh-host-selector");
  await app.rightClick("id:ssh-host-selector");
  await app.waitFor("id:ssh-login-options");
  await app.press("id:ssh-login-options");
  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-host-manual");
  await app.waitFor("id:ssh-path");
  await app.clear("id:ssh-path");
  await app.type("id:ssh-path", "/repo");
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened test /repo");
  await app.press("id:desktop-overview");
  await app.waitFor("id:ssh-port-3000");
  await app.press("id:ssh-services-refresh");
  await app.waitFor("text:Cannot read listening ports. Retry.");
  expect(app.shows("id:ssh-port-3000")).toBe(false);
  await app.press("id:ssh-services-refresh");
  await app.waitFor("id:ssh-port-5173");
  await app.press("id:fixture-toggle-exec-host");
  await app.waitUntil(() => !app.shows("id:ssh-services"));
});
