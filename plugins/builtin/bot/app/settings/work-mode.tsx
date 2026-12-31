import { signal, View } from "nsh";
import { Actions, Note } from "../../../../../client/app/pages/layout";
import { Button, Segmented } from "../../../../../client/components/gallery-ui";
import type { Routing } from "../../shared/api";
import { teamRouting, workerLabel } from "../../shared/worker";
import { Models } from "../selectors/bot-selectors";
import type { CreationContext } from "../creation/create-ui";

type Mode = NonNullable<Routing["workMode"]>;

export function supportsRouting(team: CreationContext["team"]) {
  const version = team.releaseNotes?.current;
  if (!version)
    return (
      teamRouting(team) || !!team.prefs?.workerConfig || team.bots.some((bot) => !!bot.workMode)
    );
  const [major, minor] = version.split(".").map(Number);
  return major > 0 || minor >= 5;
}

export function WorkMode(
  p: CreationContext & {
    existing?: boolean;
    mode?: Mode;
    model?: string;
    pickMode: (mode: Mode) => void | Promise<void>;
    pickModel: (model: string) => void | Promise<void | boolean>;
  },
) {
  const { t } = p;
  const pending = signal<Mode | undefined>(undefined);
  const current = () => p.mode ?? "direct";
  const inherited = () => p.team.prefs?.workerConfig?.defaultModel;
  function select(mode: Mode) {
    if (p.disabled) return;
    if (p.existing) pending.set(mode === current() ? undefined : mode);
    else p.pickMode(mode);
  }
  async function confirm() {
    const mode = pending();
    if (!mode || mode === current() || p.disabled) return;
    await p.pickMode(mode);
    pending.set(undefined);
  }
  return (
    <View style={{ gap: 6 }}>
      <Note text={t("工作模式", "Work mode")} />
      <Segmented
        fill
        options={[
          { value: "direct", label: t("直接执行", "Work directly") },
          { value: "router", label: t("路由模式", "Router") },
        ]}
        value={pending() ?? current()}
        onChange={select}
      />
      <If when={!!pending() && pending() !== current()}>
        <Actions>
          <View style={{ flexGrow: 1, flexBasis: 120 }}>
            <Note
              text={
                pending() === "router"
                  ? t(
                      "将开启新对话段。工作会话执行任务时，你仍可继续聊天。",
                      "Starts a fresh part. The chat stays free while Worker Sessions do the work.",
                    )
                  : t(
                      "将开启新对话段，Bot 恢复在聊天中直接执行任务。",
                      "Starts a fresh part. The Bot does the work in the chat again.",
                    )
              }
            />
          </View>
          <Actions>
            <Button
              size="small"
              variant="secondary"
              testID="bot-work-mode-cancel"
              label={t("取消", "Cancel")}
              disabled={p.disabled}
              onPress={() => pending.set(undefined)}
            />
            <Button
              size="small"
              testID="bot-work-mode-confirm"
              label={t("确认", "Confirm")}
              disabled={p.disabled}
              onPress={confirm}
            />
          </Actions>
        </Actions>
      </If>
      <If when={current() === "router" && pending() !== "direct"}>
        <Note text={t("执行模型", "Worker model")} />
        <Models
          {...p}
          testID="bot-worker-model"
          allEngines
          inherit={
            inherited()
              ? workerLabel(p.team, inherited()!)
              : t("跟随 Bot 的模型", "Same model as Bot")
          }
          value={p.model ?? ""}
          pick={p.pickModel}
        />
      </If>
    </View>
  );
}
