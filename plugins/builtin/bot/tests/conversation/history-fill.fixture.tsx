import { mount, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../../../../client/shared/app-store";
import { DsBotRoot } from "../../app";
import { fixtureFrame, fixtureSidebar } from "../fixtures/settings-fixture";

const row = (seq: number, text = `Line ${seq}`) => ({ kind: "user", seq, turn: seq, text });
const rows = (start: number, count: number) => Array.from({ length: count }, (_, i) => row(start + i));
const cursor = (beforeSeq: number) => ({ part: 0, beforeSeq });
const ids = ["fill", "empty", "retry", "stalled", "slow", "search", "scan", "cached"];

mount(() => {
  const scope = signal("first"), trace = signal(""), notice = signal("");
  const desktopSidebar = fixtureSidebar();
  let session = "slow", release: (() => void) | undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let attempts = 0;
  let cachedReads = 0;
  const store = {
    settings: () => ({ lang: "en", shortcuts: {} }),
    showNotice: (_title: string, detail: string) => notice.set(detail),
    async requestAsync(method: string, request: any) {
      if (method === "dsh/rpc" && request.method === "session/projections") {
        const turnOutline = request.args.request.sessionId === "search"
          ? [{ turn: 35, prompt: "Needle in history", promptSeq: 35 }] : [];
        return { values: { turnOutline } };
      }
      if (method !== "dsh/http" || request.path !== "/api/bot") throw Error("Unexpected transport");
      const { endpoint, payload } = request.body;
      const ok = (value: unknown) => ({ ok: true, value });
      if (endpoint === "notices") return ok({ boot: "history", seq: 0, reset: true, notices: [] });
      if (endpoint === "state") return ok({
        bots: ids.map(id => ({ id, name: id, sessionId: id === "slow" ? session : id })),
        rooms: [], agents: [], revision: 1, work: { bots: {}, approvals: [] },
      });
      if (endpoint !== "chat") throw Error(endpoint);
      const id = payload.botId;
      const sessionId = id === "slow" ? session : id;
      const page = (items: ReturnType<typeof row>[], before?: number) =>
        ok({ sessionId, items, cursor: before == null ? null : cursor(before) });
      const before = payload.cursor?.beforeSeq;
      if (before == null) {
        if (id === "cached") {
          if (++cachedReads === 1) return page([row(1, "Previous reply")]);
          await gate;
          return page([row(2, "Updated reply")]);
        }
        if (id === "empty" || id === "scan") return page([], 100);
        if (id === "slow" && (scope() === "second" || sessionId !== "slow"))
          return page([row(100, "New context")], 100);
        const latest = { ...row(100, "Latest"), messageId: "latest" };
        return page([latest], 100);
      }
      trace.set(`${trace()}${before},`);
      // Fail visibly rather than locking the test engine if auto paging spins.
      if (trace().length > 60) throw Error("Excessive paging");
      switch (id) {
        case "fill":
          if (before === 100) return page([row(99)], 99);
          if (before === 99) return page(rows(81, 18), 81);
          if (before === 81) return page(rows(46, 35), 46);
          return page(rows(1, 45));
        case "empty":
          if (before === 100) return page([], 90);
          if (before === 90) return page([row(89, "")], 80);
          if (before === 80) return page([row(79, "Overlap")], 79);
          return page([row(70, "Oldest"), row(79, "Overlap")]);
        case "scan": return page([], before - 1);
        case "retry":
          if (!attempts++) throw Error("History offline");
          return page([row(55, "Recovered")]);
        case "stalled":
          return ok({ sessionId, items: [], cursor: { beforeSeq: before, part: 0 } });
        case "slow":
          if (scope() === "second" || sessionId !== "slow") return page([row(60, "Fresh history")]);
          await gate;
          return page([row(60, "Stale history")]);
        case "search":
          if (before === 100) return page(rows(60, 40), 60);
          return page([...rows(20, 15), row(35, "Needle in history"), ...rows(36, 24)], 20);
        default: throw Error(id);
      }
    },
  } as unknown as DshStore;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", height: 36, alignItems: "center", gap: 10 }}>
        <Button testID="device" onPress={() => scope.set("second")}><Text>Device</Text></Button>
        <Button testID="session" onPress={() => { session = "replacement"; }}><Text>Session</Text></Button>
        <Button testID="release" onPress={() => release?.()}><Text>Release</Text></Button>
        <Text testID="trace">{trace()}</Text>
        <Text>{notice()}</Text>
      </View>
      <DsBotRoot store={store} scope={scope()} compact={windowSize().width < 640}
        Frame={fixtureFrame({ store, get compact() { return windowSize().width < 640; } })}
        desktopSidebar={desktopSidebar} switchMode={() => scope.set("second")} />
    </View>
  );
});
