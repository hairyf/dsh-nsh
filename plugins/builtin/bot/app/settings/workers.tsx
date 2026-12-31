// Adapted from DS Bot a6b1ddc client/worker-settings.js (Apache-2.0).
import { cleanup, linkedSignal, signal, View } from "nsh";
import { Input } from "nsh/base";
import { Actions, Note, SettingsRow } from "../../../../../client/app/pages/layout";
import { Button, Segmented, inputLook } from "../../../../../client/components/gallery-ui";
import { workerLabel, type Mode, type ModeResult, type WorkerProfile } from "../../shared/worker";
import type { CreationContext } from "../creation/create-ui";
import { botEngineOf } from "../selectors/selector-data";
import { Models, Thinking } from "../selectors/bot-selectors";

type Settings = CreationContext & {
  save: (write: () => Promise<unknown>, selector?: boolean) => Promise<boolean>;
};

function DefaultMode(p: Settings) {
  const { t, api } = p;
  const result = signal<ModeResult | undefined>(undefined);
  const current = () => p.team.prefs?.defaultWorkMode ?? "direct";
  const pending = linkedSignal<{ mode: Mode; changeDefault: boolean } | null>(() => {
    current();
    return null;
  });
  const count = (mode: Mode) =>
    p.team.bots.filter(
      (bot) =>
        !botEngineOf(bot) &&
        (mode !== "router" || (bot.model ?? bot.appliedModel)) &&
        (bot.workMode ?? "direct") !== mode,
    ).length;
  const total = () => count(pending()?.mode ?? current());
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  async function apply(mode: Mode, changeDefault: boolean, existing: boolean) {
    if (p.disabled || closed) return;
    await p.save(async () => {
      if (changeDefault) await api.prefs({ defaultWorkMode: mode });
      if (closed) return;
      if (existing && count(mode)) {
        if (changeDefault) pending.set({ mode, changeDefault: false });
        try {
          const response = await api.setAllWorkMode(mode);
          if (closed) return;
          result.set(response);
        } catch (error) {
          if (!closed) await p.refresh();
          throw error;
        }
      }
      if (!closed) pending.set(null);
    });
  }
  function pick(mode: Mode) {
    if (p.disabled) return;
    result.set(undefined);
    if (mode === current()) pending.set(null);
    else if (count(mode)) pending.set({ mode, changeDefault: true });
    else void apply(mode, true, false);
  }
  return (
    <>
      <SettingsRow label={t("工作模式", "Work mode")}>
        <Segmented
          fill
          options={[
            { value: "direct", label: t("直接执行", "Work directly") },
            { value: "router", label: t("路由模式", "Router") },
          ]}
          value={pending()?.mode ?? current()}
          onChange={pick}
        />
      </SettingsRow>
      <If
        when={!!pending()}
        else={
          <>
            <If when={!p.team.readOnly && total() > 0}>
              <SettingsRow
                label={t(
                  total() + " 个 Bot 的工作模式与默认值不同",
                  total() + " Bots use a different mode",
                )}
              >
                <Button
                  testID="bot-mode-apply"
                  size="small"
                  variant="secondary"
                  disabled={p.disabled}
                  label={t("应用到现有 Bot", "Apply to existing Bots")}
                  onPress={() => {
                    result.set(undefined);
                    pending.set({ mode: current(), changeDefault: false });
                  }}
                />
              </SettingsRow>
            </If>
            <If when={!!result()}>
              <View style={{ gap: 6, paddingHorizontal: 16 }}>
                <Note
                  text={
                    t(
                      "已切换 " + result()!.switched.length + " 个 Bot",
                      "Switched " + result()!.switched.length + " Bots",
                    ) +
                    (result()?.superseded
                      ? t("，后续操作已由更新的请求接管。", " before a newer change took over.")
                      : "")
                  }
                />
                <Each of={result()!.skipped}>
                  {(item) => (
                    <Note
                      error
                      text={t("已跳过 ", "Skipped ") + item().name + " · " + item().reason}
                    />
                  )}
                </Each>
              </View>
            </If>
          </>
        }
      >
        <View style={{ gap: 8, paddingHorizontal: 16, paddingBottom: 12 }}>
          <Note
            text={t(
              "切换将为 " + total() + " 个 Bot 开启新对话段。",
              "Switching starts a fresh part for " + total() + " Bots.",
            )}
          />
          <Actions>
            <Button
              size="small"
              variant="ghost"
              disabled={p.disabled}
              label={t("取消", "Cancel")}
              onPress={() => pending.set(null)}
            />
            <If when={pending()?.changeDefault}>
              <Button
                testID="bot-mode-new"
                size="small"
                variant="secondary"
                disabled={p.disabled}
                label={t("仅新 Bot", "New Bots only")}
                onPress={() => apply(pending()!.mode, true, false)}
              />
            </If>
            <If when={total() > 0}>
              <Button
                testID="bot-mode-switch"
                size="small"
                disabled={p.disabled}
                label={t("切换 " + total() + " 个 Bot", "Switch " + total() + " Bots")}
                onPress={() => apply(pending()!.mode, pending()!.changeDefault, true)}
              />
            </If>
          </Actions>
        </View>
      </If>
    </>
  );
}

function ProfileForm(p: Settings & { profile?: WorkerProfile; close: () => void }) {
  const { t, api } = p;
  const draft = signal<WorkerProfile>(
    p.profile ?? { id: "", name: "", model: "", description: "" },
  );
  const error = signal("");
  const update = (patch: Partial<WorkerProfile>) => {
    draft.set({ ...draft(), ...patch });
    error.set("");
  };
  async function submit(remove = false) {
    const id = draft().id.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id))
      return error.set(
        t(
          "标识须以字母或数字开头，只能含小写字母、数字、连字符和下划线。",
          "Use lowercase letters, digits, '-' or '_' and start with a letter or digit.",
        ),
      );
    if (!p.profile && p.team.prefs?.workerConfig?.profiles?.some((entry) => entry.id === id))
      return error.set(t("该标识已存在。", "A profile with that ID already exists."));
    if (!remove && !draft().model)
      return error.set(t("请选择模型或本地智能体。", "Choose a model or local agent."));
    const profile = {
      ...draft(),
      id,
      name: draft().name.trim() || id,
      description: draft().description.trim(),
    };
    const change = remove ? { remove: id } : p.profile ? { edit: profile } : { add: profile };
    if (await p.save(() => api.workerChange(change))) p.close();
  }
  return (
    <View style={{ gap: 8, padding: 16 }}>
      <Actions>
        <View style={{ flex: 1, minWidth: 100, gap: 6 }}>
          <Note text={t("名称", "Name")} />
          <Input
            {...inputLook()}
            testID="bot-profile-name"
            maxLength={48}
            value={draft().name}
            disabled={p.disabled}
            onChange={(e) => update({ name: e.value })}
          />
        </View>
        <View style={{ flex: 1, minWidth: 100, gap: 6 }}>
          <Note text={t("配置标识", "Profile ID")} />
          <Input
            {...inputLook()}
            testID="bot-profile-id"
            maxLength={32}
            value={draft().id}
            placeholder="coding"
            disabled={p.disabled || !!p.profile}
            onChange={(e) => update({ id: e.value })}
          />
        </View>
      </Actions>
      <Note text={t("模型", "Model")} />
      <Models
        {...p}
        allEngines
        testID="bot-profile-model"
        value={draft().model}
        pick={(model) => {
          if (model !== draft().model) update({ model, effort: undefined });
        }}
      />
      <If when={!!draft().model}>
        <Thinking
          {...p}
          model={draft().model}
          value={draft().effort ?? ""}
          pick={(effort) => update({ effort: effort || undefined })}
        />
      </If>
      <Note text={t("路由器应在什么情况下选择此配置？", "When should Router pick this profile?")} />
      <Input
        {...inputLook()}
        testID="bot-profile-description"
        maxLength={160}
        value={draft().description}
        disabled={p.disabled}
        onChange={(e) => update({ description: e.value })}
      />
      <If when={!!error()}>
        <Note text={error()} error />
      </If>
      <Actions>
        <If when={!!p.profile}>
          <Button
            variant="danger"
            testID="bot-profile-remove"
            size="small"
            disabled={p.disabled}
            label={t("移除", "Remove")}
            onPress={() => submit(true)}
          />
        </If>
        <Button
          variant="secondary"
          size="small"
          disabled={p.disabled}
          label={t("取消", "Cancel")}
          onPress={p.close}
        />
        <Button
          size="small"
          testID="bot-profile-save"
          disabled={p.disabled}
          label={t("保存", "Save")}
          onPress={() => submit()}
        />
      </Actions>
    </View>
  );
}

export function WorkerSettings(p: Settings) {
  const { t, api } = p;
  const editing = signal<string | null>(null);
  const config = () => p.team.prefs?.workerConfig;
  const model = () => config()?.defaultModel ?? "";
  const close = () => editing.set(null);
  return (
    <>
      <DefaultMode {...p} />
      <SettingsRow label={t("执行模型", "Worker model")}>
        <Models
          {...p}
          settings
          allEngines
          testID="bot-default-worker-model"
          inherit={t("跟随 Bot 的模型", "Same model as Bot")}
          value={model()}
          pick={(ref) => p.save(() => api.workerChange({ model: ref || null }), true)}
        />
      </SettingsRow>
      <If when={!!model()}>
        <SettingsRow label={t("思考等级", "Thinking level")}>
          <Thinking
            {...p}
            settings
            model={model()}
            value={config()?.defaultEffort ?? ""}
            pick={(effort) =>
              p.save(() => api.workerChange({ model: model(), effort: effort || null }), true)
            }
          />
        </SettingsRow>
      </If>
      <Each of={config()?.profiles ?? []} key={(profile) => profile.id}>
        {(profile) => (
          <If
            when={editing() === profile().id}
            else={
              <SettingsRow
                label={profile().name}
                detail={[
                  workerLabel(p.team, profile().model, profile().effort),
                  profile().description,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              >
                <If when={!p.team.readOnly}>
                  <Button
                    testID={"bot-profile-edit-" + profile().id}
                    size="small"
                    variant="secondary"
                    label={t("编辑", "Edit")}
                    disabled={p.disabled}
                    onPress={() => editing.set(profile().id)}
                  />
                </If>
              </SettingsRow>
            }
          >
            <ProfileForm {...p} profile={profile()} close={close} />
          </If>
        )}
      </Each>
      <If when={!p.team.readOnly}>
        <If
          when={editing() === ""}
          else={
            <View style={{ padding: 12 }}>
              <Button
                testID="bot-profile-add"
                variant="ghost"
                label={t("添加配置", "Add profile")}
                disabled={p.disabled}
                onPress={() => editing.set("")}
              />
            </View>
          }
        >
          <ProfileForm {...p} close={close} />
        </If>
      </If>
    </>
  );
}
