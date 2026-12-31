import { keymap, mount, signal, Text, View } from "nsh";
import type { DshStore } from "../../../../../client/shared/app-store";
import { botApi, type Target, type Team } from "../../shared/api";
import type { ChatProps } from "../../app/contracts";
import {
  createReplyActivity,
  ReplyActivity,
  ReplyActivityDialog,
} from "../../app/conversation/reply-activity";
import { QuestionCard, ApprovalCard } from "../../app/conversation/reply-pending";

mount(() => {
  const bots = [{ id: "a", name: "Atlas" }, { id: "b", name: "Bob" }];
  const target = signal<Target>({ ...bots[0], kind: "bot", sessionId: "dm" });
  const started = Date.now() - 65000;
  const work = signal<Team["work"]>({ bots: { a: { since: started } } });
  const prompt = signal(false), single = signal(false), approved = signal(false), readOnly = signal(false);
  const log = signal(""), opened = signal(""), error = signal("");
  let tries = 0, stopped = false, accepted = false;
  const api = botApi({ requestAsync: async (_method: string, { body }: any) => {
    const { endpoint, payload } = body;
    const ok = (value: unknown) => ({ok:true,value});
    if (endpoint === "answer-question" && payload.sessionId === "dm" && payload.questionId === "one") {
      log.set(`${++tries}:${payload.answer.selected.join(",")}`);
      single.set(false);
      return ok(true);
    }
    if (endpoint === "answer-question" && payload.sessionId === "member" && payload.questionId === "multi") {
      log.set(`${++tries}:${payload.answer.selected.join(",")}:${payload.answer.custom}`);
      if (tries === 1) throw Error("offline");
      prompt.set(false);
      return ok(true);
    }
    if (endpoint === "session-page") {
      const { handle, roomId, botId } = payload.groupActivity;
      if ((handle && handle !== "pinned") || roomId !== "r" || botId !== "a") throw Error("Wrong member");
      return ok({ status: stopped ? "stopped" : accepted ? "running" : "approval", startedAt: started, handle: "pinned", trigger: "Group request", goal: "Check output", step: 3, approvalIds: ["bound"], canStop: !stopped, rows: [{ seq: 1, kind: "tool", name: "read", text: "File contents" }] });
    }
    if (endpoint === "session-group-activity-answer" && payload.handle === "pinned" && payload.id === "bound" && payload.choice === "allow") {
      accepted = true;
      log.set("allowed");
      return ok(true);
    }
    if (endpoint === "session-group-activity-stop" && payload.handle === "pinned" && payload.roomId === "r" && payload.botId === "a") {
      stopped = true;
      work.set({});
      return ok(true);
    }
    if (endpoint === "approval-answer" && payload.id === "single") {
      approved.set(true);
      log.set(payload.choice);
      return ok(true);
    }
    throw Error("unexpected " + endpoint);
  } } as unknown as DshStore);
  const chat: ChatProps = {
    api, scope: "activity", store: {} as DshStore, details: signal(false), t: (zh) => zh,
    compact: false, get team() { return { revision: 1, bots, work: work() }; },
    get target() { return target(); }, get readOnly() { return readOnly(); },
    refresh: () => {}, report: e => error.set(String(e)), back: () => {}, openCopy: id => opened.set(id),
  };
  keymap.bind("mod+shift+g", () => {
    target.set({kind:"room", id:"r", members:["a","b"], name:"Group"});
    work.set({ rooms: {r:[{botId:"a", speaking:true, tool:"read", since:started}]}, approvals: ["bound","other"].map(id => ({id,roomId:"r",botId:"a",tool:"shell",answerable:true})) });
  });
  keymap.bind("mod+shift+w", () => work.set({ bots:{ a:{tool:"web_search",since:started} } }));
  keymap.bind("mod+shift+q", () => { prompt.set(true); work.set({}); });
  keymap.bind("mod+shift+x", () => readOnly.set(!readOnly()));
  keymap.bind("mod+shift+y", () => { single.set(true); work.set({}); });
  keymap.bind("mod+shift+b", () => { target.set({...bots[1], kind:"bot", sessionId:"dm-b"}); work.set({}); });
  const activity = createReplyActivity({ chat, page: {items:[]} });
  return <View style={{ flex:1 }}>
    <Text>{activity.canStop() ? "active" : "idle"}</Text>
    <If when={activity.visible()}><ReplyActivity activity={activity} /></If>
    <ReplyActivityDialog activity={activity} />
    <If when={prompt()}><QuestionCard chat={chat} session="member" botName="Atlas" question={{id:"multi",question:"Pick",multiSelect:true,options:[{label:"One"},{label:"Two"}]}} /></If>
    <If when={single()}><QuestionCard chat={chat} session="dm" question={{id:"one",question:"Ready?",options:[{label:"Yes"},{label:"No"}]}} /></If>
    <If when={!prompt() && !single() && !approved() && !activity.canStop()}><ApprovalCard chat={chat} request={{id:"single",tool:"shell",answerable:true}} /></If>
    <Text>{log()}</Text><Text>{error()}</Text><Text>{`open:${opened()}`}</Text>
  </View>;
});
