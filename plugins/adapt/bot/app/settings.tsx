import { cleanup, signal, Text, View } from "nsh";
import { Button, Card } from "../../../../client/components/gallery-ui";
import { Actions, Note, Page, translator } from "../../../../client/app/pages/layout";
import { body, row } from "../../../../client/app/features/workspace/parts";
import { Flag } from "../../../../client/app/features/providers/controls";
import type {
  PluginSettingsPageProps,
  PluginSettingsSection,
} from "../../../../client/inject/app-types";
import { botApi, type Team } from "../api";
import type { Translate } from "./contracts";
import { Models } from "./bot-selectors";
import { Folder } from "./folder";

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
      t("新机器人的默认模型", "Default model for new Bots"),
      "模型 model default 默认",
    ),
    section(
      "memory",
      "layers",
      t("记忆与学习", "Memory and learning"),
      t("自动回忆、记忆回顾与学习", "Auto recall, memory review and learning"),
      "回忆 memory review learning",
    ),
  ];
}

function TeamPage(p: PluginSettingsPageProps & { section: Section; title: string }) {
  const t = translator(p.store);
  const api = botApi(p.store);
  const team = signal<Team | undefined>(undefined);
  const pending = signal(false);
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
    if (blocked()) return false;
    pending.set(true);
    ++revision;
    error.set("");
    try {
      await write();
      if (active) await refresh();
      return true;
    } catch (e) {
      if (selector) throw e;
      if (active) error.set(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      if (active) pending.set(false);
    }
  }
  const flags = ["memoryAutoRecall", "memoryReview", "learning"] as const;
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
        <Card>
          <If when={p.section === "workspace"}>
            <Folder
              kind="team"
              api={api}
              t={t}
              current={team()?.workspace}
              disabled={blocked()}
              pick={(path) => save(() => api.workspace(path), true)}
            />
          </If>
          <If when={p.section === "models"}>
            <View style={{ ...row, flexWrap: "wrap" }}>
              <Text style={{ ...body(), flexGrow: 1, flexShrink: 1 }}>
                {t("新机器人的默认模型", "Default model for new Bots")}
              </Text>
              <View style={{ maxWidth: "100%", flexShrink: 1 }}>
                <Models
                  inherit
                  team={team()!}
                  api={api}
                  t={t}
                  refresh={refresh}
                  value={team()?.prefs?.defaultBotModel ?? ""}
                  pick={(defaultBotModel) => save(() => api.prefs({ defaultBotModel }), true)}
                  disabled={blocked()}
                />
              </View>
            </View>
          </If>
          <If when={p.section === "memory"}>
            <Each of={[...flags]} key={(key) => key}>
              {(key) => (
                <Flag
                  disabled={blocked()}
                  value={team()?.prefs?.[key()] !== false}
                  label={
                    key() === "learning"
                      ? t("学习", "Learning")
                      : key() === "memoryReview"
                        ? t("记忆回顾", "Memory review")
                        : t("自动回忆", "Auto recall")
                  }
                  change={(value) => save(() => api.prefs({ [key()]: value }))}
                />
              )}
            </Each>
          </If>
        </Card>
      </If>
    </Page>
  );
}
