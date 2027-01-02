import { computed, linkedSignal, platform, signal, View } from "nsh";
import { Slot } from "../../inject/slots";
import { Button as BaseButton, Menu, NumberInput } from "nsh/base";
import {
  defaultContentWidth,
  general,
  generalError,
  interfaceSizes,
  minimumContentWidth,
  updateGeneral,
  type CloseBehavior,
  type InterfaceSize,
} from "../config/general";
import {
  Button,
  Card,
  colors,
  Icon,
  menuPopup,
  numberInputClasses,
  numberInputSteps,
  numberInputText,
  RowLabel,
  Segmented,
  Toggle,
} from "../../components/gallery-ui/index";
import { Palette } from "../ui/palette";
import { requestNotificationPermission } from "../utils/session-notifications";
import { notificationValue } from "../../shared/notification-settings";
import { providerTitle } from "../ui/model-groups";
import { AuxiliaryModels } from "../features/providers/auxiliary-models";
import { Choice, SettingsTrigger } from "../features/providers/controls";
import { Action, feedback, type GlyphName } from "../features/sessions/controls";
import {
  availableNotificationOptions,
  settingsGroups,
  settingsKey,
  type PluginSettingsGroups,
  type SettingsSection,
} from "../features/sessions/settings-sidebar";
import {
  Actions,
  Entry,
  SettingsRow,
  Field,
  Note,
  Page,
  type PageProps,
  translator,
} from "./layout";

interface Destination {
  id: "files" | "git" | "terminal" | SettingsSection;
  icon: GlyphName;
  title: string;
  detail: string;
  keywords?: string;
}

export function Directory(
  p: PageProps & {
    select: (section: SettingsSection) => void;
    features: boolean;
    plugins: () => PluginSettingsGroups;
  },
) {
  const s = p.store;
  const t = translator(s);
  const query = signal("");
  const groups = computed<{ id: string; title: string; rows: Destination[] }[]>(() => [
    ...settingsGroups(s, p.features ? [] : p.plugins()),
    {
      id: "workspace",
      title: t("工作区", "Workspace"),
      rows: [
        {
          id: "files",
          icon: "folder",
          title: t("文件", "Files"),
          detail: t("浏览并预览项目文件", "Browse and preview project files"),
        },
        {
          id: "git",
          icon: "merge",
          title: "Git",
          detail: t("当前分支、工作树与变更", "Branch, worktrees and changes"),
        },
        {
          id: "terminal",
          icon: "terminal",
          title: t("终端", "Terminal"),
          detail: t("打开工作区终端", "Open a workspace shell"),
        },
      ],
    },
  ]);
  const filtered = () =>
    groups()
      .map((g) => ({
        ...g,
        rows: g.rows.filter((row) =>
          `${g.title} ${row.title} ${row.detail} ${row.id} ${row.keywords ?? ""}`
            .toLowerCase()
            .includes(query().trim().toLowerCase()),
        ),
      }))
      .filter((g) => g.rows.length);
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
      <Slot name="settings.section" store={s} owner={{ query: query(), select: p.select }} />
      <Each of={filtered()} key={(group) => group.id}>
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

type WorkField = "transcriptView" | "collapseTiming" | "foldedReplies" | "fileLinkOpenBehavior";
function WorkChoice(p: {
  store: PageProps["store"];
  field: WorkField;
  first?: boolean;
  label: string;
  hint: string;
  options: [string, string][];
}) {
  return (
    <SettingsRow first={p.first} label={p.label} detail={p.hint} inline="auto">
      <DisplayChoice
        id={"work-pref-" + p.field}
        label={p.label}
        options={p.options.map(([value, label]) => ({
          value,
          label,
          testID: "work-option-" + value,
        }))}
        value={p.store.settings()[p.field] ?? "auto"}
        change={(value) => p.store.updateSettings({ [p.field]: value })}
      />
    </SettingsRow>
  );
}

export function WorkPreferences(p: { store: PageProps["store"] }) {
  const t = translator(p.store);
  return (
    <View testID="work-preferences">
      <WorkChoice
        first
        store={p.store}
        field="transcriptView"
        label={t("工作步骤展示", "Work details")}
        hint={t("选择希望看到多少工具调用细节", "Choose how much detail to show for tool calls")}
        options={[
          ["compact", t("简洁", "Compact")],
          ["standard", t("标准", "Standard")],
          ["detailed", t("详细", "Detailed")],
          ["verbose", t("完全展开", "Fully expanded")],
        ]}
      />
      <WorkChoice
        store={p.store}
        field="collapseTiming"
        label={t("工作步骤收起时机", "When to collapse work details")}
        hint={t("选择何时自动收起工作步骤", "Choose when work details collapse automatically")}
        options={[
          ["completion", t("回答结束后", "After completion")],
          ["next-input", t("下次有新消息时", "On next input")],
        ]}
      />
      <WorkChoice
        store={p.store}
        field="foldedReplies"
        label={t("收起后显示的回复", "Replies when collapsed")}
        hint={t("工作步骤收起后，保留哪些助手回复", "Choose which replies stay visible")}
        options={[
          ["all", t("全部回复", "All replies")],
          ["final", t("仅最终回答", "Final answer only")],
        ]}
      />
    </View>
  );
}

function DisplayChoice<T extends string>(p: {
  id: string;
  label: string;
  compact?: boolean;
  options: readonly { value: T; label: string; testID?: string }[];
  value: T;
  change: (v: T) => void;
}) {
  return (
    <If
      when={p.compact && !platform.desktop}
      else={
        <Menu
          align="end"
          offset={4}
          margin={8}
          {...menuPopup({ minWidth: 154 })}
          trigger={
            <BaseButton testID={p.id} accessibilityLabel={p.label}>
              <SettingsTrigger
                title={p.options.find((item) => item.value === p.value)?.label || p.label}
              />
            </BaseButton>
          }
        >
          <Each of={p.options} key={(item) => item.value}>
            {(item) => (
              <Action
                testID={item().testID}
                label={item().label}
                checked={p.value === item().value}
                onSelect={() => p.change(item().value)}
              />
            )}
          </Each>
        </Menu>
      }
    >
      <View testID={p.id.replace("settings-choice-", "settings-segment-")}>
        <Segmented fill options={p.options} value={p.value} onChange={p.change} />
      </View>
    </If>
  );
}

export function DisplaySettingsPage(p: PageProps) {
  const s = p.store;
  const t = translator(s);
  const options = computed(() => availableNotificationOptions(s));
  const types = computed(() => options().filter((option) => option.id !== "preview"));
  const preview = computed(() => options().filter((option) => option.id === "preview"));
  const notificationsOn = computed(() => s.settings().notificationsEnabled);
  const expanded = linkedSignal((): boolean => {
    s.deviceScope();
    notificationsOn();
    return false;
  });
  const summary = computed(() => {
    const total = types().length;
    const enabled = types().filter((option) => notificationValue(s.settings(), option)).length;
    return t(`已开启 ${enabled} / ${total} 项`, `${enabled} of ${total} enabled`);
  });
  return (
    <Page id="settings-display" compact={p.compact} title={t("通用", "General")}>
      <Slot name="settings.notice" store={s} />
      <If when={generalError()}>
        <Note
          text={
            generalError() === "save"
              ? t("无法保存通用设置", "Could not save general preferences")
              : t("无法读取通用设置", "Could not read general preferences")
          }
        />
      </If>
      <Card title={t("界面", "Interface")} flush>
        <SettingsRow
          first
          label={t("界面语言", "Language")}
          detail={t("选择菜单和设置使用的语言。", "Choose the language for menus and settings.")}
        >
          <DisplayChoice
            id="settings-choice-language"
            compact={p.compact}
            label={t("界面语言", "Language")}
            options={
              [
                { value: "zh-CN", label: "简体中文", testID: "app-lang-zh" },
                { value: "en", label: "English", testID: "app-lang-en" },
              ] as const
            }
            value={s.settings().lang}
            change={(lang) => s.updateSettings({ lang })}
          />
        </SettingsRow>
        <Slot name="settings.general.group.display.item" store={s} />
      </Card>
      <Card title={t("对话", "Chats")} flush>
        <If when={platform.desktop}>
          <WorkChoice
            first
            store={s}
            field="fileLinkOpenBehavior"
            label={t("会话文件链接打开方式", "Session file links")}
            hint={t(
              "自动模式会预览小文件，用默认应用打开 Office 等文件。超过预览上限的文件会在系统文件管理器中显示。",
              "Auto previews small files and opens formats like Office in the default app. Files over the preview limit appear in the file manager.",
            )}
            options={[
              ["auto", t("自动", "Automatic")],
              ["inline_preview", t("优先在侧栏预览", "Prefer inline preview")],
              ["external_app", t("始终用系统默认应用打开", "Always open in default app")],
            ]}
          />
        </If>
        <SettingsRow
          first={!platform.desktop}
          controlWidth={s.settings().lang === "zh-CN" ? 152 : 216}
          label={t("生成期间发送消息", "Messages during generation")}
          detail={
            s.settings().generationDelivery === "queue"
              ? t(
                  "新消息暂存队列，待当前回复完成后自动发送",
                  "Send new messages after the current reply finishes.",
                )
              : t("新消息将在当前回复的下一步生效", "Guide the next step of the current reply.")
          }
        >
          <Segmented
            fill
            options={
              [
                { value: "queue", label: t("加入队列", "Add to queue") },
                { value: "steer", label: t("实时引导", "Steer live") },
              ] as const
            }
            value={s.settings().generationDelivery ?? "steer"}
            onChange={(generationDelivery) => s.updateSettings({ generationDelivery })}
          />
        </SettingsRow>
      </Card>
      <Card title={t("通知", "Notifications")} flush>
        <SettingsRow
          first
          inline
          label={t("允许通知", "Allow notifications")}
          detail={t("接收会话的系统通知。", "Receive system notifications for chats.")}
        >
          <Toggle
            label={t("通知", "Notifications")}
            value={s.settings().notificationsEnabled}
            onChange={(notificationsEnabled) => {
              s.updateSettings({ notificationsEnabled });
              if (!notificationsEnabled || !s.settings().notificationsEnabled) return;
              const warn = () =>
                s.showNotice(
                  t("通知", "Notifications"),
                  t("请在系统设置中允许通知。", "Allow notifications in system settings."),
                  "warning",
                );
              void requestNotificationPermission().then((result) => {
                if (result !== "granted") warn();
              }, warn);
            }}
          />
        </SettingsRow>
        <If when={s.settings().notificationsEnabled}>
          <BaseButton
            testID="notification-types"
            accessibilityLabel={t("通知类型", "Notification types")}
            accessibilityDescription={summary()}
            expanded={expanded()}
            onPress={() => expanded.set(!expanded())}
            {...feedback()}
          >
            <SettingsRow inline label={t("通知类型", "Notification types")} detail={summary()}>
              <Icon name={expanded() ? "chevron-down" : "chevron"} size={16} tint={colors.muted} />
            </SettingsRow>
          </BaseButton>
          <Each
            of={expanded() ? [...types(), ...preview()] : preview()}
            key={(option) => option.id}
          >
            {(option) => (
              <SettingsRow inline label={t(...option().title)} detail={t(...option().detail)}>
                <Toggle
                  label={t(...option().title)}
                  value={notificationValue(s.settings(), option())}
                  onChange={(value) =>
                    s.updateSettings({ notificationPreferences: { [option().id]: value } })
                  }
                />
              </SettingsRow>
            )}
          </Each>
        </If>
        <Slot name="settings.general.group.interaction.item" store={s} />
        <Slot name="settings.general.group.notifications.item" store={s} />
      </Card>
      <Slot name="settings.general.group.data.item" store={s} />
      <Slot name="settings.general.group.updates.item" store={s} />
      <Slot name="settings.general.group" store={s} />
      <Slot name="settings.general.item" store={s} />
      <If when={platform.desktop}>
        <Card title={t("窗口与电源", "Window and power")} flush>
          <SettingsRow
            first
            label={t("关闭按钮", "Close button")}
            detail={t(
              "选择关闭主窗口后的行为。",
              "Choose what happens when you close the main window.",
            )}
          >
            <DisplayChoice<CloseBehavior>
              id="settings-choice-close"
              label={t("关闭按钮", "Close button")}
              value={general().close}
              change={(close) => updateGeneral({ close })}
              options={[
                {
                  value: "minimize_to_tray",
                  label: t("最小化到托盘", "Minimize to tray"),
                  testID: "close-tray",
                },
                { value: "quit", label: t("退出程序", "Quit"), testID: "close-quit" },
                { value: "ask", label: t("每次询问", "Ask every time"), testID: "close-ask" },
              ]}
            />
          </SettingsRow>
          <SettingsRow
            inline
            label={t("保持电脑唤醒", "Keep the computer awake")}
            detail={t(
              "任务运行期间防止系统自动休眠。",
              "Prevent automatic sleep during active runs.",
            )}
          >
            <Toggle
              label={t("保持电脑唤醒", "Keep the computer awake")}
              value={general().preventSleep}
              onChange={(preventSleep) => updateGeneral({ preventSleep })}
            />
          </SettingsRow>
        </Card>
      </If>
    </Page>
  );
}

export function AppearancePage(p: PageProps) {
  const s = p.store;
  const t = translator(s);
  const preview = signal("");
  return (
    <Page id="settings-appearance" compact={p.compact} title={t("外观", "Appearance")}>
      <If when={generalError()}>
        <Note text={t("无法读写本机外观设置", "Could not access local appearance preferences")} />
      </If>
      <Card title={t("显示", "Display")} flush>
        <SettingsRow
          first
          label={t("主题", "Theme")}
          detail={t("选择界面配色或跟随系统。", "Choose a color scheme or follow your system.")}
        >
          <DisplayChoice
            id="settings-choice-appearance"
            label={t("主题", "Theme")}
            compact={p.compact}
            options={
              [
                { value: "system", label: t("跟随系统", "System") },
                { value: "light", label: t("浅色", "Light") },
                { value: "dark", label: t("深色", "Dark") },
              ] as const
            }
            value={s.settings().colorScheme}
            change={(colorScheme) => s.updateSettings({ colorScheme })}
          />
        </SettingsRow>
        <SettingsRow
          label={t("内容宽度", "Content width")}
          detail={t(
            "会话内容的最大宽度，最小为 600 像素。",
            "Maximum chat width in pixels, with a minimum of 600.",
          )}
        >
          <Actions>
            <NumberInput
              testID="settings-content-width"
              accessibilityLabel={t("内容宽度", "Content width")}
              value={general().contentWidth}
              min={minimumContentWidth}
              step={10}
              onChange={({ value }) => {
                if (value != null && Number.isFinite(value))
                  updateGeneral({ contentWidth: Math.max(minimumContentWidth, Math.round(value)) });
              }}
              class={numberInputClasses.frame}
              style={{ width: 140 }}
              inputStyle={{ ...numberInputText(), textAlign: "center" }}
              {...numberInputSteps("split", "w-8", 14)}
            />
            <Button
              testID="settings-content-width-reset"
              label={t("重置", "Reset")}
              size="small"
              variant="ghost"
              disabled={general().contentWidth === defaultContentWidth}
              onPress={() => updateGeneral({ contentWidth: defaultContentWidth })}
            />
          </Actions>
        </SettingsRow>
        <SettingsRow
          label={t("聊天字号", "Chat text size")}
          detail={t("调整对话中的文字大小。", "Adjust the text size in chats.")}
        >
          <DisplayChoice
            id="settings-choice-size"
            label={t("聊天字号", "Chat text size")}
            compact={p.compact}
            options={[
              { value: "compact", label: t("小", "Small") },
              { value: "normal", label: t("标准", "Normal") },
              { value: "large", label: t("大", "Large") },
            ]}
            value={s.settings().chatTextSize}
            change={(chatTextSize) => s.updateSettings({ chatTextSize })}
          />
        </SettingsRow>
      </Card>
      <Card
        title={t("界面字号", "Interface text size")}
        flush
        right={
          <Button
            testID="font-size-reset"
            size="small"
            variant="ghost"
            label={t("重置", "Reset")}
            disabled={general().interfaceSize === "default" && !generalError()}
            onPress={() => updateGeneral({ interfaceSize: "default" })}
          />
        }
      >
        <SettingsRow
          first
          inline
          label={t("界面字号", "Interface text size")}
          detail={
            interfaceSizes[general().interfaceSize] +
            t("px · 当前设备的界面基础字号", "px · Base size on this device")
          }
        >
          <DisplayChoice
            id="font-level-select"
            label={t("界面字号", "Interface text size")}
            options={[
              { value: "compact", label: t("紧凑", "Compact"), testID: "font-level-compact" },
              { value: "small", label: t("较小", "Small"), testID: "font-level-small" },
              { value: "default", label: t("默认", "Default"), testID: "font-level-default" },
              { value: "medium", label: t("适中", "Medium"), testID: "font-level-medium" },
              { value: "large", label: t("较大", "Large"), testID: "font-level-large" },
            ]}
            value={general().interfaceSize}
            change={(interfaceSize: InterfaceSize) => updateGeneral({ interfaceSize })}
          />
        </SettingsRow>
        <View
          style={{
            paddingHorizontal: 16,
            paddingVertical: 14,
            borderTopWidth: 0.5,
            borderColor: colors.line,
          }}
        >
          <Field
            testID="font-size-preview"
            label={t("预览", "Preview")}
            hint={t("输入文字预览字号", "Type to preview the text size")}
            value={preview()}
            change={(value) => preview.set(value)}
          />
        </View>
      </Card>
      <Card title={t("工作步骤", "Work details")} flush>
        <WorkPreferences store={s} />
      </Card>
      <Card title={t("回复", "Replies")} flush>
        <SettingsRow inline first label={t("平滑显示流式回复", "Smooth streaming")}>
          <Toggle
            label={t("平滑显示流式回复", "Smooth streaming")}
            value={s.settings().smoothStreaming}
            onChange={(smoothStreaming) => s.updateSettings({ smoothStreaming })}
          />
        </SettingsRow>
        <SettingsRow inline label={t("默认折叠思考过程", "Collapse reasoning")}>
          <Toggle
            label={t("默认折叠思考过程", "Collapse reasoning")}
            value={s.settings().thinkingFold}
            onChange={(thinkingFold) => s.updateSettings({ thinkingFold })}
          />
        </SettingsRow>
        <SettingsRow inline label={t("显示每轮用量", "Show turn usage")}>
          <Toggle
            label={t("显示每轮用量", "Show turn usage")}
            value={s.settings().turnUsageRow}
            onChange={(turnUsageRow) => s.updateSettings({ turnUsageRow })}
          />
        </SettingsRow>
      </Card>
    </Page>
  );
}

export function PersonalSettingsPage(p: PageProps) {
  const s = p.store;
  const t = translator(s);
  const instructions = signal(s.settings().personalInstructions);
  const picking = signal(false);
  const model = computed(() => s.defaultModel());
  const modelLabel = () => {
    const selected = model();
    if (!selected) return t("选择模型", "Choose model");
    return (selected.label || selected.id) + " · " + providerTitle(selected.provider);
  };
  return (
    <Page id="settings-personal" compact={p.compact} title={t("执行", "Execution")}>
      <Card title={t("会话权限", "Permissions")} flush>
        <SettingsRow
          first
          label={t("新会话默认权限", "New chat permissions")}
          detail={t(
            "设置新会话中智能体可执行的操作。",
            "Choose what the agent can do in new chats.",
          )}
        >
          <Choice
            label={t("新会话默认权限", "New chat permissions")}
            items={s
              .permissions()
              .map(({ id }) => ({ value: id, title: s.choiceName("permission", id) }))}
            value={s.settings().defaultPermission}
            change={(defaultPermission) => s.updateSettings({ defaultPermission })}
            settings
          />
        </SettingsRow>
      </Card>
      <Card title={t("模型", "Models")} flush>
        <SettingsRow
          first
          label={t("主模型", "Primary model")}
          detail={t("用于日常对话和任务。", "Used for everyday chats and tasks.")}
        >
          <BaseButton
            testID="settings-default-model"
            accessibilityLabel={t("选择默认模型", "Choose default model")}
            onPress={() => {
              s.readCatalog();
              picking.set(true);
            }}
          >
            <SettingsTrigger title={modelLabel()} />
          </BaseButton>
        </SettingsRow>
      </Card>
      <If when={picking()}>
        <Palette store={s} defaultPicker close={() => picking.set(false)} />
      </If>
      <AuxiliaryModels store={s} />
      <Card title={t("个性化", "Personalization")}>
        <View style={{ flexDirection: "row" }}>
          <RowLabel
            strong
            label={t("个人指令", "Personal instructions")}
            detail={t(
              "写下你偏好的回答方式和工作习惯。",
              "Describe how you prefer the agent to respond and work.",
            )}
          />
        </View>
        <Field
          hint={t("输入个人指令", "Enter personal instructions")}
          multiline
          value={instructions()}
          change={instructions.set}
        />
        <Actions end>
          <Button
            label={t("保存指令", "Save instructions")}
            disabled={instructions() === s.settings().personalInstructions}
            onPress={() => s.updateSettings({ personalInstructions: instructions() })}
          />
        </Actions>
      </Card>
    </Page>
  );
}
