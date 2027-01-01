import { computed, signal, Text, View } from "nsh";
import { Menu } from "nsh/base";
import { AbilityIcon } from "./ability-icons";
import { Button, colors, menuPopup, Press } from "../../../components/gallery-ui/index";
import { isOAuth } from "../../../shared/provider-auth";
import { providerPresets } from "../../../shared/provider-presets";
import type { ProviderModel } from "../../../shared/providers";
import type { DirectoryProvider } from "../../../inject/providers";
import { translator, type PageProps } from "../../pages/layout";
import { Action, Tool } from "../sessions/controls";
import { ProviderIcon } from "./brand";
import { Flag, row, Search } from "./controls";

interface Props extends Pick<PageProps, "store" | "compact"> {
  provider: DirectoryProvider;
  busy: boolean;
  discovering: boolean;
  error?: string;
  discover?: () => void;
  edit?: (model: ProviderModel | null) => void;
  save?: (models: ProviderModel[]) => void;
}

const types = [
  ["all", "全部", "All"],
  ["chat", "对话", "Chat"],
  ["image", "图片", "Image"],
  ["video", "视频", "Video"],
  ["tool", "工具", "Tool"],
  ["embedding", "向量化", "Embedding"],
  ["asr", "ASR", "ASR"],
  ["tts", "TTS", "TTS"],
  ["text2music", "音乐", "Music"],
  ["realtime", "实时对话", "Realtime"],
  ["decision", "决策", "Decision"],
] as const;
const abilities = [
  ["files", "Paperclip", "success", "文件", "Files"],
  ["imageOutput", "Image", "success", "图片输出", "Image output"],
  ["vision", "Eye", "success", "视觉", "Vision"],
  ["reasoning", "Brain", "info", "推理", "Reasoning"],
  ["video", "Video", "warning", "视频", "Video"],
  ["audio", "AudioLines", "warning", "音频", "Audio"],
  ["search", "Search", "neutral", "搜索", "Search"],
  ["functionCall", "Wrench", "info", "工具调用", "Tool calling"],
] as const;
const wrap = { ...row, flexWrap: "wrap" } as const;
const modelType = (m: ProviderModel) => String(m.type || "chat");
function context(n?: number) {
  if (!n || n < 0 || !Number.isFinite(n)) return "";
  if (n >= 1e6) return ` · ${Number((n / 1e6).toFixed(1))}M`;
  if (n >= 1e3) return ` · ${Number((n / 1e3).toFixed(1))}K`;
  return ` · ${n}`;
}

function ModelRow(p: { list: Props; model: ProviderModel }) {
  const t = translator(p.list.store);
  const label = () => p.model.name || p.model.id;
  const type = () => {
    const item = types.find(([key]) => key === modelType(p.model));
    return item ? t(item[1], item[2]) : modelType(p.model);
  };
  const active = () => {
    const flags = p.model.abilities as Record<string, unknown> | undefined;
    return abilities.filter(([key]) => flags?.[key] === true);
  };
  function toggle(enabled: boolean) {
    if (!p.list.busy)
      p.list.save?.(
        p.list.provider.models.map((m) => (m.id === p.model.id ? { ...m, enabled } : m)),
      );
  }
  return (
    <View
      style={{
        ...row,
        gap: p.list.compact ? 6 : 12,
        paddingHorizontal: p.list.compact ? 8 : 12,
        paddingVertical: 6,
        borderRadius: 10,
        borderWidth: 0.5,
        borderColor: colors.line,
      }}
    >
      <ProviderIcon
        id={p.list.provider.extension?.icon || p.list.provider.id}
        logo={p.list.provider.logo}
        name={p.list.provider.displayName || p.list.provider.id}
        model={p.model.id}
        size={20}
      />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ ...wrap, gap: p.list.compact ? 3 : 8 }}>
          <Text
            style={{
              maxWidth: "100%",
              numberOfLines: 1,
              fontSize: 13,
              fontWeight: "500",
              lineHeight: 20,
              color: colors.text,
            }}
          >
            {label()}
          </Text>
          <View
            style={{
              maxWidth: "100%",
              backgroundColor: colors.inset,
              paddingHorizontal: 6,
              paddingVertical: 2,
              borderRadius: 4,
            }}
          >
            <Text
              style={{
                numberOfLines: 1,
                fontFamily: "monospace",
                fontSize: 11,
                lineHeight: 16,
                color: colors.muted,
              }}
            >
              {p.model.id}
            </Text>
          </View>
        </View>
        <View style={wrap}>
          <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>
            {type() + context(p.model.contextWindow)}
          </Text>
          <If when={active().length > 0}>
            <View style={{ ...wrap, gap: 2, maxWidth: "100%" }}>
              <Each of={active()} key={(a) => a[0]}>
                {(a) => <AbilityIcon name={a()[1]} tone={a()[2]} label={t(a()[3], a()[4])} />}
              </Each>
            </View>
          </If>
        </View>
      </View>
      <If when={!p.model.readOnly && !isOAuth(p.list.provider.id) && !!p.list.edit}>
        <Tool
          name="compose"
          label={t("编辑", "Edit")}
          testID={`model-edit-${p.model.id}`}
          onPress={() => {
            if (!p.list.busy) p.list.edit?.(p.model);
          }}
        />
      </If>
      <If when={!p.model.readOnly}>
        <Flag
          hideLabel
          label={label()}
          disabled={p.list.busy || !p.list.save}
          value={p.model.enabled !== false}
          change={toggle}
        />
      </If>
    </View>
  );
}

export function ModelList(p: Props) {
  const t = translator(p.store),
    tab = signal("all"),
    query = signal(""),
    expanded = signal(false);
  const confirm = signal<"reset" | "clear" | null>(null);
  const preset = computed(() =>
    p.provider.extension ? undefined : providerPresets.find((item) => item.id === p.provider.id),
  );
  const search = () => query().trim().toLowerCase();
  const hint = () => t("搜索模型…", "Search models…");
  const counts = computed(() => {
    const values: Record<string, number> = { all: p.provider.models.length };
    for (const m of p.provider.models) values[modelType(m)] = (values[modelType(m)] || 0) + 1;
    return values;
  });
  const current = () => (counts()[tab()] ? tab() : "all");
  const filtered = computed(() => {
    const needle = search(),
      selected = current();
    return p.provider.models.filter((m) =>
      needle
        ? m.id.toLowerCase().includes(needle) || m.name?.toLowerCase().includes(needle)
        : selected === "all" || modelType(m) === selected,
    );
  });
  const groups = computed(() => [
    { enabled: true, models: filtered().filter((m) => !m.readOnly && m.enabled !== false) },
    { enabled: false, models: filtered().filter((m) => !m.readOnly && m.enabled === false) },
    { enabled: undefined, models: filtered().filter((m) => m.readOnly) },
  ]);
  function apply() {
    if (p.busy || !confirm()) return;
    const models =
      confirm() === "clear"
        ? p.provider.models.filter((m) => m.source !== "remote")
        : (preset()?.models.slice() ?? []);
    confirm.set(null);
    p.save?.(models);
  }
  return (
    <View style={{ gap: 12 }}>
      <If when={confirm() !== null}>
        <View
          style={{
            ...wrap,
            borderRadius: 10,
            borderWidth: 0.5,
            borderColor: colors.border,
            paddingVertical: 8,
            paddingHorizontal: 12,
          }}
        >
          <Text
            style={{ flex: 1, minWidth: 130, color: colors.muted, fontSize: 12, lineHeight: 18 }}
          >
            {confirm() === "reset"
              ? t(
                  "确认重置当前模型的所有修改？重置后当前模型列表将会回到默认状态",
                  "Reset all changes? The model list will return to its default state.",
                )
              : t(
                  "确定清除所有从远程获取的模型？",
                  "Clear all models fetched from the remote endpoint?",
                )}
          </Text>
          <Button
            label={t("确定", "Done")}
            testID="model-confirm"
            size="small"
            variant="ghost"
            disabled={p.busy}
            onPress={apply}
          />
          <Button
            label={t("取消", "Cancel")}
            size="small"
            variant="ghost"
            disabled={p.busy}
            onPress={() => confirm.set(null)}
          />
        </View>
      </If>
      <View style={wrap}>
        <View style={{ ...row, minWidth: p.compact ? "100%" : 265, flex: 1 }}>
          <Text
            style={{ flex: 1, fontSize: 14, color: colors.text, lineHeight: 22, fontWeight: "500" }}
          >
            {t("模型列表", "Models")}
          </Text>
          <View style={{ width: 190, maxWidth: "70%" }}>
            <Search
              testID="model-search"
              value={query()}
              hint={hint()}
              change={(v) => query.set(v)}
            />
          </View>
        </View>
        <If when={p.provider.extension || !isOAuth(p.provider.id)}>
          <If when={!!p.discover && (!preset() || preset()?.supportsFetch === true)}>
            <Button
              testID="model-fetch"
              label={t("获取模型列表", "Fetch models")}
              icon="reload"
              size="small"
              variant="secondary"
              busy={p.discovering}
              disabled={p.busy}
              onPress={() => p.discover?.()}
            />
          </If>
          <If when={!!p.edit}>
            <Button
              testID="model-add"
              label={t("添加模型", "Add model")}
              icon="plus"
              size="small"
              variant="secondary"
              disabled={p.busy}
              onPress={() => p.edit?.(null)}
            />
            <Menu
              {...menuPopup()}
              align="end"
              trigger={
                <Tool name="ellipsis" testID="model-more" label={t("模型操作", "Model actions")} />
              }
            >
              <If when={p.provider.models.some((m) => m.source === "remote")}>
                <Action
                  label={t("清除获取的模型", "Clear fetched models")}
                  disabled={p.busy}
                  onSelect={() => confirm.set("clear")}
                />
              </If>
              <Action
                label={t("重置所有修改", "Reset all modifications")}
                danger
                disabled={p.busy}
                onSelect={() => confirm.set("reset")}
              />
            </Menu>
          </If>
        </If>
      </View>
      <If when={!search() && p.provider.models.length > 0}>
        <View style={{ ...wrap, gap: 6 }}>
          <Each
            of={types.filter(([key]) => key === "all" || counts()[key])}
            key={(item) => item[0]}
          >
            {(item) => (
              <Press
                role="tab"
                testID={`model-tab-${item()[0]}`}
                accessibilityLabel={t(item()[1], item()[2])}
                accessibilityState={{ selected: current() === item()[0] }}
                onPress={() => tab.set(item()[0])}
                style={{
                  ...row,
                  gap: 6,
                  paddingHorizontal: 10,
                  height: 28,
                  borderRadius: 14,
                  backgroundColor: current() === item()[0] ? colors.text : colors.inset,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    color: current() === item()[0] ? colors.background : colors.muted,
                  }}
                >
                  {t(item()[1], item()[2])}
                </Text>
                <Text
                  style={{
                    fontSize: 11,
                    opacity: 0.7,
                    fontVariant: ["tabular-nums"],
                    color: current() === item()[0] ? colors.background : colors.muted,
                  }}
                >
                  {counts()[item()[0]]}
                </Text>
              </Press>
            )}
          </Each>
        </View>
      </If>
      <View style={{ gap: 8 }}>
        <If when={!!search() && p.provider.models.length > 0}>
          <Text
            style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}
          >{`${filtered().length} · ${hint()}`}</Text>
        </If>
        <If
          when={
            p.error ||
            !filtered().length ||
            (!search() && !groups()[0].models.length && groups()[1].models.length > 0)
          }
        >
          <View style={{ borderWidth: 1, borderRadius: 10, borderColor: colors.line, padding: 12 }}>
            <Text
              style={{
                color: p.error ? colors.danger : colors.faint,
                fontSize: 12,
                lineHeight: 18,
                textAlign: filtered().length ? "left" : "center",
              }}
            >
              {p.error ||
                (filtered().length
                  ? t("尚未选择模型，请从下方列表选择。", "Select a model from the list below.")
                  : p.provider.models.length
                    ? t("没有符合筛选条件的模型", "No models match this filter")
                    : p.discovering
                      ? t("正在获取模型列表…", "Loading models…")
                      : t("暂无可用模型。", "No models available."))}
            </Text>
          </View>
        </If>
        <Each of={groups()} key={(g) => String(g.enabled)}>
          {(g) => (
            <If when={g().models.length > 0}>
              <If when={!search() || g().enabled === undefined}>
                <View style={row}>
                  <Text
                    style={{ color: colors.muted, fontSize: 12, fontWeight: "500", lineHeight: 18 }}
                  >
                    {g().enabled === undefined
                      ? t("只读", "Read only")
                      : g().enabled
                        ? t("已选择", "Selected")
                        : t("未选择", "Not selected")}
                  </Text>
                  <View
                    style={{ backgroundColor: colors.inset, borderRadius: 5, paddingHorizontal: 6 }}
                  >
                    <Text style={{ fontSize: 11, color: colors.muted, lineHeight: 20 }}>
                      {g().models.length}
                    </Text>
                  </View>
                </View>
              </If>
              <Each
                of={g().enabled || search() || expanded() ? g().models : g().models.slice(0, 30)}
                key={(m) => m.id}
              >
                {(m) => <ModelRow list={p} model={m()} />}
              </Each>
              <If when={!search() && !g().enabled && !expanded() && g().models.length > 30}>
                <View style={{ alignItems: "center", paddingTop: 4 }}>
                  <Button
                    size="small"
                    variant="ghost"
                    label={t("显示全部", "Show all")}
                    onPress={() => expanded.set(true)}
                  />
                </View>
              </If>
            </If>
          )}
        </Each>
      </View>
    </View>
  );
}
