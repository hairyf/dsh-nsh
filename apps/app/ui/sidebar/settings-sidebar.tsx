import { computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { colors, fieldLook, fieldText, Icon, type IconName } from "../../../../components/gallery-ui/index";
import type { DshStore } from "../../../../shared/app-store";
import { feedback, label, pointer, rowStyle, Tool } from "./controls";

export type SettingsSection = "display" | "personal" | "providers" | "plugins" | "mcp" | "system";

export interface SettingsNavItem {
  id: SettingsSection;
  icon: IconName;
  title: string;
  keywords: string;
  detail: string;
}

export function settingsItems(s: DshStore): SettingsNavItem[] {
  const t = (zh: string, en: string) => s.settings().lang === "zh-CN" ? zh : en;
  return [
    { id: "display", icon: "sliders", title: t("界面与聊天", "Interface & chat"), keywords: "language locale english chinese display appearance theme dark light font streaming work details 语言 中文 英文 外观 界面 聊天 字号",
      detail: t("语言、外观、字号、工作步骤与输入", "Language, appearance, text size, work details and input") },
    { id: "personal", icon: "person", title: t("运行", "Run"), keywords: "personal permissions instructions 个性化与权限 个人指令",
      detail: s.choiceName("permission", s.settings().defaultPermission) },
    { id: "providers", icon: "layers", title: t("模型", "Models"), keywords: "model provider api key channel 模型渠道 服务商",
      detail: s.settings().defaultModel || t("配置模型与 API", "Configure models and APIs") },
    { id: "plugins", icon: "components", title: t("插件", "Plugins"), keywords: "plugins market bundles 插件 市场",
      detail: t("管理已安装的插件与插件包", "Manage installed plugins and bundles") },
    { id: "mcp", icon: "link", title: t("连接器", "Connectors"), keywords: "mcp servers connectors 工具 连接器",
      detail: t("通过 MCP 连接外部工具与服务", "Connect tools and services via MCP") },
    { id: "system", icon: "system", title: t("系统", "System"), keywords: "runtime status doctor server dsh nsh agent backend acp 运行状态与诊断 服务器 代理",
      detail: t("运行状态、诊断与 Agent 管理", "Runtime status, diagnostics and agents") },
  ];
}

export function SettingsSidebar(props: {
  store: DshStore;
  section: () => SettingsSection;
  onSelect: (section: SettingsSection) => void;
  onBack: () => void;
}) {
  const t = (zh: string, en: string) => props.store.settings().lang === "zh-CN" ? zh : en;
  const query = signal("");

  const items = computed(() => settingsItems(props.store));

  const filtered = computed(() => {
    const q = query().trim().toLowerCase();
    if (!q) return items();
    return items().filter(item => `${item.title} ${item.keywords} ${item.id}`.toLowerCase().includes(q));
  });

  return (
    <View testID="settings-sidebar" class="w-full flex-1" style={{ backgroundColor: colors.sidebar }}>
      <View style={{ paddingHorizontal: 10, paddingTop: 4, gap: 10 }}>
        <View
          testID="settings-back-to-app"
          role="button"
          accessibilityLabel={t("返回应用", "Back to app")}
          onPress={props.onBack}
          {...feedback(false)}
          style={{ ...rowStyle(false), height: pointer ? 36 : 44, gap: 10, paddingHorizontal: 9 }}
        >
          <Icon name="back" size={18} tint={colors.text} />
          <Text style={{ ...label(), fontWeight: "600" }}>{t("返回应用", "Back to app")}</Text>
        </View>

        <View {...fieldLook({ style: { height: 34, paddingLeft: 10, paddingRight: 4 } })}>
          <Icon name="search" size={14} tint={colors.muted} />
          <Input
            testID="settings-sidebar-search"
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
      </View>

      <Scroll class="flex-1" contentStyle={{ paddingHorizontal: 10, paddingTop: 10, paddingBottom: 16, gap: 2 }}>
        <Each of={filtered()} key={(item) => item.id}>
          {(item) => {
            const selected = () => props.section() === item().id;
            return (
              <View
                testID={`settings-nav-${item().id}`}
                role="button"
                accessibilityLabel={item().title}
                accessibilityState={{ selected: selected() }}
                onPress={() => props.onSelect(item().id)}
                {...feedback(selected())}
                style={{ ...rowStyle(selected()), height: pointer ? 36 : 44, gap: 10, paddingHorizontal: 9 }}
              >
                <Icon name={item().icon} size={18} tint={selected() ? colors.text : colors.muted} />
                <Text style={{ ...label(), fontWeight: selected() ? "600" : "500" }}>{item().title}</Text>
              </View>
            );
          }}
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
