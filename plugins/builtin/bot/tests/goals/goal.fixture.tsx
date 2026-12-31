import { keymap, mount, signal, Text, View, windowSize } from "nsh";
import type { DshStore } from "../../../../../client/shared/app-store";
import { botApi, type Target, type Team } from "../../shared/api";
import type { ChatProps } from "../../app/contracts";
import type { Goal } from "../../shared/goal";
import { Header } from "../../app/conversation/header";

// Only the Host is simulated: the production bridge, header and disclosure handle the UI.
mount(() => {
  const bots = [
    { id: "a", name: "主编" },
    { id: "b", name: "校对" },
  ];
  const group: Target = {
    kind: "room",
    id: "r",
    name: "编辑组",
    sessionId: "part-9",
    admin: "a",
    members: ["a", "b"],
  };
  const archive: Target = { ...group, id: "past", name: "归档组", sessionId: "part-6" };
  const live: Goal = {
    id: "release",
    title: "发布月报",
    status: "active",
    current: 1,
    objective: "刊发本月数据",
    acceptance: "全文复核",
    constraints: ["保留来源"],
    stages: [
      { title: "采集", status: "passed", evidence: "已收齐" },
      {
        title: "审稿",
        status: "active",
        acceptance: "检查数字",
        tasks: [{ botId: "b", task: "核对表格", status: "working" }],
      },
    ],
  };
  const completed: Goal = {
    id: "history",
    title: "整理旧刊",
    status: "complete",
    current: 2,
    summary: "归档完成",
    stages: [
      { title: "扫描", status: "passed" },
      { title: "装订", status: "passed" },
    ],
  };
  const selection = signal(group),
    details = signal(false),
    report = signal(""),
    log = signal("");
  const team = signal<Team>({ revision: 0, bots: [] });
  let revision = 0,
    working = true,
    readOnly = false,
    refuse = false,
    goal: Goal | undefined = live;
  const snapshot = (): Team => ({
    revision: ++revision,
    bots,
    rooms: [
      { ...group, goal },
      { ...archive, goal: completed },
    ],
    readOnly: readOnly ? "只读" : undefined,
    work: { rooms: { r: working ? [{ botId: "b" }] : [] } },
  });
  const store = {
    async requestAsync(
      method: string,
      request: { path: string; body: { endpoint: string; payload: Record<string, string> } },
    ) {
      if (method !== "dsh/http" || request.path !== "/api/bot") throw Error("Unexpected bridge");
      const { endpoint, payload } = request.body;
      if (endpoint === "state") return { ok: true, value: snapshot() };
      log.update(
        (s) => s + `/${payload.roomId}:${payload.goalId ?? "-"}:${payload.action ?? endpoint}`,
      );
      if (readOnly || payload.roomId !== group.id) throw Error("Unexpected room write");
      if (endpoint === "stop-room-work") working = false;
      else if (endpoint === "goal-control" && goal && payload.goalId === goal.id) {
        if (refuse) {
          refuse = false;
          return { ok: false, error: { message: "目标已变化" } };
        }
        switch (payload.action) {
          case "pause":
            goal = { ...goal, status: "paused" };
            break;
          case "resume":
            goal = { ...goal, status: "active" };
            break;
          case "stop":
            goal = { ...goal, status: "stopped", reason: "用户终止" };
            break;
          case "clear":
            goal = undefined;
            break;
          default:
            throw Error("Unexpected action");
        }
      } else throw Error("Unexpected goal write");
      return { ok: true, value: snapshot() };
    },
  } as unknown as DshStore;
  const api = botApi(store);
  const refresh = () => {
    void api.state(team()).then(team.set, (e) => report.set(String(e)));
  };
  // Simulate host changes without clicking outside the open island.
  keymap.bind("mod+shift+j", () => selection.set(archive));
  keymap.bind("mod+shift+k", () => selection.set(group));
  keymap.bind("mod+shift+b", () => selection.set({ ...bots[0], kind: "bot" }));
  keymap.bind("mod+shift+r", () => {
    readOnly = true;
    refresh();
  });
  keymap.bind("mod+shift+f", () => {
    refuse = true;
  });
  keymap.bind("mod+shift+u", () => {
    goal = { ...live, title: "月报修订" };
    refresh();
  });
  keymap.bind("mod+shift+p", () => {
    goal = { ...live, status: "paused" };
    refresh();
  });
  keymap.bind("mod+shift+n", () => {
    goal = { ...live, id: "next", title: "下期月报" };
    refresh();
  });
  keymap.bind("mod+shift+g", () => {
    goal = {
      ...(goal ?? live),
      current: 2,
      stages: live.stages?.map((s) => ({
        ...s,
        status: "passed",
        tasks: s.tasks?.map((task) => ({ ...task, status: "done" })),
      })),
    };
    refresh();
  });
  const chat: ChatProps = {
    api,
    store,
    scope: "goal-test",
    details,
    t: (zh) => zh,
    refresh,
    get team() {
      return team();
    },
    get target() {
      return selection();
    },
    get compact() {
      return windowSize().width < 640;
    },
    get readOnly() {
      return !!team().readOnly;
    },
    report: (e) => report.set(e instanceof Error ? e.message : String(e)),
    back: () => {},
    openCopy: () => {},
  };
  refresh();
  return (
    <View style={{ flex: 1 }}>
      <Header chat={chat} toggleDetails={() => details.update((v) => !v)} search={() => {}} />
      <Text testID="fixture-events">{`writes${log()}`}</Text>
      <Text>{report()}</Text>
    </View>
  );
});
