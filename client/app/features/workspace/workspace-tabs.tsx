import { platform, Scroll, signal, Text, View, type JSX, type ScrollRef } from "nsh";
import { Button, Tab, Tabs } from "nsh/base";
import { alpha, colors, Icon } from "../../../components/gallery-ui";
import { panelKeyInset, workspaceHeader } from "../../shell/chrome";
import { row } from "./parts";

export function WorkspaceTabStrip<T extends { key: string }>(p: {
  label: string;
  wide: boolean;
  // By default only wide strips reserve room for the external panel key.
  endInset?: number;
  entries: T[];
  renderTab: (entry: () => T) => JSX.Element;
  bindScroll?: (ref: ScrollRef) => void;
  add: JSX.Element;
  trailing: JSX.Element;
}) {
  return (
    <View style={{ ...row, ...(p.wide ? workspaceHeader : { height: 48 }), paddingLeft: 8,
      paddingRight: p.endInset ?? (p.wide ? panelKeyInset : 8), gap: 4, borderBottomWidth: .5, borderBottomColor: colors.line }}>
      <Scroll horizontal ref={ref => p.bindScroll?.(ref)} scrollbar={false}
        style={{ flexShrink: 1, minWidth: 0 }} contentStyle={{ alignItems: "center" }}>
        <Tabs accessibilityLabel={p.label} style={{ ...row, gap: 3 }}>
          <Each of={p.entries} key={entry => entry.key}>{entry => p.renderTab(entry)}</Each>
        </Tabs>
      </Scroll>
      {p.add}
      <View style={{ flex: 1 }} />
      {p.trailing}
    </View>
  );
}

export function WorkspaceTab(p: {
  testID: string;
  title: string;
  selected: boolean;
  icon: JSX.Element;
  maxWidth?: number;
  onPress: () => void;
  close?: { testID: string; label: string; onPress: () => void };
}) {
  const hovering = signal(false);
  const showClose = () => !!p.close && (hovering() || (!platform.desktop && p.selected));
  return (
    <Tab testID={p.testID} selected={p.selected} accessibilityLabel={p.title}
      onMouseEnter={() => hovering.set(true)} onMouseLeave={() => hovering.set(false)}
      onPress={p.onPress} selectedStyle={{ backgroundColor: alpha(colors.text, .095) }}
      hoverStyle={{ backgroundColor: alpha(colors.text, .055) }}
      style={{ ...row, gap: 5, position: "relative", height: 30, borderRadius: 15,
        paddingHorizontal: 9, minWidth: 66, maxWidth: p.maxWidth ?? 188 }}>
      {p.icon}
      <View style={{ flexShrink: 1, maskImage: showClose() ? "linear-gradient(to left, transparent 14px, black 24px)" : undefined }}>
        <Text style={{ color: p.selected ? colors.text : colors.muted, fontSize: 13, fontWeight: "500", numberOfLines: 1 }}>{p.title}</Text>
      </View>
      <If when={showClose()}>
        <Button testID={p.close?.testID} accessibilityLabel={p.close?.label} onPress={() => p.close?.onPress()}
          style={{ position: "absolute", right: 4, top: 5, width: 20, height: 20, borderRadius: 10,
            alignItems: "center", justifyContent: "center", backgroundColor: alpha(colors.text, .09) }}
          hoverStyle={{ backgroundColor: alpha(colors.text, .18) }}>
          <Icon name="close" size={13} tint={colors.text} />
        </Button>
      </If>
    </Tab>
  );
}
