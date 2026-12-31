import { host, keymap, mount, Picker, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import { FixtureRoot } from "./settings-fixture";
import { colors, shapes } from "../../app/avatar/avatar-assets";
import type { DshStore } from "../../../../../client/shared/app-store";
mount(() => {
  const scope = signal("one");
  let releaseChat: () => void;
  const chatGate = new Promise<void>((resolve) => { releaseChat = resolve; });
  let stalePart = host.params.holdSession === "part2";
  const avatars: Record<string, { image?: string } | null> = {};
  const photos: { id: string; name: string; image: string }[] = [];
  // Keep the native selection pending while the test sends a window deactivation.
  let finishPick: (() => void) | undefined;
  keymap.bind("mod+shift+p", () => {
    const pick = Picker.pickImages;
    Picker.pickImages = async (options) => {
      Picker.pickImages = pick;
      const result = await pick(options);
      await new Promise<void>((resolve) => {
        finishPick = resolve;
      });
      return result;
    };
  });
  keymap.bind("mod+shift+f", () => finishPick?.());
  let workDir = "",
    copied = false,
    running = false,
    answer = "Hello",
    role = "",
    agent = "",
    session = "s",
    answered = false,
    mode = "everyone",
    failedMode = false,
    notice = "";
  const toast = signal("");
  const uploads = signal(0);
  let note = "",
    refusedNote = false,
    cancelled = false,
    readOnly = false,
    empty = false;
  const startedAt = Date.now() - 60000;
  const task = { id: "job", botId: "a", goal: "Review figures", startedAt };
  const tasks = () => ({
    job: {
      ...task,
      status: cancelled ? "cancelled" : "blocked",
      progress: "Awaiting figures",
      blocked: { cause: "stopped", at: startedAt + 10000 },
      notes: note ? [{ text: "old" }, { text: note }] : [],
    },
    draft: {
      ...task,
      id: "draft",
      goal: "Draft report",
      status: "review",
      startedAt: startedAt - 30000,
    },
    earlier: {
      ...task,
      id: "earlier",
      goal: "Research",
      result: "Sources ready",
      status: "done",
      startedAt: startedAt - 40000,
    },
    old: {
      ...task,
      id: "old",
      goal: "Summarize",
      reason: "Superseded",
      status: "cancelled",
      startedAt: startedAt - 20000,
    },
  });
  keymap.bind("mod+shift+r", () => {
    readOnly = true;
  });
  keymap.bind("mod+shift+e", () => {
    empty = true;
  });
  let created = "",
    group = false,
    pinned = signal(false);
  const notification = signal<string[] | undefined>(undefined);
  // A Host notification can arrive while a modal is covering the fixture controls.
  keymap.bind("mod+shift+j", () => notification.set(["bot", "a"]));
  let failed = false,
    count = 0;
  const store = {
    deviceScope: scope,
    showNotice(title: string, detail: string, level: string) {
      toast.set(`${++count}:${level}:${title}:${detail}`);
    },
    settings: () => ({ lang: "en", shortcuts: {} }),
    requestAsync: async (method: string, { path, body }: any) => {
      if (method !== "dsh/http" || path !== "/api/bot") throw Error("Wrong bridge");
      const { endpoint, payload } = body;
      const ok = (value: unknown) => ({ ok: true, value });
      if (endpoint === "notices") return ok({ boot: "test", seq: 0, reset: true, notices: [] });
      if (endpoint === "memory-view") return ok({ entries: [] });
      if (endpoint === "avatar-library")
        return ok({ items: [...photos], total: photos.length, next: photos.length });
      if (endpoint === "avatar-import") {
        for (const item of payload.items) photos.push({ ...item, id: item.name });
        return ok({ imported: payload.items, duplicates: [], failed: [] });
      }
      if ((endpoint === "update-bot" || endpoint === "update-room") && "avatar" in payload) {
        avatars[payload.id] = payload.avatar;
        return ok(true);
      }
      if (endpoint === "presets") return ok({ presets: [] });
      if (endpoint === "models") return ok({ modelsKey: "cloud" });
      if (endpoint === "schedules")
        return ok({ available: true, scriptAvailable: true, tasks: [] });
      if (endpoint === "run-stats") return ok({ sessionStats: { turns: 1 } });
      if (endpoint === "folders") return ok({ picker: "browse", team: "/work" });
      if (endpoint === "folder-list")
        return ok({
          path: payload.path,
          entries: payload.path === "/work" ? [{ name: "Project", path: "/work/project" }] : [],
        });
      if (endpoint === "update-bot" && payload.workDir) {
        workDir = payload.workDir;
        return ok(true);
      }
      if (endpoint === "duplicate-bot" && payload.id === "a") {
        copied = true;
        return ok({ id: "copy" });
      }
      if (endpoint === "chat" && payload.botId === "copy")
        return ok({ sessionId: "copy", items: [{ kind: "bot", text: "Copy ready" }] });
      if (endpoint === "create-bot") {
        if (payload.name === "Refuse") throw Error("Creation refused");
        if (
          !colors.includes(payload.color) ||
          !shapes.includes(payload.avatar?.shape) ||
          payload.model !== "cloud/default"
        )
          throw Error("Unexpected defaults");
        created = payload.name;
        return ok({ id: "new" });
      }
      if (endpoint === "set-flags") {
        if (payload.id !== "a" || typeof payload.pinned !== "boolean") throw Error("Invalid pin request");
        pinned.set(payload.pinned);
        return ok(true);
      }
      if (
        endpoint === "create-room" &&
        payload.members.join(",") === "new,a" &&
        payload.admin === "new" &&
        payload.greet &&
        !payload.name
      ) {
        group = true;
        return ok({ id: "new-room" });
      }
      if (endpoint === "chat" && payload.botId === "new")
        return ok({ sessionId: "new", items: [{ kind: "bot", text: "Created " + created }] });
      if (endpoint === "room-chat" && payload.roomId === "new-room")
        return ok({ items: [{ kind: "bot", text: "Group created" }] });
      if (endpoint === "task-note" || endpoint === "task-cancel") {
        if (readOnly || cancelled || payload.roomId !== "g" || payload.id !== "job")
          throw Error("Unexpected task write");
        if (endpoint === "task-note") {
          if (payload.text !== "more detail") throw Error("Untrimmed or empty note");
          if (!refusedNote) {
            refusedNote = true;
            return { ok: false, error: { message: "Note refused" } };
          }
          note = payload.text;
        } else cancelled = true;
        return ok({});
      }
      if (endpoint === "state")
        return ok({
          readOnly,
          bots: [
            {
              id: "a",
              name: "Atlas",
              avatar: avatars.a,
              role,
              workDir,
              pinned: pinned(),
              sessionId: host.params.holdSession === "part2" ? "s" : session,
              running,
            },
            ...(created ? [{ id: "new", name: created }] : []),
            ...(copied ? [{ id: "copy", name: "Atlas copy" }] : []),
          ],
          rooms: [
            {
              id: "g",
              name: "Group",
              avatar: avatars.g,
              members: ["a"],
              admin: "a",
              mode,
              notice,
              tasks: empty ? undefined : tasks(),
            },
            ...(group ? [{ id: "new-room", name: "Fresh group", members: ["new", "a"] }] : []),
          ],
          models: [{ name: "Cloud", ref: "cloud/default", reasoning: null }],
          work: { bots: running ? { a: { since: Date.now(), tool: "read" } } : {}, approvals: [] },
          revision: 1,
          agents: [{ id: "writer", name: "Writer", sessions: agent ? [agent] : [] }],
          questions:
            session === "part2" && !answered
              ? { part2: { id: "q", question: "Ready?", options: [{ label: "Yes" }] } }
              : {},
        });
      if (endpoint === "agent-chat" && payload.agentId === "writer")
        return ok({
          items: agent ? [{ kind: "bot", text: "Session ready" }] : [],
          sessionId: agent,
        });
      if (endpoint === "agent-session" && payload.agentId === "writer") {
        agent = "s2";
        return ok({ sessionId: agent });
      }
      if (endpoint === "update-bot" && payload.id === "a" && payload.role) {
        role = payload.role;
        return ok(true);
      }
      if (
        endpoint === "new-part" &&
        payload.botId === "a" &&
        payload.sessionId === "s" &&
        payload.clean &&
        payload.manual
      ) {
        session = "part2";
        answer = "Fresh part";
        return ok({ sessionId: session });
      }
      if (endpoint === "chat" && payload.cursor?.part === 0)
        return ok({ sessionId: session, items: [{ kind: "user", text: "Earlier text" }] });
      if (
        endpoint === "answer-question" &&
        payload.sessionId === "part2" &&
        payload.questionId === "q" &&
        payload.answer.selected[0] === "Yes"
      ) {
        answered = true;
        role = "Answered";
        return ok(true);
      }
      if (endpoint === "update-room" && payload.id === "g" && payload.mode) {
        if (!failedMode) {
          failedMode = true;
          throw Error("Mode change failed");
        }
        mode = payload.mode;
        return ok(true);
      }
      if (endpoint === "update-room" && payload.id === "g" && payload.notice) {
        notice = payload.notice;
        return ok(true);
      }
      if (endpoint === "chat" && payload.botId === "a") {
        if (host.params.holdSession === session) {
          if (stalePart) {
            stalePart = false;
            return ok({ sessionId: "s", items: [{ kind: "bot", text: "Previous part" }] });
          }
          await chatGate;
          if (host.params.replaceSession) session = "replacement";
        }
        return ok({
          sessionId: session,
          running,
          cursor: session === "s" ? { part: 0 } : null,
          items: [{ kind: "bot", text: answer }],
        });
      }
      if (endpoint === "room-chat" && payload.roomId === "g")
        return ok({ roomId: "g", running: false, speaking: null, cursor: null,
          items: [{ kind: "bot", botId: "a", name: "Atlas", text: "Group reply" }] });
      if (endpoint === "stage-upload-start") {
        if (!payload.final || payload.kind !== "file" || atob(payload.data).length !== payload.size)
          throw Error("Invalid upload");
        uploads.update((n) => n + 1);
        return ok({ id: "upload-" + uploads(), size: payload.size, done: true });
      }
      if (endpoint === "stage-upload-abort") return ok(true);
      if (endpoint === "send" && payload.sessionId === "s" && payload.requestId) {
        if (!failed && payload.text === "resend") {
          failed = true;
          throw Error("Message refused");
        }
        running = true;
        answer = payload.files?.length
          ? "Received " + payload.files.join(",")
          : "Reply " + payload.text;
        return ok(true);
      }
      if (endpoint === "stop-chat" && payload.botId === "a") {
        running = false;
        answer = "Stopped";
        return ok(true);
      }
      throw Error(endpoint);
    },
  } as unknown as DshStore;
  return (
    <View style={{ flex: 1 }}>
      <If when={!!host.params.uploads}>
        <Text>{"Uploads " + uploads()}</Text>
      </If>
      <If when={pinned()}>
        <Text>Atlas pinned by Host</Text>
      </If>
      <If when={!!toast()}>
        <Text>{toast()}</Text>
      </If>
      <Button testID="fixture-change-device" onPress={() => scope.set(scope() === "one" ? "two" : "one")}>
        <Text>{scope()}</Text>
      </Button>
      <If when={!!host.params.holdSession}>
        <Button testID="fixture-release-chat" onPress={() => releaseChat()}><Text>Release</Text></Button>
      </If>
      <FixtureRoot
        store={store}
        notificationPath={notification}
        consumeNotification={() => notification.set(undefined)}
        compact={windowSize().width < 640}
        scope={scope()}
        switchMode={() => {}}
      />
    </View>
  );
});
