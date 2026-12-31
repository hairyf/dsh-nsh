import { type JSX, platform, Scroll, signal, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { Button, colors, focusRing, Icon, inputLook, narrowWindow, plainRow, Press, pressFade, pressTransition, RowLabel, switchLook, Toggle } from "../../components/gallery-ui/index";
import { Glyph, type GlyphName } from "../features/sessions/controls";
import type { DshStore } from "../../shared/app-store";
import type { AppPage } from "../types/navigation";

export interface PageProps {
  store: DshStore;
  navigate: (page: AppPage) => void;
  compact: boolean;
}

export function translator(store: DshStore) {
  return (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
}

export function mutate(store: DshStore, action: string, params: Record<string, unknown>) {
  if (store.call(action, params) == null) return false;
  store.refreshBootstrap();
  return true;
}

export function lines(value: string) {
  return value.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
}

export function Page(p: { id: string; compact: boolean; title: string; subtitle?: string; actions?: JSX.Element; toolbar?: JSX.Element; children: JSX.Element; wide?: boolean }) {
  const column = () => ({
    width: "100%" as const, maxWidth: p.wide ? 1048 : 804, alignSelf: "center" as const,
    paddingHorizontal: p.compact ? 16 : 24, gap: 20,
  });
  const header = () => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
      <View style={{ flexGrow: 1, flexBasis: p.compact ? 150 : 170, minWidth: 0, gap: 5 }}>
        <Text style={{ fontSize: p.compact ? 23 : 27, fontWeight: "600", letterSpacing: -0.5, color: colors.text }}>{p.title}</Text>
        <If when={p.subtitle}><Note text={p.subtitle!} /></If>
      </View>
      {p.actions}
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <If when={!!p.toolbar}>
        <View style={{ ...column(), paddingTop: p.compact ? 18 : 36 }}>
          {header()}
          {p.toolbar}
        </View>
      </If>
      <Scroll testID={`app-${p.id}-page`} keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
        <View style={{ ...column(), paddingTop: p.toolbar ? 20 : p.compact ? 18 : 36, paddingBottom: 72 }}>
          <If when={!p.toolbar}>{header()}</If>
          {p.children}
        </View>
      </Scroll>
    </View>
  );
}

export function Note(p: { text: string; error?: boolean }) {
  return <Text style={{ fontSize: 13, lineHeight: 19, color: p.error ? colors.danger : colors.muted }}>{p.text}</Text>;
}

export function Actions(p: { children: JSX.Element; end?: boolean }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: p.end ? "flex-end" : "flex-start", gap: 8 }}>{p.children}</View>;
}

export function SettingsRow(p: { label: string; detail?: string; first?: boolean; inline?: boolean; controlWidth?: number; children: JSX.Element }) {
  // A settings card can be narrower than the window when a sidebar is visible.
  const narrow = signal(narrowWindow());
  const horizontal = () => p.inline || (platform.desktop && !narrow());
  return (
    <View onLayout={({ bounds }) => narrow.set(bounds.size.width < 600)} style={{
      ...plainRow({ first: p.first }),
      flexDirection: horizontal() ? "row" : "column",
      alignItems: horizontal() ? "center" : "stretch",
      paddingHorizontal: 16,
      paddingVertical: p.detail ? 14 : 10,
    }}>
      <View style={{ flexDirection: "row", flex: horizontal() ? 1 : undefined, minWidth: 0 }}>
        <RowLabel strong label={p.label} detail={p.detail} />
      </View>
      <View style={{ width: horizontal() ? p.controlWidth : "100%", maxWidth: horizontal() ? "62%" : "100%", minWidth: 0 }}>
        {p.children}
      </View>
    </View>
  );
}

const entryStyle = { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 46, paddingHorizontal: 10, paddingVertical: 9, borderRadius: 8 } as const;
const entryHover = () => ({ backgroundColor: colors.raised });

export function Entry(p: { icon: GlyphName; title: string; detail?: string; onPress: () => void; trailing?: JSX.Element; expanded?: boolean; external?: boolean; testID?: string }) {
  return (
    <View>
      <Press testID={p.testID} accessibilityLabel={p.title} onPress={p.onPress} hoverStyle={entryHover()} style={entryStyle}>
        <Glyph name={p.icon} size={18} tint={colors.text} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontSize: 14, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>{p.title}</Text>
          <If when={p.detail}><Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 2 }}>{p.detail}</Text></If>
        </View>
        {p.trailing}
        <Icon name={p.external ? "external" : p.expanded ? "chevron-down" : "chevron"} size={16} tint={colors.faint} />
      </Press>
    </View>
  );
}

export function SwitchEntry(p: { icon: GlyphName; title: string; checked: boolean; disabled: boolean; change: (checked: boolean) => void; testID: string }) {
  return (
    <Switch {...switchLook(() => p.checked)} testID={p.testID} accessibilityLabel={p.title}
      checked={p.checked} disabled={p.disabled} onChange={({ checked }) => p.change(checked)}
      style={{ ...entryStyle, flexDirection: "row-reverse", ...pressTransition("background-color, border-color"), cursor: p.disabled ? "default" : "pointer" }}
      hoverStyle={p.disabled ? undefined : entryHover()} activeStyle={pressFade} focusVisibleStyle={focusRing()} disabledStyle={{ opacity: 0.4 }}>
      <Text style={{ flex: 1, fontSize: 14, fontWeight: "500", color: colors.text }}>{p.title}</Text>
      <Glyph name={p.icon} size={18} tint={colors.text} />
    </Switch>
  );
}

export function Field(p: { label?: string; hint?: string; value: string; change: (value: string) => void; secret?: boolean; multiline?: boolean; testID?: string }) {
  const look = inputLook({ multiline: p.multiline, style: p.multiline ? { height: 106 } : undefined });
  return (
    <View style={{ gap: 6 }}>
      <If when={p.label}><Note text={p.label!} /></If>
      <Input {...look} testID={p.testID} accessibilityLabel={p.label ?? p.hint} value={p.value} placeholder={p.hint}
        masked={p.secret} multiline={p.multiline} autoCapitalize="none" autoCorrect={false} onChange={({ value }) => p.change(value)} />
    </View>
  );
}

export function Preference(p: { label: string; value: boolean; change: (value: boolean) => void }) {
  return <View style={{ flexDirection: "row", gap: 12, minHeight: 34, alignItems: "center" }}>
    <Text style={{ flex: 1, fontSize: 14, color: colors.text }}>{p.label}</Text>
    <Toggle value={p.value} label={p.label} onChange={p.change} />
  </View>;
}

export function Save(p: { store: DshStore; valid: boolean; save: () => void; cancel: () => void }) {
  const t = translator(p.store);
  return <Actions>
    <Button label={t("保存", "Save")} disabled={!p.valid} onPress={p.save} />
    <Button label={t("取消", "Cancel")} variant="ghost" onPress={p.cancel} />
  </Actions>;
}

export function Remove(p: { store: DshStore; remove: () => void }) {
  const t = translator(p.store);
  const confirm = signal(false);
  return <Actions>
    <Button label={confirm() ? t("确认移除", "Confirm removal") : t("移除", "Remove")} variant={confirm() ? "danger" : "ghost"}
      onPress={() => { if (confirm()) p.remove(); confirm.set(!confirm()); }} />
    <If when={confirm()}><Button label={t("取消", "Cancel")} variant="ghost" onPress={() => confirm.set(false)} /></If>
  </Actions>;
}
