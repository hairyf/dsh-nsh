import { View } from "nsh";
import type { SlotComponent } from "../../../../client/inject/slots";
import { Line, Press, Section, type Surface } from "../../../../client/tui/side-panel/surface";
import type { TeamController } from "../shared/controller";
import type { TuiPluginAdapter } from "../../../../client/inject/tui-types";
import { team } from "../meta";

export function teamOverlay(s: TeamController): TuiPluginAdapter {
  return {
    meta: team,
    mountPoints: ["tui.side-panel"],
    overlay: {
      id: "plugin:team",
      choices: (_store, close) => [
        { label: s.t("取消", "Cancel"), run: close },
        {
          label: s.t(
            "确认关闭智能体团队协作？将停止共享任务工具，可能增加 token 用量。",
            "Disable agent teamwork? Shared task tools stop and token costs may increase.",
          ),
          run: () => {
            close();
            void s.change(false, true);
          },
        },
      ],
    },
  };
}

export const TeamSection: SlotComponent = (p) => {
  const ctx = p.surface as Surface;
  const s = p.state as TeamController;
  return (
    <If when={s.available() && !!s.active()}>
      <View>
        <Section ctx={ctx} title={s.title()} />
        <Press
          ctx={ctx}
          text={s.enabled() ? ctx.t("Disable team", "停用团队") : ctx.t("Enable team", "启用团队")}
          run={() => void s.change(!s.enabled())}
        />
        <If when={s.busy()}>
          <Line dim text={ctx.t("Saving…", "保存中…")} />
        </If>
        <If when={!!s.warning()}>
          <Line wrap text={s.warning()} />
        </If>
        <If when={s.enabled()}>
          <Each of={s.live().members} key={(m) => m.id}>
            {(m) => <Line text={[m().name, m().role, m().status].join(" · ")} />}
          </Each>
          <Each of={s.tasks()} key={(task) => task.id}>
            {(task) => (
              <Line
                wrap
                text={[
                  s.status(task()),
                  task().title,
                  task().assignee || ctx.t("Unowned", "未分配"),
                  task().description,
                  task().conflictWarning,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            )}
          </Each>
          <If when={!!s.live().failure}>
            <Line wrap text={s.live().failure!} />
          </If>
          <Each of={s.live().messages} key={(msg) => msg.id}>
            {(msg) => <Line dim wrap text={msg().from + " → " + msg().to + ": " + msg().content} />}
          </Each>
        </If>
      </View>
    </If>
  );
};
