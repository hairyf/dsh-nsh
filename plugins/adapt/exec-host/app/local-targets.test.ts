import { expect, open, test } from "nsh/test";

const desktop = { platform: "windows", width: 1100, height: 920, reducedMotion: true } as const;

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
