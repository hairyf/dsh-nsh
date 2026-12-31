import { cleanup, signal } from "nsh";
import { Button, Card } from "../../../../../client/components/gallery-ui";
import {
  Actions,
  Note,
  Page,
  SettingsRow,
  translator,
} from "../../../../../client/app/pages/layout";
import { Choice, Flag } from "../../../../../client/app/features/providers/controls";
import { restChoices, teamRouting } from "../../shared/worker";
import { WorkerSettings } from "./workers";
import { intentSettings } from "../intent";
import { liveSettings } from "../live";
import { newsSettings } from "../news";
import type {
  PluginSettingsPageProps,
  PluginSettingsSection,
} from "../../../../../client/inject/app-types";
import { botApi, type Team } from "../../shared/api";
import type { Translate } from "../contracts";
import { Models } from "../selectors/bot-selectors";
import { WorkingFolder } from "../creation/create-folder";

type Section = "workspace" | "models" | "memory";

export function dsBotSettings(t: Translate): readonly PluginSettingsSection[] {
  function section(
    id: Section,
    icon: PluginSettingsSection["icon"],
    title: string,
    detail: string,
    keywords: string,
  ): PluginSettingsSection {
    return {
      id,
      icon,
      title,
      detail,
      keywords,
      render: (props) => <TeamPage {...props} section={id} title={title} />,
    };
  }
  return [
    section(
      "workspace",
      "folder",
      t("工作区", "Workspace"),
      t("团队工作文件夹", "Team working folder"),
      "目录 路径 directory path",
    ),
    section(
      "models",
      "controls",
      t("模型", "Models"),
      t("默认模型、工作模式与执行模型", "Default model, work mode and Workers"),
      "模型 model default 默认 工作 路由 router worker",
    ),
    section(
      "memory",
      "layers",
      t("记忆与学习", "Memory and learning"),
      t("自动回忆、记忆回顾与学习", "Auto recall, memory review and learning"),
      "回忆 memory review learning rest hours 休息 对话段",
    ),
    ...liveSettings(t),
    ...intentSettings(t),
    ...newsSettings(t),
  ];
}

function TeamPage(p: PluginSettingsPageProps & { section: Section; title: string }) {
  const t = translator(p.store);
  const api = botApi(p.store);
  const team = signal<Team | undefined>(undefined);
  const pending = signal(false);
  const hours = () => team()?.prefs?.restHours ?? 8;
  const error = signal("");
  const blocked = () => pending() || !team() || !!team()?.readOnly;
  let active = true;
  let revision = 0;
  cleanup(() => {
    active = false;
  });

  async function refresh() {
    const ticket = ++revision;
    error.set("");
    try {
      const next = await api.state(team());
      if (active && revision === ticket) team.set(next);
    } catch (e) {
      if (active && revision === ticket) error.set(e instanceof Error ? e.message : String(e));
    }
  }
  void refresh();

  async function save(write: () => Promise<unknown>, selector = false) {
    if (!active || blocked()) return false;
    pending.set(true);
    ++revision;
    error.set("");
    try {
      await write();
      if (active) await refresh();
      return active;
    } catch (e) {
      if (selector) throw e;
      if (active) error.set(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      if (active) pending.set(false);
    }
  }
  const flags = [
    {
      key: "memoryAutoRecall",
      label: t("自动回忆", "Auto recall"),
      detail: t("在对话中自动查找相关记忆。", "Look up relevant memories during chats."),
    },
    {
      key: "memoryReview",
      label: t("记忆回顾", "Memory review"),
      detail: t(
        "自动回顾并整理已保存的记忆。",
        "Automatically review and organize saved memories.",
      ),
    },
    {
      key: "learning",
      label: t("学习", "Learning"),
      detail: t("从已完成的任务中总结经验。", "Learn from completed tasks."),
    },
  ] as const;
  return (
    <Page id={`ds-bot-${p.section}`} compact={p.compact} title={p.title}>
      <If when={!!error()}>
        <Actions>
          <Note
            error
            text={
              team() ? error() : `${t("团队数据暂不可用", "Team data unavailable")}: ${error()}`
            }
          />
          <Button
            label={t("重试", "Retry")}
            variant="secondary"
            testID="bot-team-retry"
            onPress={refresh}
          />
        </Actions>
      </If>
      <If when={!team() && !error()}>
        <Note text={t("加载中…", "Loading…")} />
      </If>
      <If when={!!team()}>
        <If when={team()?.readOnly}>
          <Note text={t("当前团队为只读", "This team is read-only")} />
        </If>
        <Card flush>
          <If when={p.section === "workspace"}>
            <SettingsRow
              first
              label={t("团队工作区", "Team workspace")}
              detail={
                team()?.workspace ||
                t("团队共用的工作文件夹。", "Shared working folder for this team.")
              }
            >
              <WorkingFolder
                testID="bot-workspace"
                kind="team"
                api={api}
                t={t}
                value={{ workDir: team()?.workspace ?? "", extraDirs: [] }}
                disabled={blocked()}
                commit={({ workDir }) => save(() => api.workspace(workDir), true)}
              />
            </SettingsRow>
          </If>
          <If when={p.section === "models"}>
            <SettingsRow
              first
              label={t("新机器人的默认模型", "Default model for new Bots")}
              detail={t(
                "创建机器人时可单独选择其他模型。",
                "You can choose a different model when creating a Bot.",
              )}
            >
              <Models
                settings
                inherit
                team={team()!}
                api={api}
                t={t}
                refresh={refresh}
                value={team()?.prefs?.defaultBotModel ?? ""}
                pick={(defaultBotModel) => save(() => api.prefs({ defaultBotModel }), true)}
                disabled={blocked()}
              />
            </SettingsRow>
            <If when={teamRouting(team()!)}>
              <WorkerSettings
                team={team()!}
                api={api}
                t={t}
                disabled={blocked()}
                refresh={refresh}
                save={save}
              />
            </If>
          </If>
          <If when={p.section === "memory"}>
            <Each of={[...flags]} key={(flag) => flag.key}>
              {(flag, index) => (
                <SettingsRow
                  inline
                  first={index() === 0}
                  label={flag().label}
                  detail={flag().detail}
                >
                  <Flag
                    hideLabel
                    disabled={blocked()}
                    value={team()?.prefs?.[flag().key] !== false}
                    label={flag().label}
                    change={(value) => save(() => api.prefs({ [flag().key]: value }))}
                  />
                </SettingsRow>
              )}
            </Each>
            <If when={teamRouting(team()!)}>
              <SettingsRow
                label={t("休息后开启新对话段（小时）", "New part after a break (hours)")}
              >
                <Choice
                  settings
                  label={t("休息时长", "Rest hours")}
                  items={restChoices(hours()).map((value) => ({
                    value: String(value),
                    title: value === 0 ? t("关闭", "Off") : String(value),
                  }))}
                  value={String(hours())}
                  disabled={blocked()}
                  change={(value) => save(() => api.prefs({ restHours: Number(value) }))}
                />
              </SettingsRow>
            </If>
          </If>
        </Card>
      </If>
    </Page>
  );
}
