// Adapted from DS Bot e818174f1 questions.js, approval-card.js and mobile/pending-cards.tsx.
// Copyright 2026 Fei2411 and contributors (Apache-2.0). NSH controls; same cards in chat and Inbox.
import { cleanup, platform, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { alpha, Button, Card, colors } from "../../../../../client/components/gallery-ui";
import type { Approval, Question } from "../../shared/api";
import type { ChatProps } from "../contracts";
import { Answers } from "../selectors/choices";
import { t } from "../../notice/i18n";
import { withLocale } from "./conversation-text";

export type PendingProps = Pick<ChatProps, "report" | "team" | "api" | "t" | "refresh" | "readOnly">;
const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;
const body = { gap: 8, padding: 12 } as const;
const title = () => ({ color: colors.text, fontSize: 15, fontWeight: "600" as const, lineHeight: 22 });
const small = () => ({ color: colors.muted, fontSize: 13, lineHeight: 18, userSelect: "text" as const });
function pendingAction(chat: PendingProps, failure: string) {
  let disposed = false;
  cleanup(() => { disposed = true; });
  const busy = signal(false), failed = signal(false);
  const copy = (key: string) => withLocale(chat.t("zh", "en") === "zh" ? "zh" : "en", () => t(key));
  const disabled = () => disposed || busy() || chat.readOnly;
  async function send(run: () => Promise<unknown>) {
    if (disabled()) return;
    busy.set(true);
    failed.set(false);
    try {
      const result = await run();
      if (result === false) throw Error(copy(failure));
      // Keep it locked until the next snapshot retires the request.
    } catch (e) {
      if (disposed) return;
      failed.set(true);
      busy.set(false);
      if (platform.desktop) chat.report(e);
    } finally {
      if (!disposed) chat.refresh();
    }
  }
  return { disabled, send, copy, error: () => failed() && !platform.desktop ? copy(failure) : "" };
}
export function QuestionCard(p: { chat: PendingProps; session: string; question: Question & { allowCustom?: boolean; header?: string }; botName?: string }) {
  const { disabled, send, copy, error } = pendingAction(p.chat, "This question is no longer open.");
  const picked = signal<string[]>([]), custom = signal("");
  const multi = () => !!p.question.multiSelect;
  const canType = () => !p.question.options?.length || (platform.desktop ? p.question.allowCustom === true : multi());
  const valid = () => picked().length > 0 || !!custom().trim();
  const answer = (selected = picked(), own = custom().trim()) => {
    if (selected.length || own) void send(() => p.chat.api.answer(p.session, p.question.id, selected, own));
  };
  const dismiss = () => send(() => p.chat.api.call("dismiss-question", { sessionId: p.session }));
  return <Card flush><View style={body}>
    <View style={row}>
      <Text style={{ ...title(), flex: 1 }}>{[p.botName, platform.desktop && p.question.header, p.question.question].filter(Boolean).join(" · ")}</Text>
      <If when={platform.desktop}><Button variant="ghost" size="small" icon="close" label="" accessibilityLabel={copy("Dismiss question")} testID="bot-dismiss-question" disabled={disabled()} onPress={dismiss} /></If>
    </View>
    <If when={!!p.question.detail}><Text style={small()}>{p.question.detail}</Text></If>
    <If when={platform.desktop && multi()}><Text style={small()}>{copy("Choose all that apply")}</Text></If>
    <Answers label={p.question.question} options={p.question.options ?? []} multi={multi()} selected={picked()} disabled={disabled()}
      pick={label => {
        if (!multi()) { answer([label], ""); return; }
        picked.set(picked().includes(label) ? picked().filter(v => v !== label) : [...picked(), label]);
      }} />
    <If when={canType() || multi()}>
      <View style={{ ...row, justifyContent: "flex-end" }}>
        <If when={canType()}>
          <Input testID="bot-own-answer" value={custom()} placeholder={copy("Your answer")} disabled={disabled()} onChange={e => custom.set(e.value)} onSubmit={() => answer()}
            style={{ flex: 1, minWidth: 0, paddingHorizontal: 12, minHeight: 40, borderRadius: 12, backgroundColor: alpha(colors.text, 0.05), color: colors.text }} />
        </If>
        <If when={platform.desktop && multi()}><Button label={copy("Skip")} variant="secondary" disabled={disabled()} onPress={dismiss} /></If>
        <Button testID="bot-answer" label={copy("Submit")} variant="primary" disabled={disabled() || !valid()} onPress={() => answer()} />
      </View>
    </If>
    <If when={!!error()}><Text style={{ ...small(), color: colors.danger }}>{error()}</Text></If>
  </View></Card>;
}
export function ApprovalCard(p: { chat: PendingProps; request: Approval; disabled?: boolean; decide?: (choice: "allow" | "reject") => Promise<void> }) {
  const { disabled, send, copy, error } = pendingAction(p.chat, "This approval is no longer open.");
  const off = () => disabled() || !!p.disabled || p.request.answerable !== true;
  const approvalTitle = () => {
    const tool = p.request.tool;
    if (!platform.desktop) return tool || copy("Approval");
    if (["bash", "pwsh", "vault_shell", "shell"].includes(tool)) return copy("Allow running this command?");
    if (["write", "edit", "apply_patch"].includes(tool)) return copy("Allow editing this file?");
    return tool ? copy("Allow using {tool}?").replace("{tool}", tool) : copy("Waiting for approval");
  };
  function decide(choice: "allow" | "reject") {
    if (off()) return;
    if (p.decide) return p.decide(choice);
    return send(() => p.chat.api.decide(p.request.id, choice));
  }
  return <Card flush><View style={body}>
    <Text style={title()}>{approvalTitle()}</Text>
    <If when={!!p.request.taskTitle}><Text style={small()}>{p.request.taskTitle}</Text></If>
    <If when={!!p.request.detail?.text}><Text style={{ ...small(), color: colors.text }}>{p.request.detail?.text}</Text></If>
    <If when={!!p.request.reason}><Text style={small()}>{p.request.reason}</Text></If>
    <If when={!!p.request.detail?.code}><Text style={{ ...small(), color: colors.text }}>{p.request.detail?.code}</Text></If>
    <If when={p.request.answerable === true} else={<Text style={small()}>{copy("Answer on the computer.")}</Text>}>
      <View style={{ ...row, justifyContent: "flex-end", flexWrap: "wrap" }}>
        <Button testID={"bot-reject-" + p.request.id} label={copy("Reject")} variant="secondary" disabled={off()} onPress={() => decide("reject")} />
        <Button testID={"bot-allow-" + p.request.id} label={copy("Allow once")} variant="primary" disabled={off()} onPress={() => decide("allow")} />
      </View>
    </If>
    <If when={!!error()}><Text style={{ ...small(), color: colors.danger }}>{error()}</Text></If>
  </View></Card>;
}
