import { host, mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { createDshStore } from "../shared/app-store";
import type { BootstrapSnapshot, TranscriptItem } from "../shared/domain-types";
import { Shell } from "./layout/shell";

mount(() => {
  const snapshot: BootstrapSnapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.settings.lang = "en";
  snapshot.settings.minimal = true;
  snapshot.settings.sidePanel = { open: !!host.params.workspace, splitEnabled: true, activePanel: "workspace", ratio: 0.32 };
  snapshot.runtime.connected = false;
  snapshot.pairedComputers = [];
  let retry = false;
  let release: (() => void) | undefined;
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    async dispatchAsync(action, args) {
      if (action !== "files/preview") return this.dispatch(action, args);
      const { sessionId, attachmentId, cwd, path, data, name } = JSON.parse(args);
      if (name === "draft.md" && data === "ZHJhZnQ=") return ok({ kind: "markdown", content: "Unsent draft" });
      if (sessionId !== "demo") throw Error("wrong session");
      if (attachmentId === "slow") await new Promise<void>(resolve => { release = resolve; });
      if (attachmentId === "retry" && !retry) {
        retry = true;
        throw Error("attachment/unavailable");
      }
      if (attachmentId) return ok({ kind: "document", content: "\x1b[31mDocument " + attachmentId + "\x1b[0m" });
      if (cwd !== "/repo" || path !== "/repo/budget.xlsx") throw Error("wrong workspace");
      return ok({ kind: "table", rows: [["Budget", "42"]], truncated: true });
    },
    dispatch(action, args) {
      if (action === "files/list" && JSON.parse(args).cwd === "/repo")
        return ok([{ name: "budget.xlsx", path: "/repo/budget.xlsx", isDir: false }]);
      return ok(null);
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  store.activeSessionId.set("demo");
  if (host.params.draft) store.attachImages([{ kind: "file", name: "draft.md", mediaType: "text/markdown", data: "ZHJhZnQ=", size: 5 }]);
  const item = {
    id: "sample", seq: 2, turn: 1, role: "user", text: "Review", tools: [], dshUiBlocks: [], dshAppBlocks: [],
    attachments: ["resume", "retry", "slow"].map(id => ({ id, name: id + ".docx", mediaType: "application/octet-stream", sizeBytes: 10 })),
  } as unknown as TranscriptItem;
  store.transcript.set({ ...store.transcript(), sessionId: "demo", title: "Work", backend: "dsh", cwd: "/repo", items: [item],
    turns: [{ turn: 1, start: Date.now(), startSeq: 1, endSeq: 3, endReason: "completed", durationMs: 1000 }] });
  return <View class="flex-1">
    <Button testID="switch" onPress={() => { store.newDraft("/repo"); release?.(); }}><Text>Switch</Text></Button>
    <Shell store={store} />
  </View>;
});
