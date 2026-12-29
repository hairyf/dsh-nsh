import { computed, platform, signal, Text, View } from "nsh";
import { Button as BaseButton, Menu } from "nsh/base";
import { Button, buttonLabel, buttonLook, Card, colors, Icon, menuPopup, Segmented } from "../../components/gallery-ui/index";
import { Palette } from "../ui/palette";
import { requestNotificationPermission } from "../utils/session-notifications";
import { providerTitle } from "../ui/model-groups";
import { AuxiliaryModels } from "../features/providers/auxiliary-models";
import { ProviderIcon } from "../features/providers/brand";
import { Action, type GlyphName } from "../features/sessions/controls";
import { settingsItems, settingsKey, type PluginSettingsGroups, type SettingsSection } from "../features/sessions/settings-sidebar";
import { Actions, Entry, Field, Note, Page, type PageProps, Preference, translator } from "./layout";

interface Destination {
  id: "files" | "git" | "terminal" | SettingsSection;
  icon: GlyphName;
  title: string;
  detail: string;
  keywords?: string;
}

export function Directory(p: PageProps & { select: (section: SettingsSection) => void; features: boolean; plugins: () => PluginSettingsGroups }) {
  const s = p.store;
  const t = translator(s);
  const query = signal("");
  const items = computed(() => settingsItems(s));
  const group = (title: string, ...ids: SettingsSection[]) => ({ title, rows: items().filter(item => ids.includes(item.id)) });
  const classicGroups = (): { title: string; rows: Destination[] }[] => [
    group(t("偏好设置", "Preferences"), "display", "personal", "providers"),
    group(t("能力与扩展", "Capabilities"), "mcp"),
    { title: t("工作区", "Workspace"), rows: [
      { id: "files", icon: "folder", title: t("文件", "Files"), detail: t("浏览并预览项目文件", "Browse and preview project files") },
      { id: "git", icon: "merge", title: "Git", detail: t("当前分支、工作树与变更", "Branch, worktrees and changes") },
      { id: "terminal", icon: "terminal", title: t("终端", "Terminal"), detail: t("打开工作区终端", "Open a workspace shell") },
    ] },
    group(t("应用", "Application"), "environment", "updates", "about"),
  ];
  const groups = (): { title: string; rows: Destination[] }[] => {
    const classic = classicGroups();
    if (p.features || !p.plugins().length) return classic;
    return [{ title: t("通用设置", "General settings"), rows: classic.flatMap(group => group.rows) }, ...p.plugins()];
  };
  const filtered = () => groups().map(g => ({ ...g, rows: g.rows.filter(row =>
    `${g.title} ${row.title} ${row.detail} ${row.id} ${row.keywords ?? ""}`.toLowerCase().includes(query().trim().toLowerCase())) })).filter(g => g.rows.length);
  const open = (id: Destination["id"]) => {
    if (id === "files" || id === "git" || id === "terminal") p.navigate(id);
    else p.select(id);
  };
  return (
    <Page
      id={p.features ? "features" : "settings"}
      compact={p.compact}
      title={p.features ? t("全部功能", "All features") : t("设置", "Settings")}
    >
      <Field
        testID="settings-search"
        hint={p.features ? t("搜索功能", "Search features") : t("搜索设置", "Search settings")}
        value={query()}
        change={(value) => query.set(value)}
      />
      <Each of={filtered()} key={(group) => group.title}>
        {(group) => (
          <Card title={group().title} flush>
            <View style={{ padding: 6 }}>
              <Each of={group().rows} key={(row) => row.id}>
                {(row) => (
                  <Entry
                    testID={`settings-entry-${settingsKey(row().id)}`}
                    icon={row().icon}
                    title={row().title}
                    detail={row().detail}
                    onPress={() => open(row().id)}
                  />
                )}
              </Each>
            </View>
          </Card>
        )}
      </Each>
      <If when={!filtered().length}>
        <Note text={t("没有匹配项，试试其他关键词。", "No matches. Try another search.")} />
      </If>
    </Page>
  );
}

export function DisplaySettingsPage(p: PageProps) {
  const t = translator(p.store);
  return (
    <Page id="settings-display" compact={p.compact} title={t("界面与聊天", "Interface & chat")}>
      <Card>
        <Display {...p} />
      </Card>
    </Page>
  );
}

export function PersonalSettingsPage(p: PageProps) {
  const t = translator(p.store);
  return <Page id="settings-personal" compact={p.compact} title={t("运行", "Run")}>
    <Card><Personal {...p} /></Card>
  </Page>;
}

function Language(p: PageProps & { lang: "en" | "zh-CN"; label: string }) {
  const selected = () => p.store.settings().lang === p.lang;
  return <BaseButton testID={p.lang === "en" ? "app-lang-en" : "app-lang-zh"} accessibilityLabel={p.label}
    selected={selected()} onPress={() => p.store.updateSettings({ lang: p.lang })} {...buttonLook("secondary", { selected })}>
    <Text style={buttonLabel("secondary", { selected })}>{p.label}</Text>
  </BaseButton>;
}

type WorkField = "transcriptView" | "collapseTiming" | "foldedReplies" | "fileLinkOpenBehavior";
function WorkChoice(p: { store: PageProps["store"]; field: WorkField; label: string; hint: string; options: [string, string][] }) {
  const current = () => p.store.settings()[p.field] ?? "auto";
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 }}>
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={{ fontSize: 14, color: colors.text }}>{p.label}</Text>
      <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{p.hint}</Text>
    </View>
    <Menu align="end" offset={4} margin={8} {...menuPopup({ minWidth: 154 })} trigger={
      <BaseButton testID={`work-pref-${p.field}`} accessibilityLabel={p.label} hoverStyle={{ backgroundColor: colors.sidebarSelected }}
        style={{ flexDirection: "row", gap: 10, paddingHorizontal: 12, paddingVertical: 9, alignItems: "center", borderRadius: 8, backgroundColor: colors.well }}>
        <Text style={{ fontSize: 13, color: colors.text }}>{p.options.find(([id]) => id === current())?.[1]}</Text>
        <Icon name="chevron-down" size={16} tint={colors.muted} />
      </BaseButton>}>
      <Each of={p.options} key={option => option[0]}>{option =>
        <Action testID={`work-option-${option()[0]}`} label={option()[1]} checked={option()[0] === current()}
          onSelect={() => p.store.updateSettings({ [p.field]: option()[0] })} />
      }</Each>
    </Menu>
  </View>;
}

export function WorkPreferences(p: { store: PageProps["store"] }) {
  const t = translator(p.store);
  return <View testID="work-preferences">
    <WorkChoice store={p.store} field="transcriptView" label={t("工作步骤展示", "Work details")} hint={t("选择希望看到多少工具调用细节", "Choose how much detail to show for tool calls")}
      options={[["compact", t("简洁", "Compact")], ["standard", t("标准", "Standard")], ["detailed", t("详细", "Detailed")], ["verbose", t("完全展开", "Fully expanded")]]} />
    <WorkChoice store={p.store} field="collapseTiming" label={t("工作步骤收起时机", "When to collapse work details")} hint={t("选择何时自动收起工作步骤", "Choose when work details collapse automatically")}
      options={[["completion", t("回答结束后", "After completion")], ["next-input", t("下次有新消息时", "On next input")]]} />
    <WorkChoice store={p.store} field="foldedReplies" label={t("收起后显示的回复", "Replies when collapsed")} hint={t("工作步骤收起后，保留哪些助手回复", "Choose which replies stay visible")}
      options={[["all", t("全部回复", "All replies")], ["final", t("仅最终回答", "Final answer only")]]} />
  </View>;
}

function DisplayChoice<T extends string>(p: { id: string; compact: boolean; options: readonly {value:T; label:string}[]; value:T; change:(v:T)=>void }) {
  return <If when={p.compact} else={
    <Actions><Each of={p.options} key={item => item.value}>{item =>
      <Button label={item().label} variant="secondary" selected={p.value === item().value} onPress={() => p.change(item().value)} />
    }</Each></Actions>
  }>
    <View testID={`settings-segment-${p.id}`}><Segmented fill options={p.options} value={p.value} onChange={p.change} /></View>
  </If>;
}

function Display(p: PageProps) {
  const s = p.store;
  const t = translator(s);
  return <View style={{ gap: 10 }}>
    <Note text={t("界面语言", "Language")} />
    <Actions>
      <Language {...p} lang="zh-CN" label="简体中文" />
      <Language {...p} lang="en" label="English" />
    </Actions>
    <Note text={t("外观", "Appearance")} />
    <DisplayChoice id="appearance" compact={p.compact} options={[{ value: "system", label: t("跟随系统", "System") }, { value: "light", label: t("浅色", "Light") }, { value: "dark", label: t("深色", "Dark") }] as const} value={s.settings().colorScheme} change={colorScheme => s.updateSettings({ colorScheme })} />
    <Note text={t("聊天字号", "Chat text size")} />
    <DisplayChoice id="size" compact={p.compact} options={[{ value: "compact", label: t("小", "Small") }, { value: "normal", label: t("标准", "Normal") }, { value: "large", label: t("大", "Large") }]} value={s.settings().chatTextSize} change={chatTextSize => s.updateSettings({ chatTextSize })} />
    <WorkPreferences store={s} />
    <If when={platform.desktop}>
      <WorkChoice store={s} field="fileLinkOpenBehavior" label={t("会话文件链接打开方式", "Session file links")}
        hint={t("自动模式会预览小文件，用默认应用打开 Office 等文件。超过预览上限的文件会在系统文件管理器中显示。",
          "Auto previews small files and opens formats like Office in the default app. Files over the preview limit appear in the file manager.")}
        options={[["auto", t("自动", "Automatic")], ["inline_preview", t("优先在侧栏预览", "Prefer inline preview")],
          ["external_app", t("始终用系统默认应用打开", "Always open in default app")]]} />
    </If>
    <Preference label={t("平滑显示流式回复", "Smooth streaming")} value={s.settings().smoothStreaming} change={smoothStreaming => s.updateSettings({ smoothStreaming })} />
    <Preference label={t("默认折叠思考过程", "Collapse reasoning")} value={s.settings().thinkingFold} change={thinkingFold => s.updateSettings({ thinkingFold })} />
    <Preference label={t("显示每轮用量", "Show turn usage")} value={s.settings().turnUsageRow} change={turnUsageRow => s.updateSettings({ turnUsageRow })} />
    <Preference label={t("按 Enter 发送", "Enter to send")} value={s.settings().hardwareEnterSends} change={hardwareEnterSends => s.updateSettings({ hardwareEnterSends })} />
    <Preference label={t("通知", "Notifications")} value={s.settings().notificationsEnabled} change={notificationsEnabled => {
      s.updateSettings({ notificationsEnabled });
      if (!notificationsEnabled || !s.settings().notificationsEnabled) return;
      const warn = () => s.showNotice(t("通知", "Notifications"), t("请在系统设置中允许通知。", "Allow notifications in system settings."), "warning");
      void requestNotificationPermission().then(result => { if (result !== "granted") warn(); }, warn);
    }} />
  </View>;
}

function Personal(p: PageProps) {
  const s = p.store;
  const t = translator(s);
  const instructions = signal(s.settings().personalInstructions);
  const picking = signal(false);
  const model = computed(() => s.defaultModel());
  return (
    <View style={{ gap: 12 }}>
      <Note text={t("默认模型", "Default model")} />
      <BaseButton
        testID="settings-default-model"
        accessibilityLabel={t("选择默认模型", "Choose default model")}
        onPress={() => {
          s.readCatalog();
          picking.set(true);
        }}
        {...buttonLook("secondary")}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          <If when={model()}>
            <ProviderIcon
              id={model()!.provider}
              name={model()!.label}
              model={model()!.id}
              size={18}
            />
          </If>
          <Text style={{ fontSize: 13, color: colors.text, flex: 1, numberOfLines: 1 }}>
            {model()?.label || model()?.id || t("选择模型", "Choose model")}
          </Text>
          <If when={model()}>
            <Text style={{ fontSize: 12, color: colors.muted, flexShrink: 1, numberOfLines: 1 }}>
              {providerTitle(model()!.provider)}
            </Text>
          </If>
          <Icon name="chevron-down" size={16} tint={colors.muted} />
        </View>
      </BaseButton>
      <If when={picking()}>
        <Palette store={s} defaultPicker close={() => picking.set(false)} />
      </If>
      <AuxiliaryModels store={s} />
      <Note text={t("新会话默认权限", "New chat permissions")} />
      <Actions>
        <Each of={s.permissions()}>
          {(permission) => (
            <Button
              variant="secondary"
              label={s.choiceName("permission", permission().id)}
              selected={s.settings().defaultPermission === permission().id}
              onPress={() => s.updateSettings({ defaultPermission: permission().id })}
            />
          )}
        </Each>
      </Actions>
      <Field
        label={t("个人指令", "Personal instructions")}
        multiline
        value={instructions()}
        change={(v) => instructions.set(v)}
      />
      <Button
        label={t("保存指令", "Save instructions")}
        disabled={instructions() === s.settings().personalInstructions}
        onPress={() => s.updateSettings({ personalInstructions: instructions() })}
      />
    </View>
  );
}
