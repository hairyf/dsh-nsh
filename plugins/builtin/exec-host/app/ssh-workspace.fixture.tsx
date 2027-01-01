import { mount, signal, Storage, Text, View } from "nsh";
import { Button } from "nsh/base";
import { createDshStore } from "../../../../client/shared/app-store";
import type {
  BootstrapSnapshot,
  TranscriptState,
  WorkspaceRecord,
} from "../../../../client/shared/domain-types";
import { Shell } from "../../../../client/app/shell/shell";

// Keep the local project first so an accidental fallback to the default workspace fails.
// Only the native dispatch boundary is simulated. No DSH profile or SSH config is read.
function bootstrap(): BootstrapSnapshot {
  return {
    version: "fixture",
    skipLaunchpad: true,
    runtime: {
      profile: "test",
      phase: "ready",
      serverUrl: "",
      serverPort: 0,
      dshUrl: null,
      dshBin: null,
      dshVersion: null,
      dshPid: 1,
      safeMode: false,
      connected: true,
      lastError: null,
      startupLog: [],
    },
    settings: {
      lang: "en",
      colorScheme: "system",
      profile: "test",
      serverPort: 0,
      defaultModel: "",
      defaultEffort: "",
      defaultPreset: "standard",
      defaultPermission: "workspace-write",
      launchpad: false,
      onboardingDone: true,
      minimal: false,
      diffLayout: "auto",
      scrollGutter: "auto",
      smoothStreaming: false,
      thinkingFold: true,
      transcriptView: "standard",
      collapseTiming: "completion",
      foldedReplies: "final",
      cotTranslation: false,
      turnUsageRow: false,
      foldTerminalCommand: true,
      jobGroupFold: true,
      mermaidDiagrams: false,
      mathRendering: "auto",
      visualReplies: false,
      hardwareEnterSends: true,
      chatTextSize: "medium",
      recapOnOpen: false,
      vimMode: false,
      notificationsEnabled: false,
      safeMode: false,
      autoStartDsh: false,
      voiceProvider: "",
      ttsEnabled: false,
      mediaDailyBudgetUsd: 0,
      personalInstructions: "",
      shortcuts: {},
      sidePanel: { splitEnabled: true, open: false, ratio: 0.45, activePanel: "" },
      statusBar: {
        compact: false,
        model: false,
        thinking: false,
        tps: false,
        mode: false,
        contextUsage: false,
        cache: false,
        cacheScope: "",
        tokens: false,
        cost: false,
        goal: false,
        jobs: false,
        gitBranch: false,
        cwd: true,
        sessionTitle: false,
        sessionId: false,
        contextBar: false,
        activity: false,
        trajectory: false,
        shortcutHint: false,
      },
    },
    workspaces: [
      {
        id: "local",
        name: "Local project",
        path: "C:/test/local",
        execHostId: null,
        gitBranch: null,
        order: 0,
      },
      // Synced from another client. A matching display name alone must not select the local "test" host.
      {
        id: "synced",
        name: "SSH · test · /srv/project",
        path: "C:/test/dsh-nsh/ssh-projects/" + "b".repeat(64),
        execHostId: null,
        gitBranch: null,
        order: 1,
      },
    ],
    remoteHosts: [
      {
        id: "manual",
        name: "test",
        kind: "ssh",
        address: "test.example",
        port: 22,
        username: "dev",
        fingerprint: null,
        relayUrl: null,
        hasDsh: false,
        connected: false,
        latencyMs: null,
      },
    ],
    git: {
      isRepo: false,
      branch: "",
      headShort: "",
      dirtyCount: 0,
      worktrees: [],
      changedFiles: [],
      pullRequest: null,
    },
    sessions: [],
    folders: [],
    models: [],
    channels: [],
    pairedComputers: [],
    terminals: [],
    shells: [],
    skills: [],
    presets: [],
    permissions: [],
  };
}

mount(() => {
  const snapshot = bootstrap();
  const environment = (kind: string, name: string, running: boolean) => ({
    running, detail: "",
    host: { kind, id: kind + ":" + name, name, address: name, port: 0, username: "",
      connected: false, hasDsh: false, relayUrl: null, fingerprint: null, latencyMs: null },
  });
  const environments = [environment("docker", "paused", false), environment("docker", "worker", true), environment("wsl", "Ubuntu", true)];
  let listeners = 0;
  const opened = signal("");
  const saved = signal("");
  const terminal = signal("");
  const prompted = signal("");
  const localLeak = signal("");
  const closedCount = signal(0);
  const execHostEnabled = signal(true);
  const deferOpen = signal(false);
  let delayedSession: string[] = [];
  let failDiscovery = false;
  void Storage.getItem("fixture.failDocker").then((v) => {
    failDiscovery = v === "1";
  });
  let missingDisk = false;
  void Storage.getItem("fixture.failWsl").then((v) => {
    missingDisk = v === "1";
  });
  const pendingOpen = signal<{ resolve: () => void; reject: (msg: string) => void } | null>(null);
  let workspace: WorkspaceRecord | undefined;
  let transcript: TranscriptState;
  let browsing = false;
  let timeoutFolder = true;
  let transferState = "";
  let failFirstProjectOpen = true;
  const projects = new Set(["DSH", "DSH/Projects", "DSH/Projects/existing"]);
  const directories = new Set(["home", "home/dev", "home/dev/project"]);
  let active = "";
  let interruptStatus = false;
  let sequence = 0;
  let input = "";
  // The simulated tmux server survives a client disconnect. Its session name
  // is unrelated to the ephemeral PTY id on each new connection.
  let tmux = "";
  let missingTmux = false;
  let tmuxOpens = 0;
  let instructions = "";
  const execHostInventory = (enabled: boolean) => ({
    bundles: [
      {
        name: "@deepseek-ai/dsh-client-ui-exec-host",
        enabled,
        installed: true,
        official: true,
        removable: false,
        availability: "ready" as const,
        rows: [
          {
            rowId: "exec-host",
            entryId: "entry-exec-host",
            moduleName: "@deepseek-ai/dsh-client-ui-exec-host",
            enabled,
          },
        ],
      },
    ],
    plugins: [
      {
        entryId: "entry-exec-host",
        moduleName: "@deepseek-ai/dsh-client-ui-exec-host",
        enabled,
        fiberPhase: enabled ? "active" : "inactive",
      },
    ],
  });
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const dispatchSync = (action: string, args: string): string => {
    const p = JSON.parse(args);
    if (action === "plugins/bundles") return ok(execHostInventory(execHostEnabled()).bundles);
    if (action === "plugins/list") return ok(execHostInventory(execHostEnabled()).plugins);
    if (
      workspace &&
      (p.cwd === workspace.path || active) &&
      /^(terminal|files|git|agents)\//.test(action)
    ) {
      localLeak.set("Local call: " + action);
      throw Error("unexpected local operation: " + action);
    }
    if (action !== "sshWorkspace/open" && ("password" in p || args.includes("fixture-login-")))
      throw Error("unexpected credential outside the SSH open request");
    switch (action) {
      case "bootstrap":
        return ok(snapshot);
      case "remote/save": {
        const host = { ...p, id: "saved", connected: false, latencyMs: null, relayUrl: null };
        snapshot.remoteHosts.push(host);
        return ok(host);
      }
      case "workspaces/list":
        return ok(snapshot.workspaces);
      case "sessions/list":
        return ok(snapshot.sessions);
      case "sessions/create": {
        if (!workspace || p.workspaceId !== workspace.id || !active)
          throw Error("wrong session workspace");
        const session = {
          id: "remote-session",
          title: p.title,
          workspaceId: p.workspaceId,
          cwd: workspace.path,
          backend: "dsh",
          permission: delayedSession.length ? "read-only" : p.permission,
          preset: "standard",
          state: "idle" as const,
          model: delayedSession.length ? "temporary/raw-model" : null,
          effort: null,
          folderId: null,
          parentSessionId: null,
          unread: false,
          pinned: false,
          archived: false,
          messageCount: 0,
          updatedAt: 1,
          createdAt: 1,
          preview: "",
          heldByPid: null,
        };
        snapshot.sessions = [session];
        transcript = {
          ...transcript,
          sessionId: session.id,
          cwd: session.cwd,
          title: session.title,
          model: session.model ?? transcript.model,
          permission: session.permission,
        };
        return ok(session);
      }
      case "sessions/requestId":
        return ok("request-1");
      case "sessions/get": {
        if (p.sessionId === "local-session-b") {
          return ok({
            ...transcript,
            sessionId: "local-session-b",
            cwd: "C:/test/local",
            title: "Local Session B",
          });
        }
        return ok(transcript);
      }
      case "sessions/prompt": {
        const session = snapshot.sessions.find((s) => s.id === p.sessionId);
        if (!session || p.requestId !== "request-1" || !p.mode)
          throw Error("wrong prompt target or envelope");
        if (!active) throw Error("ssh/disconnected");
        if (p.text === "simulate wrong target")
          return JSON.stringify({ ok: false, error: "ssh/agent-target-mismatch" });
        if (p.text === "first message") {
          transcript = {
            ...transcript,
            model: "",
            permission: "workspace-write",
            queue: [
              {
                id: p.requestId,
                requestId: p.requestId,
                inboxId: null,
                slot: null,
                failed: false,
                failureSeq: null,
                attachments: [],
                sourceKind: "user",
                text: p.text,
                mode: p.mode,
                createdAt: Date.now(),
              },
            ],
          };
        }
        prompted.set(session.workspaceId + " received " + p.text);
        return ok(transcript);
      }
      case "sshWorkspace/localTargets":
        if (p.kind === "docker" && failDiscovery) {
          failDiscovery = false;
          throw Error(
            "the docker client must be run with elevated privileges to connect:\nopen //./pipe/docker_engine: The system cannot find the file specified.",
          );
        }
        return ok(environments.filter(row => row.host.kind === p.kind));
      case "sshWorkspace/aliases":
        return ok([
          { alias: "buildbox", hostname: "build.example", username: "builder", port: 2202 },
          { alias: "securebox", hostname: "secure.example", username: "builder", port: 2202 },
        ]);
      case "sshWorkspace/cancelOpen":
        return ok({});
      case "sshWorkspace/open": {
        if (p.hostId === "wsl:Ubuntu" && missingDisk) {
          missingDisk = false;
          throw Error(
            "Ubuntu: 无法将磁盘 ext4.vhdx 附加到 WSL2：系统找不到指定的文件。\nWsl/Service/CreateInstance/MountVhd/HCS/ERROR_FILE_NOT_FOUND",
          );
        }
        if (p.hostId === "draft") {
          if (!p.browseOnly || p.path !== "~" || p.draftHost.address !== "staging.example" ||
              p.draftHost.port !== 2222 || p.draftHost.username !== "dev" || p.password !== "fixture-login-1" ||
              snapshot.remoteHosts.some(host => host.id === "saved") || browsing) throw Error("unexpected test target");
          browsing = true;
          return ok({ id:"picker", hostId:"draft", home:"/home/dev", root:"/home/dev", endpoint:p.endpoint });
        }
        if (p.path === "/untrusted") throw Error("Host key verification failed.");
        const alias = p.hostId === "config:buildbox" || p.hostId === "config:securebox";
        const manual = snapshot.remoteHosts.find((host) => host.id === p.hostId)
          ?? environments.find(row => row.running && row.host.id === p.hostId)?.host;
        if (!alias && !manual) throw Error("unknown SSH host");
        const hostName = alias ? p.hostId.slice(7) : manual!.name;
        const endpoint = alias
          ? ["", hostName, 22]
          : [manual!.username, manual!.address, manual!.port];
        if (p.endpoint !== JSON.stringify(endpoint)) throw Error("wrong SSH host");
        const needsPassword = p.hostId === "saved" || p.hostId === "config:securebox";
        if (needsPassword ? p.password !== "fixture-login-" + (sequence + 1) : "password" in p)
          throw Error("wrong authentication method or stale SSH password");
        const info = {
          hostName,
          hostId: p.hostId,
          endpoint: p.endpoint,
          home: "/home/dev",
          root: p.path,
          hostname: alias ? hostName + ".example" : manual!.address,
          user: alias ? "builder" : manual!.username,
        };
        if (p.browseOnly) {
          if (browsing) throw Error("picker reopened before cleanup");
          if (p.path === "~") {
            browsing = true;
            return ok({ ...info, root: info.home, id: "picker" });
          }
          if (p.path !== "/") throw Error("wrong browsing target");
          browsing = true;
          return ok({ ...info, id: "picker" });
        }
        if (browsing) throw Error("folder picker still connected");
        if (p.path === "/home/dev/DSH/Projects/demo" && failFirstProjectOpen) {
          failFirstProjectOpen = false;
          throw Error("temporary failure");
        }
        active = "ssh-" + ++sequence;
        missingTmux = p.path === "/no-tmux";
        if (p.path === "/old-session") tmux = "019440e88a007ce5a7016376971279de";
        workspace = {
          id: "ssh-project",
          name: (manual?.kind === "docker" ? "Docker" : manual?.kind === "wsl" ? "WSL" : "SSH") + " · " + hostName + " · " + p.path,
          order: 2,
          path: "C:/test/dsh-nsh/ssh-projects/" + "a".repeat(64),
          execHostId: null,
          gitBranch: null,
        };
        snapshot.workspaces = [
          ...snapshot.workspaces.filter((row) => row.id !== workspace!.id),
          workspace,
        ];
        opened.set("Opened " + hostName + " " + p.path);
        interruptStatus = p.path === "/recover";
        return ok({
          ...info,
          id: active,
          workspace,
          recoverable: interruptStatus,
          tmux: alias || manual?.kind === "ssh",
        });
      }
    }
    if (!action.startsWith("sshWorkspace/")) return ok(null);
    if (browsing && p.connectionId === "picker") {
      if (action === "sshWorkspace/close") {
        browsing = false;
        return ok({});
      }
      if (action === "sshWorkspace/mkdir") {
        if (projects.has(p.path)) throw Error("already-exists: File exists");
        if (p.path === "DSH/Projects/demo") {
          projects.add(p.path);
          return ok({});
        }
        if (directories.has(p.path)) throw Error("already-exists: File exists");
        if (p.path === "home/dev/locked") throw Error("permission-denied: Permission denied");
        if (p.path !== "home/dev/new project" && p.path !== "home/dev/new project/src")
          throw Error("wrong mkdir path");
        directories.add(p.path);
        return ok({});
      }
      if (action !== "sshWorkspace/list") throw Error("unexpected picker operation");
      if (p.path === "retry") {
        if (timeoutFolder) {
          timeoutFolder = false;
          throw Error("ssh/timeout");
        }
        return ok({ entries: [], truncated:false });
      }
      if (p.path && !directories.has(p.path)) throw Error("not-found: No such directory");
      const entries = [...directories]
        .filter((path) => path.slice(0, Math.max(0, path.lastIndexOf("/"))) === p.path)
        .map((path) => ({ name: path.split("/").pop(), path, kind: "dir", size: 0 }));
      return ok({ entries, truncated: false });
    }
    if (!active || p.connectionId !== active) throw Error("unexpected SSH connection");
    switch (action) {
      case "sshWorkspace/transferStart": {
        if (p.direction !== "download" || p.remotePath !== "hello.py" || p.localPath !== "C:/Downloads") throw Error("wrong transfer paths");
        if (!p.version) return ok({ id:"job", state:"conflict", version:"previous", destination:"C:/Downloads/hello.py", total:10, done:0 });
        if (p.version !== "previous") throw Error("missing confirmation");
        transferState = "running";
        return ok({id:"job", state:transferState, total:10, done:5});
      }
      case "sshWorkspace/transferCancel":
        transferState = "cancelled";
        return ok({id:"job", state:transferState, total:10, done:5});
      case "sshWorkspace/transferStatus":
        return ok({id:"job", state:transferState, total:10, done:5});
      case "sshWorkspace/listeners":
        if (++listeners === 2) throw Error("listeners: unavailable");
        return ok({ ports: [listeners === 1 ? 3000 : 5173] });
      case "sshWorkspace/findFiles":
        return ok({ paths: p.query === "hel" ? ["src/helper.py"] : [] });
      case "sshWorkspace/list":
        return ok({
          entries: [{ name: "hello.py", path: "hello.py", kind: "file", size: 10 }],
          truncated: false,
        });
      case "sshWorkspace/read":
        if (p.path === "src/helper.py") return ok({ text: "print(43)\n", version: "helper" });
        if (p.path !== "hello.py") throw Error("unexpected file");
        return ok({ text: saved() || "print(42)\n", version: saved() ? "v2" : "v1" });
      case "sshWorkspace/write":
        if (p.path === "AGENTS.md") {
          if (p.version !== null || p.text !== "# Project Instructions\n\n")
            throw Error("unexpected instruction write");
          if (instructions) throw Error("conflict: already exists");
          instructions = p.text;
          return ok({ version: "instructions" });
        }
        if (p.version !== "v1" || p.path !== "hello.py") throw Error("wrong file or revision");
        saved.set(p.text);
        return ok({ version: "v2" });
      case "sshWorkspace/termList":
        if (missingTmux) throw Error("tmux/unavailable");
        return ok({ sessions: tmux ? [tmux] : [] });
      case "sshWorkspace/termOpen":
        if (p.tmux) {
          if (missingTmux) throw Error("tmux/unavailable");
          if (p.tmux === "new" && !tmux) tmux = "019440e88a007ce5a7016376971279de";
          else if (p.tmux !== tmux) throw Error("unexpected tmux session");
          terminal.set((p.tmux === "new" ? "Created" : "Attached") + " tmux " + ++tmuxOpens);
          return ok({ id: active + "-pty", tmux });
        }
        return ok({ id: "test-pty" });
      case "sshWorkspace/termRead":
        if (p.id === active + "-pty")
          return ok({
            data: "",
            running: !workspace?.name.endsWith("/old-session"),
            exitCode: null,
          });
        if (p.id !== "test-pty") throw Error("unexpected PTY");
        if (!input && !tmux) terminal.set("PTY ready");
        return ok({ data: "", running: true, exitCode: null });
      case "sshWorkspace/termWrite":
        if (p.id !== "test-pty") throw Error("unexpected PTY");
        input += p.data;
        if (/^pwd[\r\n]+$/.test(input)) terminal.set("PTY received pwd");
        return ok({});
      case "sshWorkspace/search":
        return ok({
          matches: [{ path: "hello.py", line: 1, text: "print(42)" }],
          truncated: false,
        });
      case "sshWorkspace/git":
        return ok({
          isRepo: true,
          changes: [{ path: "hello.py", status: "M" }],
          branch: "main",
          truncated: false,
        });
      case "sshWorkspace/diff":
        return ok({ text: "@@ -1 +1 @@\n-print(41)\n+print(42)\n", truncated: false });
      case "sshWorkspace/close":
        active = "";
        closedCount.update((n) => n + 1);
        opened.set("Disconnected");
        return ok({});
      case "sshWorkspace/status":
        if (interruptStatus) {
          interruptStatus = false;
          delayedSession = ["sshWorkspace/recover"];
          return JSON.stringify({ ok: false, error: "ssh/disconnected: simulated" });
        }
        return ok({ latencyMs: sequence === 1 ? 38 : 185 });
      case "sshWorkspace/recover":
        return ok({});
      case "sshWorkspace/termResize":
      case "sshWorkspace/termClose":
        return ok({});
      default:
        throw Error("unexpected operation " + action);
    }
  };
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, args) {
      if (["sessions/create", "sessions/get", "sessions/prompt"].includes(action) &&
          JSON.parse(args).sessionId !== "local-session-b") throw Error("Blocking remote RPC: " + action);
      return dispatchSync(action, args);
    },
    async dispatchAsync(action, args) {
      if ((action === "sshWorkspace/open" && deferOpen()) || delayedSession[0] === action) {
        deferOpen.set(false);
        if (delayedSession[0] === action) delayedSession.shift();
        return await new Promise<string>((resolve) => {
          pendingOpen.set({
            resolve: () => {
              pendingOpen.set(null);
              try {
                resolve(dispatchSync(action, args));
              } catch (e) {
                resolve(
                  JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }),
                );
              }
            },
            reject: (msg) => {
              pendingOpen.set(null);
              resolve(JSON.stringify({ ok: false, error: msg }));
            },
          });
        });
      }
      return dispatchSync(action, args);
    },
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
  });
  const applyExecHost = (enabled: boolean) => {
    execHostEnabled.set(enabled);
    const inv = execHostInventory(enabled);
    store.management.bundles.set(inv.bundles as never);
    store.management.plugins.set(inv.plugins as never);
  };
  applyExecHost(true);
  void Storage.getItem("fixture.execHostDisabled").then((v) => {
    if (v === "1") applyExecHost(false);
  });
  const openLocalSessionB = () => {
    const session = {
      id: "local-session-b",
      title: "Local Session B",
      workspaceId: "local",
      cwd: "C:/test/local",
      backend: "dsh",
      permission: "workspace-write",
      preset: "standard",
      state: "idle" as const,
      model: null,
      effort: null,
      folderId: null,
      parentSessionId: null,
      unread: false,
      pinned: false,
      archived: false,
      messageCount: 1,
      updatedAt: 2,
      createdAt: 2,
      preview: "",
      heldByPid: null,
    };
    snapshot.sessions = [...snapshot.sessions.filter((s) => s.id !== session.id), session];
    store.sessions.set(snapshot.sessions);
    store.selectSession(session.id);
  };
  transcript = store.transcript();
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        <Shell store={store} />
      </View>
      <View style={{ flexDirection: "row", height: 30, gap: 10, alignItems: "center" }}>
        <Text>{opened()}</Text>
        <Text>{saved() ? "Remote file: " + saved() : ""}</Text>
        <Text>{terminal()}</Text>
        <Text>{prompted()}</Text>
        <Text>{localLeak()}</Text>
        <Text testID="fixture-active-session">
          {"Session:" + (store.activeSessionId() ?? "none")}
        </Text>
        <Text testID="fixture-closed-count">{"Closed:" + closedCount()}</Text>
        <Text testID="fixture-pending-open">{pendingOpen() ? "OpenPending" : "OpenIdle"}</Text>
        <Button testID="fixture-toggle-exec-host" onPress={() => applyExecHost(!execHostEnabled())}>
          <Text>ToggleExec</Text>
        </Button>
        <Button testID="fixture-defer-open" onPress={() => deferOpen.set(true)}>
          <Text>DeferOpen</Text>
        </Button>
        <Button testID="fixture-defer-session" onPress={() => (delayedSession = ["sessions/get"])}>
          <Text>Delay</Text>
        </Button>
        <Button
          testID="fixture-defer-create"
          onPress={() => {
            delayedSession = ["sessions/create", "sessions/get", "sessions/prompt"];
          }}
        >
          <Text>Start</Text>
        </Button>
        <Button testID="fixture-resolve-open" onPress={() => pendingOpen()?.resolve()}>
          <Text>ResolveOpen</Text>
        </Button>
        <Button
          testID="fixture-reject-open"
          onPress={() => pendingOpen()?.reject("ssh/disconnected: simulated")}
        >
          <Text>RejectOpen</Text>
        </Button>
        <Button testID="fixture-open-local-b" onPress={openLocalSessionB}>
          <Text>OpenLocalB</Text>
        </Button>
      </View>
    </View>
  );
});
