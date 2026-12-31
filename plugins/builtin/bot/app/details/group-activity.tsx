// DS Bot e818174f1 client/group-activity.js (Apache-2.0). Copyright 2026 Fei2411 and contributors.
import { cleanup, computed, Scroll, signal, Text, View, windowSize } from "nsh";
import { Dialog } from "../../../../../client/components/native/dialog";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogTitle,
} from "../../../../../client/components/gallery-ui";
import { modalEscape } from "../../../../../client/components/native/modal-escape";
import { t, timeLabel } from "../../notice/i18n";
import { Avatar } from "../avatar/avatar";
import { memberWork } from "./detail-member";
import { withLocale } from "../conversation/conversation-text";
import type { ChatProps } from "../contracts";
import { elapsedLabel, type Speaker } from "../conversation/reply-status";
import { ApprovalCard } from "../conversation/reply-pending";

const states = new Map(Object.entries({ starting: "Starting", running: "Running", approval: "Waiting for your approval", input: "Waiting for your answer", waiting: "Waiting", blocked: "Blocked", done: "Done", stopped: "Stopped", failed: "Failed", ended: "Ended" }));
const live = new Set(["starting", "running", "approval", "input", "waiting", "blocked"]);
type Snapshot = {
  status: string; handle?: string; startedAt?: number; finishedAt?: number; trigger?: string; goal?: string; recentError?: string;
  step?: number; truncated?: boolean; canStop?: boolean; approvalIds?: string[];
  rows?: { seq: number; kind: string; name?: string; status?: string; step?: number; text?: string }[];
};
const row = { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" } as const;
const text = () => ({ color: colors.text, fontSize: 13, lineHeight: 18 });
const strong = () => ({ ...text(), fontWeight: "600" as const });
const muted = () => ({ ...text(), color: colors.muted });

export function GroupActivity(p: { chat: ChatProps; speaker: Speaker; close: () => void }) {
  const { bot, since, switching } = p.speaker, roomId = p.chat.target.id, botId = bot.id;
  const locale = () => p.chat.t("zh", "en") === "zh" ? "zh" : "en";
  const copy = (key: string, params?: Record<string, string | number>) => withLocale(locale(), () => t(key, params));
  const state = (key: string) => copy(states.get(key) ?? key);
  const snapshot = signal<Snapshot>(), error = signal(""), busy = signal(false);
  const name = { name: bot.name };
  const { api, openCopy } = p.chat;
  let timer: number | undefined, generation = 0, disposed = false;
  const now = signal(Date.now());
  const clock = setInterval(() => now.set(Date.now()), 1000);
  cleanup(() => { disposed = true; clearTimeout(timer); clearInterval(clock); });
  modalEscape(() => true, p.close);
  async function load() {
    const request = ++generation;
    const handle = snapshot()?.handle;
    clearTimeout(timer);
    try {
      const next = await api.call<Snapshot>("session-page", { groupActivity: { roomId, botId, switching, ...(since ? { since } : {}), ...(handle ? { handle } : {}) } });
      if (disposed || request !== generation) return;
      snapshot.set(next);
      error.set("");
      if (!live.has(next.status)) return;
    } catch (e) {
      if (disposed || request !== generation) return;
      error.set(e instanceof Error ? e.message : String(e));
    }
    timer = setTimeout(load, 1500);
  }
  void load();
  const canAct = () => !disposed && !p.chat.readOnly && !error() && !!snapshot()?.handle;
  const approvals = computed(() => {
    const s = snapshot();
    if (!canAct() || s?.status !== "approval") return [];
    const { team, target } = p.chat;
    const entry = memberWork(target, team.work, team.computerLive).find(m => m.id === botId);
    return entry?.approvals.filter(a => s.approvalIds?.includes(a.id)) ?? [];
  });
  async function act(answer?: { id: string; choice: "allow" | "reject" }) {
    const handle = snapshot()?.handle;
    if (!handle || !canAct() || busy()) return;
    if (answer ? !answer.id || !approvals().some(a => a.id === answer.id && a.answerable === true) : !snapshot()?.canStop) return;
    busy.set(true);
    try {
      const pinned = { roomId, botId, handle };
      if (answer) await api.call("session-group-activity-answer", { ...pinned, ...answer });
      else await api.call("session-group-activity-stop", pinned);
    } catch (e) {
      if (!disposed) p.chat.report(e);
    } finally {
      if (!disposed) { p.chat.refresh(); await load(); }
      if (!disposed) busy.set(false);
    }
  }
  const sections = computed(() => [["Group message", snapshot()?.trigger], ["Assignment", snapshot()?.goal], ["Recent error", snapshot()?.recentError]].filter(s => s[1]));
  return <Dialog open animation="fade" accessibilityLabel={copy("View {name}’s group activity", name)} backdropStyle={backdrop()}
    style={{ width: 680, maxWidth: "96%", margin: "auto" }} onOpenChange={e => { if (!e.open) p.close(); }}>
    <View testID="bot-group-activity" style={{ ...dialogCard(), borderRadius: 16, padding: 0, gap: 0, maxHeight: Math.min(760, windowSize().height - 16) }}>
      <View style={{ ...row, paddingHorizontal: 16, paddingVertical: 12 }}>
        <Avatar target={bot} size={24} main={false} /><Text style={{ ...dialogTitle(), flex: 1 }}>{copy("Activity for {name}", name)}</Text>
        <Button testID="bot-activity-close" accessibilityLabel={copy("Close")} label="" icon="close" size="small" variant="ghost" onPress={p.close} />
      </View>
      <Scroll style={{ flexShrink: 1, minHeight: 0 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4, gap: 16 }}>
          <View style={row}>
            <Text style={muted()}>{p.chat.target.name}</Text><Text style={strong()}>{snapshot() ? state(snapshot()!.status) : copy("Loading…")}</Text>
            <If when={!!snapshot()?.startedAt}>
              <Text style={muted()}>{withLocale(locale(), () => timeLabel(snapshot()!.startedAt!))}</Text>
              <Text style={muted()}>{elapsedLabel((snapshot()!.finishedAt ?? now()) - snapshot()!.startedAt!)}</Text>
            </If>
          </View>
          <If when={!!error()}><Text style={{ ...text(), color: colors.danger }}>{error()}</Text></If>
          <Each of={sections()} key={s => s[0]!}>{s => <View style={{ gap: 4 }}>
            <Text style={strong()}>{copy(s()[0]!)}</Text><Text style={{ ...text(), userSelect: "text" }}>{s()[1]}</Text>
          </View>}</Each>
          <Each of={approvals()} key={a => a.id}>{a => <ApprovalCard chat={p.chat} request={a()} disabled={busy()} decide={choice => act({id:a().id, choice})} />}</Each>
          <If when={!!snapshot()}>
            <View style={{ gap: 6 }}>
              <Text style={strong()}>{snapshot()?.step != null ? copy("Execution · Step {step}", { step: snapshot()!.step! }) : copy("Execution")}</Text>
              <If when={snapshot()?.truncated}><Text style={muted()}>{copy("Showing recent activity only.")}</Text></If>
              <If when={!snapshot()?.rows?.length}><Text style={text()}>{copy("No execution steps recorded yet.")}</Text></If>
              <Each of={snapshot()?.rows ?? []} key={r => r.seq}>{r => <View style={{ paddingVertical: 8, paddingHorizontal: 12, gap: 4, borderRadius: 12, borderColor: colors.border, borderWidth: 1 }}>
                <View style={row}>
                  <Text style={strong()}>{r().kind === "tool" ? r().name || copy("Tool call") : copy("Bot output")}</Text>
                  <If when={!!r().status}><Text style={muted()}>{state(r().status!)}</Text></If>
                  <If when={r().step != null}><Text style={muted()}>{copy("Step {step}", { step: r().step! })}</Text></If>
                </View>
                <If when={!!r().text}><Scroll style={{ maxHeight: 144 }}><Text style={{ ...text(), userSelect: "text" }}>{r().text}</Text></Scroll></If>
              </View>}</Each>
            </View>
          </If>
        </View>
      </Scroll>
      <View style={{ ...row, padding: 16, justifyContent: "flex-end" }}>
        <If when={canAct() && snapshot()?.canStop}><Button testID="bot-activity-stop" variant="ghost" label={copy("Stop")} disabled={busy()} onPress={() => act()} /></If>
        <Button testID="bot-activity-open" variant="secondary" label={copy("Open {name}'s chat", name)} onPress={() => { p.close(); openCopy(botId); }} />
      </View>
    </View>
  </Dialog>;
}
