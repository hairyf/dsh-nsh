import { expect, open, test } from "nsh/test";

async function openHostPicker(embedded = false) {
  const app = await open("./ssh-workspace.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 860,
    reducedMotion: true,
    storage: {
      "sidebar.view.v1:test": JSON.stringify({ pinned: [], order: [], hideOtherWorkspaces: false }),
    },
  });
  await app.waitFor("id:workspace-open");
  if (embedded) {
    await app.press("id:workspace-open");
    await app.waitFor("id:wc-tab-remote");
    await app.press("id:wc-tab-remote");
    await app.waitFor("id:wc-remote-url-input");
    await app.press("id:wc-source");
    await app.press("id:wc-open-ssh");
  } else await app.keyboard.press("control+shift+o");
  await app.waitFor("id:ssh-connect");
  if (!embedded) {
    await app.rightClick("id:ssh-host-selector");
    await app.press("id:ssh-login-options");
  }
  return app;
}

async function openRepository(path = "/repo") {
  const app = await openHostPicker();
  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-host-manual");
  await app.clear("id:ssh-path");
  await app.type("id:ssh-path", path);
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened test " + path);
  await app.waitFor("id:ssh-signal-ssh-project");
  return app;
}

test("the remote workspace tab switches SSH and cloning in place and keeps the same host's folder", async () => {
  const app = await openHostPicker(true);
  expect(app.shows("id:workspace-creator-modal")).toBe(true);
  expect(app.shows("id:ssh-connect-dialog")).toBe(false);
  expect(app.enabled("id:ssh-connect")).toBe(false);
  await app.press("id:wc-source");
  await app.press("id:wc-open-clone");
  await app.waitFor("id:wc-remote-url-input");
  await app.press("id:wc-source");
  await app.press("id:wc-open-ssh");
  await app.waitUntil(() => app.enabled("id:ssh-browse"));
  await app.press("id:ssh-browse");
  await app.waitFor("id:ssh-folder-dialog >> text:project");
  await app.press("id:ssh-folder-dialog >> text:project");
  await app.waitFor("text:No subfolders");
  await app.press("id:ssh-folder-choose");
  await app.waitFor("id:ssh-host-selector");
  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-host-manual");
  await app.waitUntil(() => app.enabled("id:ssh-connect"));
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened test /home/dev/project");
  expect(app.shows("id:workspace-creator-modal")).toBe(false);
});

test("a duplicate SSH project is never opened, retrying after creation reuses only the new folder", async () => {
  const app = await openHostPicker(true);
  await app.type("id:ssh-project-name", "existing");
  await app.waitUntil(() => app.enabled("id:ssh-connect"));
  await app.press("id:ssh-connect");
  await app.waitFor("text:This project already exists. Choose another name or open the existing folder.");
  await app.clear("id:ssh-project-name");
  await app.type("id:ssh-project-name", "demo");
  await app.press("id:ssh-connect");
  await app.waitFor("text:/^[/]home[/]dev[/]DSH[/]Projects[/]demo$/");
  await app.waitFor("id:ssh-error-details");
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened test /home/dev/DSH/Projects/demo");
});

type App = Awaited<ReturnType<typeof openHostPicker>>;

async function disconnect(app: App, tmux = false) {
  await app.hover("id:sidebar-group-ssh-project");
  await app.press("id:workspace-actions-ssh-project");
  await app.waitFor("id:workspace-connection");
  await app.press("id:workspace-connection");
  await app.waitFor(
    tmux
      ? "text:Regular terminals will close. tmux sessions will keep running on the server."
      : "text:Remote terminals in this workspace will close.",
  );
  await app.press("label:Disconnect");
  await app.waitFor("id:ssh-resume");
}

async function launch(app: App, name: "Files" | "New Terminal" | "Review") {
  if (app.shows("id:chat-panel-key")) await app.press("id:chat-panel-key");
  await app.waitFor("id:workspace-new-tab");
  await app.press("id:workspace-new-tab");
  await app.waitFor("id:session-detail >> text:" + name);
  expect(app.shows("id:launcher-shells")).toBe(false);
  await app.press("id:session-detail >> text:" + name);
}

function checkRemote(app: App) {
  expect(app.texts().filter((text) => text.startsWith("Local call:"))).toEqual([]);
}

test("opening an SSH project keeps the normal conversation and does not open a second workbench", async () => {
  const app = await openRepository();
  for (const id of [
    "workspace-creator-modal",
    "ssh-launch",
    "ssh-project",
    "ssh-workbench",
    "ssh-terminal",
    "session-detail",
  ])
    expect(app.shows("id:" + id)).toBe(false);
  for (const id of [
    "app-chat-empty",
    "app-composer-input",
    "chat-model",
    "desktop-overview",
    "chat-panel-key",
  ])
    expect(app.shows("id:" + id)).toBe(true);
  await app.setViewport(760, 550);
  await app.press("id:desktop-overview");
  await app.waitFor("text:Files");
  await app.press("text:Files");
  await app.waitFor("id:detail-files");
  await app.waitFor("text:hello.py");
  checkRemote(app);
});

test("an SFTP timeout releases the old channel so the folder picker can retry", async () => {
  const app = await openHostPicker();
  await app.type("id:ssh-path", "/retry");
  await app.press("id:ssh-browse");
  await app.waitFor("id:ssh-folder-retry");
  expect(app.shows("id:ssh-folder-dialog")).toBe(false);
  expect(app.texts("id:ssh-folder-error")).toEqual(["SSH timed out. Check the network and retry."]);
  await app.press("id:ssh-folder-retry");
  await app.waitFor("text:No subfolders");
  await app.press("id:ssh-folder-choose");
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened test /retry");
});

test("the remote file menu preserves the selected path, requires overwrite confirmation and can cancel", async () => {
  const app = await openRepository();
  await launch(app, "Files");
  await app.waitFor("id:file-row-hello.py");
  await app.rightClick("id:file-row-hello.py");
  for (const id of ["create", "rename", "delete", "copy-path", "upload", "download"]) {
    expect(app.shows("id:ssh-file-" + id)).toBe(true);
  }
  await app.press("id:ssh-file-download");
  await app.waitFor("id:ssh-transfer-remote");
  expect(app.value("id:ssh-transfer-remote")).toBe("hello.py");
  await app.type("id:ssh-transfer-local", "C:/Downloads");
  await app.press("id:ssh-transfer-submit");
  await app.waitFor("text:Overwrite");
  await app.press("id:ssh-transfer-submit");
  await app.waitFor("text:50% · 5 / 10 B");
  await app.press("id:ssh-transfer-cancel");
  await app.waitFor("text:Transfer cancelled");
  await app.press("id:ssh-transfer-cancel");
  expect(app.shows("id:ssh-transfer")).toBe(false);
});

test("SSH keeps the target and actions visible and shows troubleshooting only when needed", async () => {
  const app = await openHostPicker();

  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-host-config:securebox");
  await app.press("text:Password");
  await app.waitFor("id:ssh-password");
  for (const [width, height] of [
    [1440, 860],
    [580, 510],
  ]) {
    await app.setViewport(width, height);
    const dialog = app.texts("id:workspace-creator-modal").join("");
    expect(dialog.includes("Choose an SSH host")).toBe(false);
    expect(dialog.includes("~/.ssh/config")).toBe(false);
    expect(dialog.includes("Used to browse")).toBe(false);
    expect(dialog.includes("fingerprint")).toBe(false);
    for (const selector of [
      "text:SSH key",
      "id:ssh-password",
      "text:Folder",
      "id:ssh-path",
      "id:ssh-browse",
      "id:ssh-connect",
    ]) {
      expect(app.shows(selector)).toBe(true);
    }
  }
  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-host-manual");
  await app.clear("id:ssh-path");
  await app.type("id:ssh-path", "/untrusted");
  await app.press("id:ssh-connect");
  await app.waitFor("id:ssh-error-details");
  expect(app.shows("text:Verify the host fingerprint in a terminal before connecting.")).toBe(true);
  expect(app.shows("text:Host key verification failed.")).toBe(false);
  await app.press("id:ssh-error-details");
  await app.waitFor("text:Host key verification failed.");
  await app.press("id:ssh-error-details");
  await app.waitUntil(() => !app.shows("text:Host key verification failed."));
});

test("SSH uses the main composer and sends a standard prompt to the remote workspace session", async () => {
  const app = await openRepository();
  await app.waitFor("id:app-composer-input");
  await app.type("id:app-composer-input", "Change @hel");
  await app.waitFor("text:helper.py");
  await app.press("text:helper.py");
  const task = "Change @src/helper.py to print 43 and run it";
  await app.type("id:app-composer-input", "to print 43 and run it");
  await app.press("id:app-composer-send");
  await app.waitFor("text:ssh-project received " + task);
  expect(app.shows("id:desktop-overview")).toBe(true);
  checkRemote(app);
});

test("sending reconnects a disconnected workspace before creating or resuming a chat", async () => {
  const app = await openRepository();
  const input = "id:app-composer-input";
  await disconnect(app);
  await app.type(input, "first prompt");
  await app.press("id:app-composer-send");
  await app.waitFor("text:ssh-project received first prompt");
  await disconnect(app);
  await app.press("id:fixture-defer-open");
  await app.type(input, "follow up");
  await app.submit(input);
  await app.waitFor("text:OpenPending");
  expect(app.enabled(input)).toBe(true);
  expect(app.value(input)).toBe("follow up");
  expect(app.enabled("id:app-composer-send")).toBe(false);
  await app.press("id:fixture-resolve-open");
  await app.waitFor("text:ssh-project received follow up");
  await app.waitUntil(() => app.enabled(input) && app.value(input) === "");
  checkRemote(app);
});

test("sending waits for the current SSH recovery before delivering the draft", async () => {
  const app = await openRepository("/recover");
  const input = "id:app-composer-input";
  await app.waitFor("text:OpenPending");
  await app.type(input, "after recovery");
  await app.press("id:app-composer-send");
  await app.waitUntil(() => !app.enabled("id:app-composer-send"));
  expect(app.enabled(input)).toBe(true);
  expect(app.shows("text:ssh-project received after recovery")).toBe(false);
  expect(app.value(input)).toBe("after recovery");
  await app.press("id:fixture-resolve-open");
  await app.waitFor("text:ssh-project received after recovery");
  await app.waitUntil(() => app.enabled(input) && app.value(input) === "");
  checkRemote(app);
});

test("a failed SSH recovery keeps a pending submission in the composer", async () => {
  const app = await openRepository("/recover");
  const input = "id:app-composer-input";
  await app.waitFor("text:OpenPending");
  await app.type(input, "keep my draft");
  await app.submit(input);
  await app.waitUntil(() => !app.enabled("id:app-composer-send"));
  expect(app.enabled(input)).toBe(true);
  await app.type(input, " edited");
  await app.press("id:fixture-reject-open");
  await app.waitFor("text:Closed:1");
  await app.waitUntil(() => app.enabled("id:app-composer-send"));
  expect(app.value(input)).toBe("keep my draft edited");
  expect(app.shows("text:ssh-project received keep my draft")).toBe(false);
  checkRemote(app);
});

test("reconnect failure preserves the draft and switching chats cancels the retry", async () => {
  const app = await openRepository();
  const input = "id:app-composer-input";
  await disconnect(app);
  await app.press("id:fixture-defer-open");
  await app.type(input, "remote draft");
  await app.press("id:app-composer-send");
  await app.waitFor("text:OpenPending");
  await app.press("id:fixture-reject-open");
  await app.waitUntil(() => app.enabled(input));
  expect(app.value(input)).toBe("remote draft");
  await app.press("label:Close");
  await app.press("id:fixture-defer-open");
  await app.press("id:app-composer-send");
  await app.waitFor("text:OpenPending");
  await app.press("id:fixture-open-local-b");
  await app.type(input, "other chat");
  await app.press("id:fixture-resolve-open");
  await app.waitFor("text:Closed:2");
  expect(app.value(input)).toBe("other chat");
  expect(app.shows("text:ssh-project received remote draft")).toBe(false);
});

test("the first send keeps the welcome composer in place through creation, sync and delivery", async () => {
  const app = await openRepository();
  const input = "id:app-composer-input";
  await app.press("id:fixture-defer-create");
  await app.type(input, "first message");
  const y = app.layout(input)!.y;
  const permission = app.texts("id:chat-permission");
  const model = app.texts("id:chat-model");
  await app.press("id:app-composer-send");
  for (const phase of ["create", "get", "prompt"]) {
    await app.waitFor("text:OpenPending");
    await app.wait(150);
    expect(app.shows("id:app-chat-empty")).toBe(true);
    expect(app.layout(input)!.y).toBe(y);
    expect(app.texts("id:chat-permission")).toEqual(permission);
    expect(app.texts("id:chat-model")).toEqual(model);
    expect(app.enabled(input)).toBe(true);
    expect(app.enabled("id:app-composer-send")).toBe(false);
    expect(app.value(input)).toBe("first message");
    if (phase !== "create") expect(app.shows("text:Session:remote-session")).toBe(true);
    await app.press("id:fixture-resolve-open");
  }
  await app.waitFor("text:ssh-project received first message");
  await app.waitFor("id:app-chat-empty", { state: "gone" });
  await app.waitFor("text:Sending…");
  await app.waitUntil(() => app.enabled(input));
  expect(app.layout(input)!.y).toBeGreaterThan(y);
  expect(app.value(input)).toBe("");
  await app.type(input, "follow up");
  await app.submit(input);
  await app.waitFor("text:ssh-project received follow up");
  expect(app.shows("id:app-chat-empty")).toBe(false);
});

test("a slow first snapshot allows switching and cannot send into the next chat", async () => {
  const app = await openRepository();
  await app.press("id:fixture-defer-session");
  await app.type("id:app-composer-input", "delayed prompt");
  await app.press("id:app-composer-send");
  await app.waitFor("text:OpenPending");
  expect(app.enabled("id:app-composer-input")).toBe(true);
  expect(app.enabled("id:app-composer-send")).toBe(false);
  expect(app.value("id:app-composer-input")).toBe("delayed prompt");
  await app.press("id:fixture-open-local-b");
  expect(app.enabled("id:app-composer-input")).toBe(true);
  await app.type("id:app-composer-input", "local draft");
  await app.press("id:fixture-resolve-open");
  await app.waitFor("text:OpenIdle");
  expect(app.texts("id:fixture-active-session")).toEqual(["Session:local-session-b"]);
  expect(app.value("id:app-composer-input")).toBe("local draft");
  expect(app.shows("text:ssh-project received delayed prompt")).toBe(false);
});

test("a rejected execution target preserves the unsent prompt", async () => {
  const app = await openRepository();
  const prompt = "simulate wrong target";
  await app.type("id:app-composer-input", prompt);
  await app.press("id:app-composer-send");
  await app.waitFor(
    "text:Session and workspace do not match. Start a new chat in the intended project.",
  );
  expect(app.value("id:app-composer-input")).toBe(prompt);
  expect(app.enabled("id:app-composer-input")).toBe(true);
  expect(app.shows("text:ssh-project received " + prompt)).toBe(false);
  checkRemote(app);
});

test("workspace commands use the remote directory and never overwrite instructions", async () => {
  const app = await openRepository();
  const command = async (name: string) => {
    await app.type("id:app-composer-input", name);
    await app.press("id:app-composer-send");
  };
  await command("/add-dir");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("/repo\n")));
  // Desktop notices occupy the corner above the send button until dismissed.
  await app.press("label:Close");
  await app.waitUntil(() => !app.texts().some((text) => text.startsWith("/repo\n")));
  await command("/init");
  await app.waitFor("text:Created AGENTS.md");
  await app.press("label:Close");
  await app.waitUntil(() => !app.shows("text:Created AGENTS.md"));
  await command("/init");
  await app.waitFor("text:AGENTS.md already exists");
  checkRemote(app);
});

test("a saved password host prompts on connect and reconnect and uses the main chat", async () => {
  const app = await openHostPicker();
  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-add");
  await app.waitFor("id:devices-ssh-name");
  await app.waitFor("id:ssh-password");
  await app.type("id:devices-ssh-name", "staging");
  await app.type("id:devices-ssh-address", "staging.example");
  await app.type("id:devices-ssh-user", "dev");
  await app.press("id:ssh-save-host");
  await app.waitFor("id:ssh-password");
  expect(app.value("id:ssh-password")).toBe("");
  await app.type("id:ssh-password", "fixture-login-1");
  await app.press("id:ssh-browse");
  await app.waitFor("id:ssh-folder-dialog >> text:project");
  await app.press("id:ssh-folder-dialog >> text:project");
  await app.waitFor("text:No subfolders");
  await app.press("id:ssh-folder-choose");
  await app.waitFor("id:ssh-connect");
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened staging /home/dev/project");
  await app.waitFor("id:app-composer-input");
  await app.type("id:app-composer-input", "Run tests on staging");
  await app.press("id:app-composer-send");
  await app.waitFor("text:ssh-project received Run tests on staging");
  await disconnect(app);
  await app.type("id:app-composer-input", "Check the results");
  await app.press("id:app-composer-send");
  await app.waitFor("id:ssh-password");
  await app.keyboard.press("escape");
  await app.waitFor("id:ssh-password", { state: "gone" });
  await app.waitUntil(() => app.enabled("id:app-composer-input"));
  expect(app.value("id:app-composer-input")).toBe("Check the results");
  await app.press("id:app-composer-send");
  await app.waitFor("id:ssh-password");
  expect(app.value("id:ssh-password")).toBe("");
  expect(app.value("id:ssh-path")).toBe("/home/dev/project");
  await app.type("id:ssh-password", "fixture-login-2");
  await app.press("id:ssh-connect");
  await app.waitFor("text:ssh-project received Check the results");
  checkRemote(app);
});

test("a new SSH connection opens the folder picker before creating the workspace", async () => {
  const app = await openHostPicker(true);
  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-add");
  await app.waitFor("id:devices-ssh-address");
  await app.type("id:devices-ssh-address", "dev@staging.example:2222");
  await app.press("id:ssh-toggle-password");
  await app.press("id:ssh-toggle-password");
  await app.type("id:ssh-password", "fixture-login-1");
  await app.press("id:ssh-test-connection");
  await app.waitFor("text:Connection successful");
  await app.press("id:ssh-save-connect");
  await app.waitFor("id:ssh-folder-dialog >> text:project");
  await app.press("id:ssh-folder-dialog >> text:project");
  await app.waitFor("text:No subfolders");
  await app.press("id:ssh-folder-choose");
  await app.waitUntil(() => app.enabled("id:ssh-connect"));
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened staging.example /home/dev/project");
});

test("a pasted SSH destination can open a project directly without persisting the password", async () => {
  const app = await openHostPicker();
  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-add");
  await app.waitFor("id:devices-ssh-address");
  await app.type("id:devices-ssh-address", "dev@staging.example:2222");
  await app.keyboard.press("tab");
  await app.waitUntil(() => app.value("id:devices-ssh-port") === "2222");
  expect(app.value("id:devices-ssh-address")).toBe("staging.example");
  expect(app.value("id:devices-ssh-port")).toBe("2222");
  expect(app.value("id:devices-ssh-user")).toBe("dev");
  expect(app.enabled("id:ssh-save-connect")).toBe(false);
  await app.type("id:ssh-password", "discard-on-target-change");
  await app.type("id:devices-ssh-user", "2");
  expect(app.value("id:ssh-password")).toBe("");
  await app.type("id:ssh-password", "fixture-login-1");
  await app.press("id:ssh-advanced");
  await app.clear("id:ssh-new-host-path");
  await app.type("id:ssh-new-host-path", "/repo");
  await app.press("id:ssh-save-connect");
  await app.waitFor("text:Opened staging.example /repo");
});

test("the folder picker creates nested folders, keeps mistakes editable and returns the selected path", async () => {
  const app = await openHostPicker();
  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-host-config:buildbox");
  await app.clear("id:ssh-path");
  await app.type("id:ssh-path", "~");
  await app.press("id:ssh-browse");
  await app.waitFor("id:ssh-folder-dialog >> text:project");
  expect(app.shows("id:ssh-folder-toggle-0")).toBe(false);
  expect(app.shows("id:ssh-folder-back")).toBe(false);
  expect(app.texts("id:ssh-folder-crumb-0")).toEqual(["Root"]);
  expect(
    Math.abs(app.layout("id:ssh-folder-home")!.y - app.layout("id:ssh-folder-cancel")!.y),
  ).toBeLessThan(5);
  expect(app.layout("id:ssh-folder-new")!.x).toBeLessThan(app.layout("id:ssh-folder-cancel")!.x);
  await app.press("id:ssh-folder-crumb-0");
  await app.waitFor("id:ssh-folder-entry-0 >> text:home");
  expect(app.layout("id:ssh-folder-back")!.x).toBeLessThan(app.layout("id:ssh-folder-cancel")!.x);
  await app.press("id:ssh-folder-back");
  await app.waitFor("id:ssh-folder-crumb-2 >> text:dev");
  await app.press("id:ssh-folder-crumb-0");
  await app.waitFor("id:ssh-folder-entry-0 >> text:home");
  await app.press("id:ssh-folder-home");
  await app.waitFor("id:ssh-folder-entry-0 >> text:project");
  await app.press("id:ssh-folder-new");
  await app.waitFor("id:ssh-folder-name");
  expect(app.enabled("id:ssh-folder-create")).toBe(false);
  await app.type("id:ssh-folder-name", "../escape");
  expect(app.enabled("id:ssh-folder-create")).toBe(false);
  await app.press("id:ssh-folder-cancel");
  await app.waitFor("id:ssh-folder-new");
  await app.press("id:ssh-folder-new");
  for (const name of ["project", "locked"]) {
    await app.clear("id:ssh-folder-name");
    await app.type("id:ssh-folder-name", name);
    await app.press("id:ssh-folder-create");
    await app.waitFor("id:ssh-folder-error");
    expect(app.value("id:ssh-folder-name")).toBe(name);
    expect(app.texts("id:ssh-folder-crumb-2")).toEqual(["dev"]);
  }
  await app.clear("id:ssh-folder-name");
  await app.type("id:ssh-folder-name", "new project");
  await app.keyboard.press("enter");
  await app.waitFor("id:ssh-folder-crumb-3 >> text:new project");
  await app.waitFor("text:No subfolders");
  await app.press("id:ssh-folder-crumb-2");
  await app.waitFor("text:new project");
  await app.press("text:new project");
  await app.waitFor("text:No subfolders");
  await app.press("id:ssh-folder-new");
  await app.type("id:ssh-folder-name", "src");
  await app.press("id:ssh-folder-create");
  await app.waitFor("id:ssh-folder-crumb-4 >> text:src");
  await app.press("id:ssh-folder-choose");
  await app.waitFor("id:ssh-connect");
  expect(app.value("id:ssh-path")).toBe("/home/dev/new project/src");
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened buildbox /home/dev/new project/src");
});

test("a synced workspace without a known endpoint keeps the folder and waits for an explicit host", async () => {
  const app = await open("./ssh-workspace.fixture.tsx", {
    platform: "windows",
    width: 1220,
    height: 720,
    reducedMotion: true,
  });
  const recent = "role:treeitem[Recent activity]";
  await app.waitFor(recent);
  expect(app.shows("id:sidebar-group-local")).toBe(false);
  expect(app.shows("id:sidebar-group-synced")).toBe(false);
  await app.hover(recent);
  await app.waitFor("id:recent-actions");
  await app.press("id:recent-actions");
  await app.waitFor("label:Hide other workspaces");
  await app.press("label:Hide other workspaces");
  await app.waitFor("id:sidebar-group-local");
  await app.waitFor("id:sidebar-group-synced");
  await app.hover("id:sidebar-group-synced");
  await app.press("id:workspace-actions-synced");
  await app.press("id:workspace-connection");
  await app.press("id:ssh-host-selector");
  await app.waitFor("id:ssh-host-config:buildbox");
  expect(app.enabled("id:ssh-connect")).toBe(false);
  expect(app.shows("id:ssh-host-manual")).toBe(true);
  await app.press("id:ssh-host-config:buildbox");
  await app.rightClick("id:ssh-host-selector");
  await app.press("id:ssh-login-options");
  await app.waitFor("id:ssh-path");
  expect(app.value("id:ssh-path")).toBe("/srv/project");
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened buildbox /srv/project");
});

test("local and remote projects share the sidebar and the connection indicator tracks the remote only", async () => {
  const app = await openRepository();
  await app.waitFor("id:sidebar-group-local");
  await app.waitFor("id:ssh-signal-ssh-project");
  expect(app.shows("id:ssh-signal-local")).toBe(false);
  const signal = () => app.accessibility("id:ssh-signal-ssh-project")?.label;
  await app.waitUntil(() => signal() === "Connected, latency 38 ms");
  expect(app.accessibility("id:sidebar-group-ssh-project")?.label).toBe("repo");
  const bars = [4, 7, 10, 13].map((height) => "id:ssh-signal-ssh-project >> id:ssh-bar-" + height);
  for (const [theme, green] of [
    ["light", "#008236ff"],
    ["dark", "#00c950ff"],
  ] as const) {
    await app.setColorScheme(theme);
    for (const bar of bars) expect(app.viewStyle(bar)?.backgroundColor?.toLowerCase()).toBe(green);
  }
  expect(app.shows("id:ssh-terminal")).toBe(false);
  await app.hover("id:sidebar-group-local");
  await app.press("id:workspace-new-chat-local");
  await app.waitUntil(() => !app.shows("id:desktop-overview"));
  await app.hover("id:sidebar-group-ssh-project");
  await app.press("id:workspace-new-chat-ssh-project");
  await app.waitFor("id:desktop-overview");
  await disconnect(app);
  expect(app.accessibility("id:ssh-signal-ssh-project")?.label).toBe("Disconnected");
  for (const bar of bars) expect(!!app.viewStyle(bar)?.backgroundColor).toBe(false);
  await app.press("id:ssh-resume");
  await app.waitUntil(() => signal() === "Connected, latency 185 ms");
  for (const bar of bars.slice(0, 2))
    expect(app.viewStyle(bar)?.backgroundColor?.toLowerCase()).toBe("#00c950ff");
  for (const bar of bars.slice(2)) expect(!!app.viewStyle(bar)?.backgroundColor).toBe(false);
  checkRemote(app);
});

test("the standard Files and Review tabs use the same remote repository", async () => {
  const app = await openRepository();
  await launch(app, "Files");
  await app.waitFor("id:ssh-find-files");
  await app.type("id:ssh-find-files", "hel");
  await app.waitFor("text:helper.py");
  await app.press("text:helper.py");
  await app.waitFor("id:ssh-editor");
  await app.press("id:ssh-search");
  await app.waitFor("id:ssh-search-input");
  await app.type("id:ssh-search-input", "print");
  await app.press("id:ssh-search-go");
  await app.waitFor("text:1 match");
  await app.press("text:print(42)");
  await app.waitFor("id:ssh-editor");
  await app.type("id:ssh-editor", "save-on-close");
  await app.press("id:ssh-file-actions");
  await app.press("id:ssh-close-tab-hello.py");
  await app.waitFor("id:ssh-save-close");
  await app.press("id:ssh-save-close");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("Remote file: ") && text.includes("save-on-close")),
  );
  await launch(app, "Review");
  await app.waitFor("id:review-file-hello.py");
  expect(app.shows("id:review-commit")).toBe(false);
  await app.press("id:detail-tab-files");
  await app.waitFor("id:detail-files");
  checkRemote(app);
});

test("changing host or authentication clears the password, including for SSH config aliases", async () => {
  const app = await openHostPicker();

  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-host-config:securebox");
  await app.press("text:Password");
  await app.waitFor("id:ssh-password");
  await app.type("id:ssh-password", "discard-on-switch");
  await app.press("text:SSH key");
  await app.waitUntil(() => !app.shows("id:ssh-password"));
  await app.press("text:Password");
  await app.waitFor("id:ssh-password");
  expect(app.value("id:ssh-password")).toBe("");
  await app.type("id:ssh-password", "discard-on-host-change");
  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-host-manual");
  await app.waitUntil(() => !app.shows("id:ssh-password"));
  await app.press("id:ssh-host-selector");
  await app.press("id:ssh-host-config:securebox");
  await app.press("text:Password");
  await app.waitFor("id:ssh-password");
  expect(app.value("id:ssh-password")).toBe("");
  await app.type("id:ssh-password", "fixture-login-1");
  await app.clear("id:ssh-path");
  await app.type("id:ssh-path", "/repo");
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened securebox /repo");
});

const reattach = "id:ssh-tmux-resume-019440e88a007ce5a7016376971279de";
async function openTerminalMenu(app: App) {
  if (app.shows("id:chat-panel-key")) await app.press("id:chat-panel-key");
  await app.waitFor("id:workspace-new-tab");
  await app.press("id:workspace-new-tab");
  await app.waitFor("id:ssh-terminal-menu");
  await app.press("id:ssh-terminal-menu");
}

test("tmux persists across SSH connections and requires a deliberate reattach", async () => {
  const app = await openRepository();
  await openTerminalMenu(app);
  await app.waitFor("id:ssh-tmux-new");
  expect(app.shows(reattach)).toBe(false);
  await app.press("id:ssh-tmux-new");
  await app.waitFor("text:Created tmux 1");
  await app.hover("id:detail-tab-terminal-ssh-1");
  await app.waitFor("id:detail-close-terminal-ssh-1");
  expect(app.accessibility("id:detail-close-terminal-ssh-1")?.label).toBe(
    "Detach and keep the tmux session",
  );
  await app.press("id:detail-close-terminal-ssh-1");
  await app.waitUntil(() => !app.shows("id:ssh-terminal"));
  await openTerminalMenu(app);
  await app.waitFor(reattach);
  await app.press(reattach);
  await app.waitFor("text:Attached tmux 2");
  await disconnect(app, true);
  await app.press("id:ssh-resume");
  await app.waitFor("text:Opened test /repo");
  await app.setColorScheme("dark");
  await app.setViewport(760, 550);
  await openTerminalMenu(app);
  await app.waitFor(reattach);
  expect(app.shows("text:Attached tmux 3")).toBe(false);
  await app.press(reattach);
  await app.waitFor("text:Attached tmux 3");
  await app.waitFor("id:ssh-terminal");
  checkRemote(app);
});

test("tmux reattach from a fresh client never creates a replacement for a lost session", async () => {
  const app = await openRepository("/old-session");
  await openTerminalMenu(app);
  await app.waitFor(reattach);
  await app.press(reattach);
  await app.waitFor("text:Attached tmux 1");
  await app.waitFor("text:tmux disconnected or the session ended.");
  await app.press("id:ssh-terminal-start");
  await app.waitFor("text:Attached tmux 2");
  checkRemote(app);
});

test("missing tmux leaves the regular SSH terminal available", async () => {
  const app = await openRepository("/no-tmux");
  await openTerminalMenu(app);
  await app.waitFor("text:tmux is unavailable on this server.");
  expect(app.shows("id:ssh-tmux-new")).toBe(false);
  await app.press("id:ssh-tmux-plain");
  await app.waitFor("text:PTY ready");
  checkRemote(app);
});

test("the workspace preserves unsaved edits and the remote terminal across tab switches", async () => {
  const app = await openRepository();
  await launch(app, "Files");
  await app.waitFor("text:hello.py");
  await app.press("text:hello.py");
  await app.waitFor("id:ssh-editor");
  await app.type("id:ssh-editor", "changed");
  await app.waitUntil(() => app.enabled("id:ssh-save"));
  await app.press("id:panel-collapse");
  await app.waitFor("id:chat-panel-key");
  await launch(app, "New Terminal");
  await app.waitFor("id:ssh-terminal");
  await app.waitFor("text:PTY ready");
  await app.press("id:ssh-terminal");
  for (const key of ["p", "w", "d", "enter"]) await app.keyboard.press(key);
  await app.waitFor("text:PTY received pwd");
  await app.press("label:Maximize pane");
  await app.waitFor("label:Restore pane");
  await app.press("label:Restore pane");
  await app.waitFor("id:app-composer-input");
  await app.press("id:detail-tab-files");
  await app.waitFor("id:ssh-save");
  await app.press("id:ssh-save");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("Remote file: ") && text.includes("changed")),
  );
  await disconnect(app);
  checkRemote(app);
});

test("an SSH config alias browses folders before connecting and recovers drafts on reconnect", async () => {
  const app = await openHostPicker();
  await app.press("id:ssh-host-selector");
  await app.waitFor("id:ssh-host-config:buildbox");
  await app.press("id:ssh-host-config:buildbox");
  await app.clear("id:ssh-path");
  await app.type("id:ssh-path", "~");
  await app.press("id:ssh-browse");
  await app.waitFor("id:ssh-folder-dialog >> text:project");
  await app.press("id:ssh-folder-dialog >> text:project");
  await app.waitFor("text:No subfolders");
  await app.press("id:ssh-folder-choose");
  await app.waitFor("id:ssh-connect");
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened buildbox /home/dev/project");
  await launch(app, "Files");
  await app.waitFor("text:hello.py");
  await app.press("text:hello.py");
  await app.waitFor("id:ssh-editor");
  await app.type("id:ssh-editor", "draft");
  await app.waitUntil(() => app.enabled("id:ssh-save"));
  await disconnect(app);
  await app.waitFor("id:workspace-open");
  await app.keyboard.press("control+shift+o");
  await app.rightClick("id:ssh-host-selector");
  await app.press("id:ssh-login-options");
  await app.press("id:ssh-host-selector");
  await app.waitFor("id:ssh-host-config:buildbox");
  await app.press("id:ssh-host-config:buildbox");
  await app.waitUntil(() => app.value("id:ssh-path") === "/home/dev/project");
  await app.clear("id:ssh-path");
  await app.waitFor("id:ssh-last-folder");
  await app.press("id:ssh-last-folder");
  await app.press("id:ssh-connect");
  await app.waitFor("text:Opened buildbox /home/dev/project");
  if (!app.shows("id:detail-files")) await launch(app, "Files");
  await app.waitFor("id:ssh-save");
  await app.waitUntil(() => app.enabled("id:ssh-save"));
  await app.press("id:ssh-save");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("Remote file: ") && text.includes("draft")),
  );
  checkRemote(app);
});

test("disabling Execution Host hides the SSH entry and shortcut and closes open connections", async () => {
  const disabled = await open("./ssh-workspace.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 860,
    reducedMotion: true,
    storage: {
      "fixture.execHostDisabled": "1",
      "sidebar.view.v1:test": JSON.stringify({ pinned: [], order: [], hideOtherWorkspaces: false }),
    },
  });
  await disabled.waitFor("id:workspace-open");
  await disabled.press("id:workspace-open");
  await disabled.waitFor("id:workspace-creator-modal");
  expect(disabled.shows("id:wc-open-ssh")).toBe(false);
  await disabled.keyboard.press("escape");
  await disabled.waitUntil(() => !disabled.shows("id:workspace-creator-modal"));
  await disabled.keyboard.press("control+shift+o");
  expect(disabled.shows("id:ssh-connect")).toBe(false);

  const app = await openRepository();
  expect(app.texts("id:fixture-closed-count")).toEqual(["Closed:0"]);
  await app.press("id:fixture-toggle-exec-host");
  await app.waitUntil(() => app.texts("id:fixture-closed-count")[0] === "Closed:1");
  await app.keyboard.press("control+shift+o");
  expect(app.shows("id:ssh-connect")).toBe(false);
  await app.press("id:workspace-open");
  await app.waitFor("id:workspace-creator-modal");
  expect(app.shows("id:wc-open-ssh")).toBe(false);
});

test("a delayed reconnect result never steals the active session or opens a dialog", async () => {
  const app = await openRepository();
  await disconnect(app);
  await app.press("id:fixture-defer-open");
  await app.press("id:ssh-resume");
  await app.waitUntil(() => app.texts("id:fixture-pending-open")[0] === "OpenPending");
  await app.press("id:fixture-open-local-b");
  await app.waitUntil(
    () => app.texts("id:fixture-active-session")[0] === "Session:local-session-b",
  );
  await app.press("id:fixture-resolve-open");
  await app.waitUntil(() => app.texts("id:fixture-pending-open")[0] === "OpenIdle");
  await app.waitUntil(() => app.texts("id:fixture-closed-count")[0] === "Closed:2");
  expect(app.texts("id:fixture-active-session")).toEqual(["Session:local-session-b"]);
  expect(app.shows("id:ssh-connect")).toBe(false);
  expect(app.shows("id:notice-toast")).toBe(false);

  // Repeat for a delayed failure after switching away: no error dialog or notice.
  await app.hover("id:sidebar-group-ssh-project");
  await app.press("id:workspace-new-chat-ssh-project");
  await app.waitFor("id:ssh-resume");
  await app.press("id:fixture-defer-open");
  await app.press("id:ssh-resume");
  await app.waitUntil(() => app.texts("id:fixture-pending-open")[0] === "OpenPending");
  await app.press("id:fixture-open-local-b");
  await app.waitUntil(
    () => app.texts("id:fixture-active-session")[0] === "Session:local-session-b",
  );
  await app.press("id:fixture-reject-open");
  await app.waitUntil(() => app.texts("id:fixture-pending-open")[0] === "OpenIdle");
  expect(app.texts("id:fixture-active-session")).toEqual(["Session:local-session-b"]);
  expect(app.shows("id:ssh-connect")).toBe(false);
  expect(app.shows("id:notice-toast")).toBe(false);
});
