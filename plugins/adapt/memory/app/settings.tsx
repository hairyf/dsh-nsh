import { computed, signal, View } from "nsh";
import { Button, Card } from "../../../../client/components/gallery-ui";
import { getActiveAppPlugins } from "../../../../client/inject/app";
import type { PluginSettingsPageProps } from "../../../../client/inject/app-types";
import type { AuxiliaryCatalog } from "../../../../client/shared/auxiliary-models";
import { Actions, Entry, Note, Page, SettingsRow } from "../../../../client/app/pages/layout";
import { ConversationSelector } from "../../../../client/app/ui/palette";
import { Choice, Flag } from "../../../../client/app/features/providers/controls";
import { memoryApi, memoryController, type Options, type Policy } from "../controller";
import { DataDialog } from "./dialogs";

export function MemorySettings(p: PluginSettingsPageProps) {
  const { store } = p;
  const { t, request, current } = memoryApi(store);
  const options = signal<Options | undefined>(undefined);
  const catalog = signal<AuxiliaryCatalog | undefined>(undefined);
  const busy = signal(false);
  const loading = signal(false);
  const error = signal("");
  const modelError = signal("");
  const dialog = signal<"analyze" | "clear" | undefined>(undefined);
  const policy = () => options()!.policy;
  const contributions = computed(() =>
    getActiveAppPlugins(store, "app.settings").filter((adapter) => adapter.settingsContent?.memory),
  );
  async function load() {
    busy.set(true);
    error.set("");
    try {
      const response = await request<Options>({ action: "settings" });
      if (response?.policy) options.set(response);
      else throw Error(t("记忆服务暂不可用", "Memory service unavailable"));
    } catch (e) {
      if (current()) error.set(e instanceof Error ? e.message : String(e));
    } finally {
      if (current()) busy.set(false);
    }
  }
  async function models() {
    if (loading()) return;
    loading.set(true);
    modelError.set("");
    try {
      const result = await store.requestAsync<AuxiliaryCatalog>("dsh/rpc", {
        method: "models/catalog",
        args: {},
      });
      if (current()) catalog.set(result);
    } catch (e) {
      if (current()) modelError.set(e instanceof Error ? e.message : String(e));
    } finally {
      if (current()) loading.set(false);
    }
  }
  async function save(change: Partial<Policy>, selector = false) {
    if (busy()) return false;
    busy.set(true);
    error.set("");
    try {
      const next = await request<Policy>({ action: "policy", change });
      options.set({ ...options()!, policy: next });
      return true;
    } catch (e) {
      if (selector) throw e;
      if (current()) error.set(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      if (current()) busy.set(false);
    }
  }
  void load();
  function Toggle(props: {
    field: "capture" | "recall" | "review" | "learning";
    label: string;
    detail: string;
    first?: boolean;
  }) {
    return (
      <SettingsRow inline first={props.first} label={props.label} detail={props.detail}>
        <Flag
          hideLabel
          label={props.label}
          value={policy()[props.field]}
          disabled={busy()}
          change={(value) => void save({ [props.field]: value })}
        />
      </SettingsRow>
    );
  }
  function Model(props: { embedding?: boolean }) {
    const title = () =>
      props.embedding
        ? t("向量化模型", "Embedding model")
        : t("记忆分析模型", "Memory analysis model");
    const value = () => {
      const { analysis, embedding } = policy();
      if (props.embedding) return embedding;
      return analysis ? JSON.stringify([analysis.provider, analysis.model]) : "";
    };
    const choices = computed(() => {
      const fallback = props.embedding
        ? t("仅关键词搜索", "Keyword search only")
        : t("默认辅助模型", "Default auxiliary model");
      const embeddings = options()!.embeddings;
      const items = props.embedding
        ? embeddings.map((item) => ({ id: item.id, label: item.name, rootChoice: true }))
        : (catalog()?.groups ?? []).flatMap((group) =>
            group.models
              .filter(
                (model) =>
                  !embeddings.some((entry) => entry.id === JSON.stringify([group.id, model.id])),
              )
              .map((model) => ({
                id: JSON.stringify([group.id, model.id]),
                label: model.name || model.id,
                provider: group.id,
                providerName: group.name,
                modelId: model.id,
                keywords: [model.id, group.name],
              })),
          );
      return [{ id: "", label: fallback, rootChoice: true }, ...items];
    });
    const label = () =>
      choices().find((row) => row.id === value())?.label ||
      (props.embedding ? t("模型不可用", "Model unavailable") : policy().analysis?.model) ||
      title();
    return (
      <SettingsRow first={!props.embedding} label={title()}>
        <ConversationSelector
          settings
          kind="model"
          testID={props.embedding ? "memory-embedding" : "memory-model"}
          zh={store.settings().lang === "zh-CN"}
          accessibilityLabel={title()}
          label={label()}
          options={choices()}
          value={value()}
          disabled={busy()}
          loading={!props.embedding && loading()}
          error={props.embedding ? undefined : modelError()}
          retry={models}
          onOpen={() => {
            if (!props.embedding) void models();
          }}
          select={(id) => {
            if (props.embedding) return save({ embedding: id }, true);
            if (!id) return save({ analysis: null }, true);
            const [provider, model] = JSON.parse(id);
            return save({ analysis: { provider, model } }, true);
          }}
        />
      </SettingsRow>
    );
  }
  function Manage() {
    const c = memoryController(store);
    return (
      <DataDialog c={c} picker clear={dialog() === "clear"} close={() => dialog.set(undefined)} />
    );
  }
  return (
    <Page id="memory-learning" title={t("记忆与学习", "Memory and learning")} compact={p.compact}>
      <If when={!!error()}>
        <Actions>
          <Note error text={error()} />
          <Button variant="secondary" label={t("重试", "Retry")} onPress={load} />
        </Actions>
      </If>
      <If when={!options() && busy()}>
        <Note text={t("加载中…", "Loading…")} />
      </If>
      <If when={!!options()}>
        <Card title={t("记忆", "Memory")} flush>
          <Toggle
            first
            field="capture"
            label={t("自动记忆", "Automatic memory")}
            detail={t(
              "从对话中提取有价值的信息。",
              "Extract useful information from conversations.",
            )}
          />
          <Toggle
            field="recall"
            label={t("自动回忆", "Auto recall")}
            detail={t(
              "在经典模式对话中检索相关记忆。",
              "Retrieve relevant memories in classic chats.",
            )}
          />
          <Toggle
            field="review"
            label={t("记忆回顾", "Memory review")}
            detail={t(
              "每天整理、合并和更新已有记忆。",
              "Organize, merge and update memories daily.",
            )}
          />
        </Card>
        <Card title={t("学习", "Learning")} flush>
          <Toggle
            first
            field="learning"
            label={t("任务学习", "Task learning")}
            detail={t(
              "从已完成的任务中总结可复用的经验。",
              "Learn reusable guidance from completed tasks.",
            )}
          />
          <SettingsRow
            label={t("自进化规则", "Self-evolution rules")}
            detail={t("控制 AI 总结出的规则何时生效。", "Choose when new AI rules take effect.")}
          >
            <Choice
              settings
              label={t("规则生效方式", "Rule activation")}
              disabled={busy()}
              items={[
                { value: "review", title: t("审核后生效", "After approval") },
                { value: "auto", title: t("自动生效", "Automatically") },
              ]}
              value={policy().approval ? "review" : "auto"}
              change={(value) => void save({ approval: value === "review" })}
            />
          </SettingsRow>
        </Card>
        <Card title={t("模型", "Models")} flush>
          <Model />
          <Model embedding />
        </Card>
      </If>
      <Each of={contributions()} key={(adapter) => adapter.meta.id}>
        {(adapter) => {
          const Content = adapter().settingsContent!.memory;
          return (
            <View testID={"memory-settings-" + adapter().meta.id}>
              <Content {...p} />
            </View>
          );
        }}
      </Each>
      <Card title={t("数据管理", "Data management")} flush>
        <Entry
          icon="bulb"
          title={t("管理记忆", "Manage memories")}
          testID="memory-manage"
          onPress={() => p.navigate("plugin:memory")}
        />
        <Entry
          icon="clock"
          title={t("分析历史会话", "Analyze past chats")}
          testID="memory-history"
          onPress={() => dialog.set("analyze")}
        />
        <Entry
          icon="trash"
          title={t("清空记忆", "Clear memories")}
          testID="memory-clear"
          onPress={() => dialog.set("clear")}
        />
      </Card>
      <If when={!!dialog()}>
        <Manage />
      </If>
    </Page>
  );
}
