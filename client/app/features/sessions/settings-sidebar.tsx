import { computed, platform, Scroll, signal, Text, View, type InputRef } from "nsh";
import { Button as BaseButton, Input } from "nsh/base";
import { colors, fieldLook, fieldText, Icon, Tip } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import { getActiveAppPlugins } from "../../../inject/app";
import { feedback, Glyph, type GlyphName, label, pointer, rowStyle, Tool } from "./controls";

export type SettingsSection =
  | "display"
  | "personal"
  | "providers"
  | "mcp"
  | "environment"
  | "updates"
  | "about"
  | "about-credits"
  | "about-licenses"
  | `about-license:${number}`
  | `plugin:${string}:${string}`;

export function settingsKey(id: SettingsSection | "files" | "git" | "terminal") {
  return id.replace(/^plugin:/, "").replace(":", "-");
}

export interface SettingsNavItem {
  id: SettingsSection;
  icon: GlyphName;
  title: string;
  keywords: string;
  detail: string;
}

export function settingsItems(s: DshStore): SettingsNavItem[] {
  const t = (zh: string, en: string) => s.settings().lang === "zh-CN" ? zh : en;
  return [
    { id: "display", icon: "sliders", title: t("界面与聊天", "Interface & chat"), keywords: "language locale english chinese display appearance theme dark light font streaming work details 语言 中文 英文 外观 界面 聊天 字号" +
      (platform.desktop ? " file link preview external office pdf 文件 链接 预览 系统默认应用" : ""),
      detail: t("语言、外观、字号、工作步骤与输入", "Language, appearance, text size, work details and input") },
    { id: "personal", icon: "controls", title: t("运行", "Run"), keywords: "personal permissions instructions default model 默认模型 个性化与权限 个人指令",
      detail: s.choiceName("permission", s.settings().defaultPermission) },
    { id: "providers", icon: "layers", title: t("提供商", "Providers"), keywords: "model provider api key channel 模型渠道 提供商",
      detail: t("管理模型提供商与模型配置", "Manage providers and model settings") },
    { id: "mcp", icon: "link", title: t("连接器", "Connectors"), keywords: "mcp servers connectors 工具 连接器",
      detail: t("通过 MCP 连接外部工具与服务", "Connect tools and services via MCP") },
    { id: "environment", icon: "terminal", title: t("环境", "Environment"), keywords: "runtime status diagnostics doctor server 运行状态与诊断 服务器 proxy memory toolchain node npm pnpm dsh version 代理 内存 工具链 版本",
      detail: t("运行状态、工具链与诊断", "Runtime, toolchain and diagnostics") },
    {
      id: "updates",
      icon: "reload",
      title: t("更新", "Updates"),
      keywords: "automatic updates preview releases beta 自动检查更新 内部测试版 预览版",
      detail: t("自动检查更新与内部测试版", "Automatic checks and preview releases"),
    },
    {
      id: "about",
      icon: "info",
      title: t("关于", "About"),
      keywords: "DSH NSH license credits changelog 版本 更新 许可 致谢 日志",
      detail: t("版本、更新日志与开源许可", "Version, changelog and licenses"),
    },
  ];
}

export interface SettingsGroup {
  id: string;
  title: string;
  rows: SettingsNavItem[];
}

export function pluginSettingsGroups(store: DshStore) {
  const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
  const plugins = store.engineReady() ? getActiveAppPlugins(store, "app.settings") : [];
  return plugins.flatMap((plugin) => {
    if (!plugin.settings) return [];
    const { id, title } = plugin.meta;
    const rows = plugin.settings(t).map(item => ({
      ...item, id: `plugin:${id}:${item.id}` as const, localId: item.id,
    }));
    return rows.length ? [{ id, title: t(title.zh, title.en), rows }] : [];
  });
}

export type PluginSettingsGroups = ReturnType<typeof pluginSettingsGroups>;

export function SettingsSidebar(props: {
  plugins: () => PluginSettingsGroups;
  store: DshStore;
  collapsed: boolean;
  section: () => SettingsSection;
  onSelect: (section: SettingsSection) => void;
  onBack: () => void;
  bindSearch?: (input?: InputRef) => void;
}) {
  const t = (zh: string, en: string) => props.store.settings().lang === "zh-CN" ? zh : en;
  const query = signal("");

  const groups = computed<SettingsGroup[]>(() => [
    { id: "general", title: t("通用设置", "General settings"), rows: settingsItems(props.store) },
    ...props.plugins(),
  ]);
  const filtered = computed(() => {
    const q = props.collapsed ? "" : query().trim().toLowerCase();
    if (!q) return groups();
    return groups().map(group => ({ ...group, rows: group.rows.filter(item =>
      `${group.title} ${item.title} ${item.keywords} ${item.detail} ${item.id}`.toLowerCase().includes(q))
    })).filter(group => group.rows.length);
  });

  const railButton = { width: 42, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center", alignSelf: "center" } as const;
  const back = () => t("返回应用", "Back to app");
  return (
    <View testID="settings-sidebar" class="w-full flex-1" style={{ backgroundColor: colors.sidebar }}>
      <View style={{ paddingHorizontal: 10, paddingTop: props.collapsed ? 6 : 4, gap: 10 }}>
        <BaseButton
          testID="settings-back-to-app"
          accessibilityLabel={back()}
          tooltip={props.collapsed ? <Tip label={back()} placement="right" /> : undefined}
          onPress={props.onBack}
          {...feedback(false)}
          style={props.collapsed ? railButton : { ...rowStyle(false), height: pointer ? 36 : 44, gap: 10, paddingHorizontal: 9 }}
        >
          <Icon name="back" size={18} tint={colors.text} />
          <If when={!props.collapsed}><Text style={{ ...label(), fontWeight: "600" }}>{back()}</Text></If>
        </BaseButton>

        <If when={!props.collapsed}>
        <View {...fieldLook({ style: { height: 34, paddingLeft: 10, paddingRight: 4 } })}>
          <Icon name="search" size={14} tint={colors.muted} />
          <Input
            testID="settings-sidebar-search"
            ref={input => props.bindSearch?.(input)}
            value={query()}
            accessibilityLabel={t("搜索设置", "Search settings")}
            placeholder={t("搜索设置...", "Search settings...")}
            onChange={({ value }) => query.set(value)}
            onKeyDown={({ key }) => { if (key === "Escape" && query()) query.set(""); }}
            style={fieldText({ inWell: true })}
          />
          <If when={query().length > 0}>
            <Tool name="close" label={t("清除搜索", "Clear search")} onPress={() => query.set("")} />
          </If>
        </View>
        </If>
      </View>

      <Scroll class="flex-1" contentStyle={{ paddingHorizontal: 10, paddingTop: props.collapsed ? 4 : 10, paddingBottom: 16, gap: props.collapsed ? 4 : 2 }}>
        <Each of={filtered()} key={group => group.id}>{group =>
          <View style={{ gap: props.collapsed ? 4 : 2 }}>
            <If when={!props.collapsed && groups().length > 1}>
              <Text testID={`settings-group-${group().id}`} style={{ color: colors.muted, fontSize: 12, fontWeight: "600", paddingHorizontal: 9, paddingTop: 10, paddingBottom: 5 }}>{group().title}</Text>
            </If>
            <Each of={group().rows} key={item => item.id}>
              {(item) => {
                  const selected = () =>
                    props.section() === item().id ||
                    (item().id === "about" && props.section().startsWith("about-"));
                return (
                  <BaseButton
                    testID={`settings-nav-${settingsKey(item().id)}`}
                    accessibilityLabel={item().title}
                    tooltip={props.collapsed ? <Tip label={item().title} placement="right" /> : undefined}
                    selected={selected()}
                    onPress={() => props.onSelect(item().id)}
                    {...feedback(selected())}
                    style={props.collapsed ? { ...railButton, backgroundColor: selected() ? colors.sidebarSelected : "transparent" }
                      : { ...rowStyle(selected()), height: pointer ? 36 : 44, gap: 10, paddingHorizontal: 9 }}
                  >
                    <Glyph name={item().icon} size={props.collapsed ? 19 : 18} tint={props.collapsed || selected() ? colors.text : colors.muted} />
                    <If when={!props.collapsed}>
                      <Text style={{ ...label(), fontWeight: selected() ? "600" : "500" }}>{item().title}</Text>
                    </If>
                  </BaseButton>
                );
              }}
            </Each>
          </View>
        }</Each>
        <If when={!filtered().length}>
          <Text style={{ color: colors.muted, fontSize: 13, paddingHorizontal: 10, paddingVertical: 8 }}>
            {t("没有匹配项", "No matches")}
          </Text>
        </If>
      </Scroll>
    </View>
  );
}
