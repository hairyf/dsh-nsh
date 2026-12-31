import { Flag } from "../../../../../client/app/features/providers/controls";
import { drawerCopy } from "./detail-copy";
import { teamRouting } from "../../shared/worker";
import { cleanup, signal, Text, View } from "nsh";
import { Button as NativeButton, Input } from "nsh/base";
import { Button, colors, inputLook } from "../../../../../client/components/gallery-ui";
import { ConversationSelector } from "../../../../../client/app/ui/palette";
import type { ChatProps } from "../contracts";

import { Note } from "../../../../../client/app/pages/layout";
type InlineProps = {
  autoFocus?: boolean;
  done?: () => void;
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  required?: boolean;
  max?: number;
  disabled: boolean;
  multiline?: boolean;
  center?: boolean;
  role?: boolean;
  save: (text: string) => void;
};
export function InlineText(p: InlineProps) {
  const pending = signal<string | null>(null);
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  const draft = signal<string | null>(null);
  function submit() {
    const text = draft()?.trim();
    draft.set(null);
    p.done?.();
    if (text === undefined || p.disabled || (!text && p.required) || text === p.value) return;
    pending.set(text);
    void Promise.resolve(p.save(text)).finally(() => {
      if (!closed && pending() === text) pending.set(null);
    });
  }
  return (
    <Input
      testID={p.id}
      autoFocus={p.autoFocus}
      accessibilityLabel={p.label}
      disabled={p.disabled}
      maxLength={p.max}
      multiline={p.multiline}
      value={draft() ?? pending() ?? p.value}
      placeholder={p.placeholder}
      onFocus={() => draft.set(p.value)}
      onChange={(e) => draft.set(e.value)}
      onBlur={submit}
      onSubmit={() => {
        if (!p.multiline) submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          draft.set(null);
          p.done?.();
        }
      }}
      {...(p.center
        ? {
            style: {
              width: "100%" as const,
              maxWidth: p.role ? 220 : undefined,
              textAlign: "center" as const,
              minHeight: 24,
              paddingHorizontal: 6,
              fontWeight: p.role ? ("400" as const) : ("500" as const),
              color: p.role ? colors.muted : colors.text,
              fontSize: p.role ? 12 : 17,
              lineHeight: 24,
            },
          }
        : inputLook({
            multiline: p.multiline,
            style: p.multiline ? { minHeight: 84, maxHeight: 150 } : undefined,
          }))}
    />
  );
}

import { engineOptions, type Preset, type Directory } from "./detail-presets";
export function EngineSettings(p: { chat: ChatProps; disabled: boolean }) {
  const { t, api } = p.chat;
  const presets = signal<Directory | undefined>(undefined),
    error = signal(""),
    loading = signal(false);
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  async function load() {
    if (loading()) return;
    error.set("");
    loading.set(true);
    try {
      const result = await api.call<Directory | Preset[]>("presets", {});
      if (!closed) presets.set(Array.isArray(result) ? { presets: result } : result);
    } catch (e) {
      if (!closed) {
        error.set(String(e));
      }
    } finally {
      if (!closed) loading.set(false);
    }
  }
  void load();
  const options = engineOptions(t, p.chat.team.codeModeAvailable === true);
  const current = () =>
    options.presetState(p.chat.target.agentPreset, presets(), presets()?.dsBotDefault);
  async function save(patch: Record<string, string | null>) {
    if (closed || p.disabled || p.chat.readOnly) return false;
    await api.update(p.chat.target, patch);
    if (!closed) p.chat.refresh();
    return true;
  }
  return (
    <View style={{ gap: 20 }}>
      <View style={{ gap: 6 }}>
        <Note text={t("Agent 预设", "Agent preset")} />
        <ConversationSelector
          kind="preset"
          testID="bot-agent-preset"
          zh={t("zh", "en") === "zh"}
          label={current().name}
          disabled={p.disabled}
          loading={loading()}
          error={error()}
          retry={load}
          onOpen={load}
          value={p.chat.target.agentPreset ?? ""}
          options={
            presets()
              ? options
                  .presetRows(p.chat.target.agentPreset, presets(), presets()?.dsBotDefault)
                  .map((row) => ({
                    id: row.id ?? "",
                    label: row.name,
                    disabled: row.disabled,
                    description: row.description,
                  }))
              : []
          }
          select={(id) => {
            const next = options.presetUpdate(id, p.chat.target.agentPreset);
            return next === undefined || save({ agentPreset: next });
          }}
        />
        <If
          when={
            !loading() &&
            !error() &&
            !!options.presetHint(p.chat.target, presets(), error(), presets()?.dsBotDefault)
          }
        >
          <Note
            text={
              options.presetHint(p.chat.target, presets(), error(), presets()?.dsBotDefault) ?? ""
            }
          />
        </If>
      </View>
      <If when={!teamRouting(p.chat.team) && p.chat.team.codeModeAvailable !== false}>
        <View style={{ gap: 6 }}>
          <Note text={t("代码模式", "Code mode")} />
          <ConversationSelector
            kind="preset"
            testID="bot-code-mode"
            zh={t("zh", "en") === "zh"}
            label={
              options.code.find((row) => row.value === (p.chat.target.codeMode ?? ""))?.title ??
              t("默认", "Default")
            }
            disabled={p.disabled}
            value={p.chat.target.codeMode ?? ""}
            options={options.code.map((row) => ({
              id: row.value,
              label: row.title,
              description: row.hint,
            }))}
            select={(id) => id === (p.chat.target.codeMode ?? "") || save({ codeMode: id || null })}
          />
          <Note text={options.codeModeHint(p.chat.target.codeMode)} />
        </View>
      </If>
    </View>
  );
}

// details-drawer.js: name until pressed, and expandable, editable About.
export function About(p: InlineProps & { chat: ChatProps; settings: boolean }) {
  const editing = signal(false),
    open = signal(false);
  const long = () => p.value.split("\n").length > 5 || p.value.length > 240;
  const field = () => p.settings || (!p.disabled && (editing() || !p.value));
  const t = drawerCopy(p.chat.t);
  return (
    <If
      when={field()}
      else={
        <View style={{ gap: 6 }}>
          <NativeButton
            disabled={p.disabled}
            accessibilityLabel={p.label}
            onPress={() => editing.set(true)}
          >
            <Text
              style={{
                fontSize: 13,
                lineHeight: 20,
                color: colors.text,
                numberOfLines: open() ? undefined : 5,
              }}
            >
              {p.value}
            </Text>
          </NativeButton>
          <If when={long()}>
            <Button
              variant="ghost"
              label={open() ? t("Show less") : t("Show more")}
              onPress={() => open.set(!open())}
            />
          </If>
        </View>
      }
    >
      <InlineText
        id={p.id}
        label={p.label}
        placeholder={p.placeholder}
        value={p.value}
        disabled={p.disabled}
        save={p.save}
        max={p.max}
        multiline
        autoFocus={editing()}
        done={() => editing.set(false)}
      />
    </If>
  );
}
export function Privacy(p: {
  chat: ChatProps;
  disabled: boolean;
  update: (patch: { private: boolean }) => void;
}) {
  const t = drawerCopy(p.chat.t);
  function privacy() {
    const bot = p.chat.target,
      roster = p.chat.team,
      isMainBot = bot.main;
    const inGroup = (roster.rooms ?? []).some((room) => room.members?.includes(bot.id));
    const privateHint = t(
      "Other Bots cannot read its folder, memory or chats, and you approve what it shares with them.",
    );
    const privacyHint =
      bot.private === true
        ? privateHint
        : isMainBot
          ? t("A Main Bot cannot be private.")
          : inGroup
            ? t("Leave its group chats before making it private.")
            : !bot.workDir
              ? t("Choose a working folder of its own first.")
              : bot.extraDirs?.length
                ? t("Remove its extra folders first.")
                : privateHint;
    return {
      privacyHint,
      disabled: !bot.private && (!!isMainBot || inGroup || !bot.workDir || !!bot.extraDirs?.length),
    };
  }
  return (
    <View style={{ gap: 6 }}>
      <Flag
        label={p.chat.t("私有", "Private")}
        value={!!p.chat.target.private}
        disabled={p.disabled || privacy().disabled}
        change={(value) => p.update({ private: value })}
      />
      <Note text={privacy().privacyHint} />
    </View>
  );
}
