import { Slot } from "../../../inject/slots";
import { computed, platform, Scroll, signal, Text, View, type InputRef } from "nsh";
import { Button as BaseButton, Input } from "nsh/base";
import { colors, fieldLook, fieldText, Icon, Tip } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import { getActiveAppPlugins } from "../../../inject/app";
import { notificationOptions } from "../../../shared/notification-settings";
import { feedback, Glyph, type GlyphName, label, pointer, rowStyle, Tool } from "./controls";

export type SettingsSection =
  | "display"
  | "appearance"
  | "shortcuts"
  | "personal"
  | "providers"
  | `provider:${string}`
  | "usage"
  | "archive"
  | "environment"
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

export interface SettingsGroup {
  id: string;
  title: string;
  rows: SettingsNavItem[];
}

export function availableNotificationOptions(store: DshStore) {
  return [
    ...notificationOptions.filter((item) => item.id !== "live" || !platform.desktop),
    ...(store.engineReady()
      ? getActiveAppPlugins(store).flatMap((plugin) => plugin.notificationOptions ?? [])
      : []),
  ];
}

export function settingsGroups(s: DshStore, plugins: PluginSettingsGroups): SettingsGroup[] {
  const groups = settingsCatalog(s, plugins);
  if (!platform.desktop) {
    for (const group of groups) group.rows = group.rows.filter((row) => row.id !== "shortcuts");
  }
  return groups;
}

function settingsCatalog(s: DshStore, plugins: PluginSettingsGroups): SettingsGroup[] {
  const t = (zh: string, en: string) => s.settings().lang === "zh-CN" ? zh : en;
  return [
    {
      id: "general",
      title: t("偏好设置", "Preferences"),
      rows: [
        {
          id: "display",
          icon: "sliders",
          title: t("通用", "General"),
          keywords:
            "language locale english chinese interface chat send enter allow notifications notification types 语言 中文 英文 界面与聊天 输入 发送 允许通知 通知类型 " +
            availableNotificationOptions(s)
              .flatMap((option) => option.title)
              .join(" ") +
            (platform.desktop
              ? " file link preview external office pdf window tray close quit sleep awake power 文件 链接 预览 系统默认应用 窗口 托盘 关闭 退出 休眠 唤醒 电源"
              : ""),
          detail: t("语言、通知与消息发送", "Language, notifications and sending messages"),
        },
        {
          id: "appearance",
          icon: "sun",
          title: t("外观", "Appearance"),
          keywords:
            "theme font size content width dark light streaming work details reasoning usage 主题 配色 字号 字体 内容宽度 深色 浅色 工作步骤 流式回复 思考 用量",
          detail: t("主题、字号与聊天显示", "Theme, text size and chat display"),
        },
        {
          id: "shortcuts",
          icon: "command",
          title: t("快捷键", "Shortcuts"),
          keywords: "keyboard hotkey bindings 按键 键盘 热键",
          detail: t("查看和更改键盘快捷键", "View and change keyboard shortcuts"),
        },
      ],
    },
    {
      id: "runtime",
      title: t("运行", "Runtime"),
      rows: [
        {
          id: "personal",
          icon: "controls",
          title: t("执行", "Execution"),
          keywords:
            "runtime execution personal permissions instructions default model auxiliary model reasoning effort 运行 执行 默认模型 主模型 辅助模型 推理强度 个性化与权限 个人指令",
          detail: s.choiceName("permission", s.settings().defaultPermission),
        },
        {
          id: "providers",
          icon: "layers",
          title: t("提供商", "Providers"),
          keywords: "model provider api key channel 模型渠道 提供商",
          detail: t("管理模型提供商与模型配置", "Manage providers and model settings"),
        },
        {
          id: "usage",
          icon: "chart",
          title: t("用量统计", "Usage statistics"),
          keywords: "usage statistics token requests cache 用量 统计 请求 缓存",
          detail: t("查看模型用量、请求数与缓存命中率", "Model usage, requests and cache hit rate"),
        },
        {
          id: "archive",
          icon: "archive",
          title: t("已归档", "Archived"),
          keywords:
            "archive archived chats sessions conversations restore delete project 已归档的聊天 已归档会话 对话 恢复 取消归档 删除 项目",
          detail: t(
            "按项目查找、恢复或删除已归档的聊天",
            "Find, restore or delete archived chats by project",
          ),
        },
      ],
    },
    ...plugins,
    {
      id: "application",
      title: t("应用", "Application"),
      rows: [
        {
          id: "environment",
          icon: "terminal",
          title: t("环境", "Environment"),
          keywords:
            "runtime status diagnostics doctor server 运行状态与诊断 服务器 proxy memory toolchain node npm pnpm dsh version 代理 内存 工具链 版本 export logs device logs 导出日志 本机日志",
          detail: t("运行状态、工具链与日志导出", "Runtime, toolchain and log export"),
        },
        {
          id: "about",
          icon: "info",
          title: t("关于", "About"),
          keywords:
            "DSH NSH license credits changelog automatic updates check automatically check for updates preview releases beta 版本 自动检查更新 内部测试版 预览版 许可 致谢 日志",
          detail: t(
            "版本、更新设置、更新日志与开源许可",
            "Version, update settings, changelog and licenses",
          ),
        },
      ],
    },
  ];
}

export function pluginSettingsGroups(store: DshStore) {
  const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
  const plugins = store.engineReady() ? getActiveAppPlugins(store, "app.settings") : [];
  return plugins.flatMap((plugin) => {
    if (!plugin.settings) return [];
    const { id, title } = plugin.meta;
    const group = plugin.settingsGroupTitle ?? title;
    const rows = plugin.settings(t).map(item => ({
      ...item, id: `plugin:${id}:${item.id}` as const, localId: item.id,
      keywords: `${item.keywords} ${title.zh} ${title.en}`,
    }));
    return rows.length ? [{ id, title: t(group.zh, group.en), rows }] : [];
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

  const groups = computed(() => settingsGroups(props.store, props.plugins()));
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
    <View
      testID="settings-sidebar"
      class="w-full flex-1"
      style={{ backgroundColor: colors.sidebar }}
    >
      <Slot name="settings.header" store={props.store} owner={{ close: props.onBack }} />
      <View style={{ paddingHorizontal: 10, paddingTop: props.collapsed ? 6 : 4, gap: 10 }}>
        <Slot name="settings.close" store={props.store} owner={{ close: props.onBack }}>
          <BaseButton
            testID="settings-back-to-app"
            accessibilityLabel={back()}
            tooltip={props.collapsed ? <Tip label={back()} placement="right" /> : undefined}
            onPress={props.onBack}
            {...feedback(false)}
            style={
              props.collapsed
                ? railButton
                : { ...rowStyle(false), height: pointer ? 36 : 44, gap: 10, paddingHorizontal: 9 }
            }
          >
            <Icon name="back" size={18} tint={colors.text} />
            <If when={!props.collapsed}>
              <Text style={{ ...label(), fontWeight: "600" }}>{back()}</Text>
            </If>
          </BaseButton>
        </Slot>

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

      <Scroll
        class="flex-1"
        contentStyle={{
          paddingHorizontal: 10,
          paddingTop: props.collapsed ? 4 : 10,
          paddingBottom: 16,
          gap: props.collapsed ? 4 : 2,
        }}
      >
        <Slot
          name="settings.action"
          store={props.store}
          owner={{ select: props.onSelect, close: props.onBack }}
        />
        <Slot
          name="settings.section"
          store={props.store}
          owner={{ select: props.onSelect, query: query() }}
        />
        <Each of={filtered()} key={(group) => group.id}>
          {(group) => (
            <View style={{ gap: props.collapsed ? 4 : 2 }}>
              <If when={!props.collapsed && groups().length > 1}>
                <Text
                  testID={`settings-group-${group().id}`}
                  style={{
                    color: colors.muted,
                    fontSize: 12,
                    fontWeight: "600",
                    paddingHorizontal: 9,
                    paddingTop: 10,
                    paddingBottom: 5,
                  }}
                >
                  {group().title}
                </Text>
              </If>
              <Each of={group().rows} key={(item) => item.id}>
                {(item) => {
                  const selected = () =>
                    props.section() === item().id ||
                    (item().id === "providers" && props.section().startsWith("provider:")) ||
                    (item().id === "about" && props.section().startsWith("about-"));
                  return (
                    <BaseButton
                      testID={`settings-nav-${settingsKey(item().id)}`}
                      accessibilityLabel={item().title}
                      tooltip={
                        props.collapsed ? <Tip label={item().title} placement="right" /> : undefined
                      }
                      selected={selected()}
                      onPress={() => props.onSelect(item().id)}
                      {...feedback(selected())}
                      style={
                        props.collapsed
                          ? {
                              ...railButton,
                              backgroundColor: selected() ? colors.sidebarSelected : "transparent",
                            }
                          : {
                              ...rowStyle(selected()),
                              height: pointer ? 36 : 44,
                              gap: 10,
                              paddingHorizontal: 9,
                            }
                      }
                    >
                      <Slot
                        name="settings.section.icon"
                        store={props.store}
                        owner={{ section: item() }}
                      />
                      <Glyph
                        name={item().icon}
                        size={props.collapsed ? 19 : 18}
                        tint={props.collapsed || selected() ? colors.text : colors.muted}
                      />
                      <If when={!props.collapsed}>
                        <Text style={{ ...label(), fontWeight: selected() ? "600" : "500" }}>
                          {item().title}
                        </Text>
                      </If>
                    </BaseButton>
                  );
                }}
              </Each>
            </View>
          )}
        </Each>
        <If when={!filtered().length}>
          <Text style={{ color: colors.muted, fontSize: 13, paddingHorizontal: 10, paddingVertical: 8 }}>
            {t("没有匹配项", "No matches")}
          </Text>
        </If>
      </Scroll>
    </View>
  );
}
