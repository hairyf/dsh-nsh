import { viewport as windowSize } from "../../../../../client/components/native/zoom";
import { cleanup, keymap, platform, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { BackHandler } from "nsh/mobile";
import { Actions, Page } from "../../../../../client/app/pages/layout";
import { Button, colors, inputLook } from "../../../../../client/components/gallery-ui";
import {
  createPayload,
  freshName,
  nameError,
  startModel,
  type Engine,
  type Workspace,
} from "../../shared/creation";
import { IconButton, errorStyle, label, reason, row, section } from "./create-ui";
import { CharacterPicker, randomLook } from "./create-look";
import { EnginePicker, agentImage } from "./create-engine";
import { WorkingFolder } from "./create-folder";
import type { Routing } from "../../shared/api";
import type { CreationProps } from "./create-ui";

// create-bot.js: draft only. A return to the recipient list discards this form,
// but not the recipients or message that own it.
export function CreateBot(p: CreationProps) {
  const { t } = p;
  const name = signal(p.initialName ?? ""),
    role = signal(""),
    instructions = signal("");
  const look = signal(randomLook()),
    image = signal(""),
    ownLook = signal(false);
  const workspace = signal<Workspace>({ workDir: "", extraDirs: [] });
  const routing = signal<Routing>({});
  const model = signal<Engine>({ model: startModel(p.team) }),
    agent = signal<Engine>({ model: "" });
  const local = signal(false),
    preset = signal<string | null | undefined>(undefined);
  const busy = signal(false),
    error = signal("");
  const fallback = () => freshName(p.team, t("新 Bot", "New Bot"));
  const finalName = () => name().trim() || fallback();
  const problem = () => nameError(p.team, finalName(), t);
  const chosen = () => (local() ? agent() : model());
  const picture = () => image() || (local() && !ownLook() ? agentImage(agent().model) : undefined);
  const disabled = () => busy() || !!p.team.readOnly;
  const blocked = () => disabled() || !!problem() || (local() && !chosen().model);
  const back = () => {
    if (!busy()) (p.back ?? p.cancel)();
  };
  // Page navigation, not a modal layer: native pickers retain Escape priority.
  cleanup(keymap.bind("escape", back, { when: "always" }));
  if (platform.os === "android")
    cleanup(
      BackHandler.on("press", () => {
        back();
        return true;
      }),
    );
  const compact = () => windowSize().width < 640;
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  async function create() {
    if (closed || blocked()) return;
    error.set("");
    busy.set(true);
    try {
      const bot = await p.api.createDraft(
        createPayload({
          name: finalName(),
          look: look(),
          image: image(),
          ownLook: ownLook(),
          ...chosen(),
          ...routing(),
          defaultWorkMode: p.team.prefs?.defaultWorkMode,
          brief: p.brief,
          role: role(),
          instructions: instructions(),
          ...workspace(),
          agentPreset: local() ? undefined : preset(),
          sectionId: p.sectionId,
        }),
      );
      if (!bot?.id) throw Error(t("未返回会话 ID", "Missing chat ID"));
      if (!closed) p.created("bot:" + bot.id);
    } catch (e) {
      if (!closed) {
        error.set(reason(e));
        busy.set(false);
      }
    }
  }
  return (
    <View testID="bot-create-page" style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      <Page
        id="bot-create"
        compact={compact()}
        title={t("创建 Bot", "Create Bot")}
        actions={
          <Actions>
            <If when={!!p.back}>
              <IconButton
                id="bot-create-back"
                icon="ChevronLeft"
                label={t("返回新对话", "Back to new chat")}
                disabled={busy()}
                onPress={back}
              />
            </If>
            <IconButton
              id="bot-create-close"
              icon="Close"
              label={t("关闭", "Close")}
              disabled={busy()}
              onPress={p.cancel}
            />
          </Actions>
        }
      >
        <View style={{ width: "100%", maxWidth: 440, alignSelf: "center", gap: 16 }}>
          <CharacterPicker
            t={t}
            api={p.api}
            name={finalName()}
            look={look()}
            photo={image()}
            preview={picture()}
            disabled={disabled()}
            change={(next) => {
              look.set(next);
              image.set("");
              ownLook.set(true);
            }}
            image={(v) => image.set(v)}
            error={(v) => error.set(v)}
          />
          <View style={section()}>
            <View style={{ flexDirection: "row", gap: 12 }}>
              <View style={{ gap: 6, minWidth: 0, flex: 1 }}>
                <Text style={label()}>{t("名字", "Name")}</Text>
                <Input
                  testID="bot-name"
                  maxLength={40}
                  accessibilityLabel={t("名字", "Name")}
                  value={name()}
                  placeholder={fallback()}
                  {...inputLook({ invalid: () => !!problem() })}
                  disabled={disabled()}
                  onChange={(e) => name.set(e.value)}
                  onSubmit={create}
                />
                <If when={!!problem()}>
                  <Text role="alert" style={errorStyle()}>
                    {problem()}
                  </Text>
                </If>
              </View>
              <View style={{ gap: 6, minWidth: 0, flex: 1 }}>
                <Text style={label()}>{t("标签", "Label")}</Text>
                <Input
                  testID="bot-role"
                  maxLength={24}
                  accessibilityLabel={t("标签", "Label")}
                  value={role()}
                  placeholder={t("研究、行政…", "Research, admin…")}
                  {...inputLook()}
                  disabled={disabled()}
                  onChange={(e) => role.set(e.value)}
                  onSubmit={create}
                />
              </View>
            </View>
            <View style={{ gap: 6 }}>
              <Text style={label()}>{t("说明", "Instructions")}</Text>
              <Input
                testID="bot-instructions"
                multiline
                accessibilityLabel={t("说明", "Instructions")}
                value={instructions()}
                onChange={(e) => instructions.set(e.value)}
                placeholder={t("这个 Bot 负责什么…", "What this Bot is responsible for…")}
                {...inputLook({ multiline: true, style: { minHeight: 76, lineHeight: 19 } })}
                disabled={disabled()}
              />
            </View>
            <View style={{ gap: 6 }}>
              <Text style={label()}>{t("工作文件夹", "Working folder")}</Text>
              <WorkingFolder
                api={p.api}
                t={t}
                value={workspace()}
                disabled={disabled()}
                commit={(v) => workspace.set(v)}
              />
            </View>
          </View>
          <EnginePicker
            team={p.team}
            api={p.api}
            t={t}
            refresh={p.refresh}
            disabled={disabled()}
            local={local()}
            mode={(v) => local.set(v)}
            chosen={chosen()}
            routing={routing()}
            updateRouting={(patch) => routing.set({ ...routing(), ...patch })}
            pick={(v) => (local() ? agent : model).set(v)}
            preset={preset()}
            setPreset={(v) => preset.set(v)}
          />
        </View>
      </Page>
      <View
        style={{
          paddingVertical: 12,
          paddingHorizontal: compact() ? 16 : 24,
          width: "100%",
          maxWidth: 804,
          alignSelf: "center",
          gap: 8,
          borderTopWidth: 1,
          borderColor: colors.border,
        }}
      >
        <If when={!!error()}>
          <Text role="alert" style={errorStyle()}>
            {error()}
          </Text>
        </If>
        <View style={{ ...row, justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
          <Button
            testID="bot-create-cancel"
            variant="secondary"
            label={t("取消", "Cancel")}
            disabled={busy()}
            onPress={back}
          />
          <Button
            testID="bot-create-submit"
            label={busy() ? t("创建中…", "Creating…") : t("创建", "Create")}
            disabled={blocked()}
            onPress={create}
          />
        </View>
      </View>
    </View>
  );
}
