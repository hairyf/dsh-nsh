import { computed, keymap, Scroll, signal, Text, View } from "nsh";
import { Button as NativeButton, Input, Switch } from "nsh/base";
import { catalog } from "../../registry/catalog";
import {
  Button, buttonLabel, Caption, controlSize, dialogTitle, Icon, iconButtonGlyph, IconTile, inputLook,
  listRow, RowDivider, Status, switchHitSlop, switchLook, toastTitle, type IconName, type Tone,
} from "../../components/gallery-ui";
import type { DshStore } from "../../shared/app-store";
import type { Bundle } from "../../shared/contracts/management";
import { bundleSummary, bundleTitle, componentSwitch } from "../../shared/management";
import { pluginComponents, type PluginComponent } from "../../shared/plugin-catalog";
import { Note, translator } from "./layout";
import { Slot } from "../../inject/slots";

type Props = { store: DshStore; bundle: Bundle; compact: boolean };
type ComponentLink = { testID: string; open: () => void };

export function ComponentIdentity(p: { row: PluginComponent }) {
  const label = () => [p.row.rowId, p.row.moduleName]
    .filter((value, index, ids) => value && value !== p.row.title && ids.indexOf(value) === index).join(" · ");
  return <If when={label()}>{text => <Caption label={text()} />}</If>;
}

export function PluginComponents(p: Props & {
  icon?: (id: string) => IconName;
  configure?: (id: string) => ComponentLink | undefined;
}) {
  const t = translator(p.store);
  const query = signal("");
  const rows = computed(() => pluginComponents(p.bundle, p.store.management.plugins(), p.store.settings().lang));
  const filtered = computed(() => {
    const term = query().trim().toLowerCase();
    if (!term || rows().length <= 10) return rows();
    const values = (text?: string | Record<string, string>) => typeof text === "string" ? [text] : Object.values(text ?? {});
    return rows().filter(row => [row.rowId, row.moduleName, row.title, row.description,
      ...values(row.meta?.title), ...values(row.meta?.description),
    ].join(" ").toLowerCase().includes(term));
  });
  const filterLabel = () => t("筛选组件", "Filter components");
  return <If when={rows().length > 0}>
    <View style={{ marginTop: 32 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 12 }}>
        <Text style={buttonLabel()}>{t("包含的组件", "Components")}</Text>
        <Caption label={t("共 " + rows().length + " 个", rows().length + " total")} />
      </View>
      <If when={rows().length > 10}>
        <Input {...inputLook()} value={query()} placeholder={filterLabel()} accessibilityLabel={filterLabel()}
          onChange={({ value }) => query.set(value)} />
        <If when={!filtered().length}><Note text={t("没有匹配的组件。", "No component matches.")} /></If>
      </If>
      <Each of={filtered()} key={row => row.rowId}>{(row, index) =>
        <ComponentRow store={p.store} compact={p.compact} bundle={p.bundle} row={row()} first={index() === 0}
          icon={p.icon?.(row().rowId) ?? catalog.meta(p.bundle.name)?.icon ?? "puzzle"}
          link={row().enabled ? p.configure?.(row().rowId) : undefined} />
      }</Each>
    </View>
  </If>;
}

function ComponentRow(p: Props & { row: PluginComponent; first: boolean; icon: IconName; link?: ComponentLink }) {
  const t = translator(p.store);
  const toggle = computed(() => componentSwitch(p.store.management, p.bundle, p.row));
  const enabled = () => toggle().enabled;
  const look = switchLook(enabled);
  const state = computed((): { label: string; tone: Tone } => {
    if (!p.row.entryId) return { label: t("未加载", "Not loaded"), tone: "neutral" };
    if (!enabled()) return { label: t("已关闭", "Off"), tone: "neutral" };
    switch (p.row.fiberPhase) {
      case "active": return { label: t("运行中", "Running"), tone: "up" };
      case "failed": return { label: t("异常", "Problem"), tone: "danger" };
      case "pending": return { label: t("等待依赖", "Waiting for dependencies"), tone: "warn" };
      case "loading": return { label: t("加载中", "Loading"), tone: "neutral" };
      case "unloading": return { label: t("卸载中", "Unloading"), tone: "neutral" };
      default: return { label: t("未运行", "Not running"), tone: "neutral" };
    }
  });
  const ComponentStatus = () => <Status label={state().label} tone={state().tone} />;
  const Title = () => (
    <>
      <If when={p.compact}>
        <Icon name={p.icon} size={18} tint={iconButtonGlyph({ on: true }).tint} />
      </If>
      <Text style={{ ...toastTitle(), flexShrink: 1 }}>{p.row.title}</Text>
      <If when={!!p.link}>
        <Icon name="chevron" {...iconButtonGlyph()} />
      </If>
    </>
  );
  const layout = {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: controlSize.control,
    paddingTop: 0,
    paddingBottom: 0,
  } as const;
  const hitPadding = (controlSize.row - controlSize.control) / 2;
  const row = listRow({ first: p.first, style: layout });
  return (
    <View
      testID={"plugin-component-row-" + p.row.rowId}
      hoverStyle={p.link ? row.hoverStyle : undefined}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 16,
        paddingVertical: 12,
        borderRadius: row.style.borderRadius,
      }}
    >
      <RowDivider show={!p.first} />
      <If when={!p.compact}>
        <IconTile name={p.icon} />
      </If>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
          <If
            when={p.link}
            else={
              <View style={layout}>
                <Title />
              </View>
            }
          >
            {(link) => (
              <NativeButton
                {...row}
                hoverStyle={{}}
                testID={link().testID}
                hitSlop={{ top: hitPadding, bottom: hitPadding }}
                accessibilityLabel={t("配置 ", "Configure ") + p.row.title}
                onPress={() => link().open()}
              >
                <Title />
              </NativeButton>
            )}
          </If>
          <If when={!p.compact}>
            <ComponentStatus />
          </If>
          <Switch
            testID={"plugin-switch-" + p.row.rowId}
            accessibilityLabel={t("启用组件 ", "Enable component ") + p.row.title}
            checked={enabled()}
            disabled={toggle().disabled}
            onChange={({ checked }) => toggle().change(checked)}
            hitSlop={switchHitSlop()}
            trackClass={look.trackClass}
            trackStyle={look.trackStyle}
            thumbClass={look.thumbClass}
            thumbStyle={look.thumbStyle}
          />
        </View>
        <If when={p.compact}>
          <ComponentStatus />
        </If>
        <If when={!!p.row.description}>
          <Caption label={p.row.description} />
        </If>
        <If when={p.row.diagnostic || p.row.readOnlyReason}>
          {(message) => <Note error={!!p.row.diagnostic} text={message()} />}
        </If>
        <Slot
          name="plugins.row.config"
          store={p.store}
          entryKey={p.row.rowId}
          owner={{ bundle: p.bundle, row: p.row }}
        />
        <ComponentIdentity row={p.row} />
      </View>
    </View>
  );
}

export function PluginDetails(p: Props & { back: () => void }) {
  const t = translator(p.store);
  const lang = () => p.store.settings().lang;
  const item = () => catalog.display(p.bundle);
  keymap.bind("escape", p.back, { when: "always", overFocused: true });
  return (
    <Scroll testID="plugin-details" keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
      <View
        style={{
          width: "100%",
          maxWidth: 900,
          alignSelf: "center",
          paddingHorizontal: p.compact ? 16 : 32,
          paddingTop: p.compact ? 18 : 36,
          paddingBottom: 70,
        }}
      >
        <View style={{ alignSelf: "flex-start" }}>
          <Button
            testID="plugin-details-back"
            icon="back"
            variant="ghost"
            size="small"
            label={t("返回插件", "Back to plugins")}
            onPress={p.back}
          />
        </View>
        <View style={{ marginTop: 20, gap: 8 }}>
          <Text style={dialogTitle()}>{bundleTitle(item(), lang())}</Text>
          <If when={bundleTitle(item(), lang()) !== p.bundle.name}>
            <Caption label={p.bundle.name} />
          </If>
          <If when={!!bundleSummary(item(), lang())}>
            <Caption label={bundleSummary(item(), lang())} />
          </If>
          <If when={!!p.store.management.incompatiblePlugins()[p.bundle.name]}>
            <Note text={t("与当前 DSH 版本不兼容", "Incompatible with this DSH version")} />
          </If>
          <If when={!!p.bundle.readOnlyReason}>
            <Note text={p.bundle.readOnlyReason!} />
          </If>
          <If when={!!p.bundle.error}>
            <Note
              error
              text={[p.bundle.error?.code, p.bundle.error?.diagnostic].filter(Boolean).join(" · ")}
            />
          </If>
        </View>
        <Slot
          name="plugins.bundle.activation"
          store={p.store}
          entryKey={p.bundle.name}
          owner={{ bundle: p.bundle }}
        />
        <Slot
          name="plugins.section.detail"
          store={p.store}
          entryKey={p.bundle.name}
          owner={{ bundle: p.bundle }}
        />
        <Slot name="plugins.detail.section" store={p.store} owner={{ bundle: p.bundle }} />
        <Slot name="plugins.bundle.settings" store={p.store} owner={{ bundle: p.bundle }} />
        <Slot
          name="plugins.bundle.config"
          store={p.store}
          entryKey={p.bundle.name}
          owner={{ bundle: p.bundle }}
        />
        <PluginComponents {...p} />
      </View>
    </Scroll>
  );
}
