import {
  effect,
  platform,
  Scroll,
  signal,
  Text,
  View,
  type JSX,
  type ScrollRef,
  type ViewRef,
} from "nsh";
import { Button, Tab, Tabs } from "nsh/base";
import { alpha, colors, Icon, Tip } from "../../../components/gallery-ui";
import { titleBarHeight, workspaceHeader } from "../../shell/chrome";
import { row } from "./parts";

let nextStrip = 0;

export function WorkspaceTabStrip<T extends { key: string }>(p: {
  label: string;
  wide: boolean;
  titleRow?: boolean;
  startInset?: number;
  endInset?: number;
  entries: T[];
  activeKey?: string;
  onReorder?: (key: string, target: string) => void;
  renderTab: (entry: () => T) => JSX.Element;
  bindScroll?: (ref: ScrollRef) => void;
  add: JSX.Element;
  trailing: JSX.Element;
}) {
  const strip = ++nextStrip;
  function draggable(entry: () => T) {
    if (!p.onReorder) return p.renderTab(entry);
    const key = entry().key;
    let ref: ViewRef | undefined;
    const accepts = (value: unknown): value is { strip: number; key: string } =>
      !!value &&
      typeof value === "object" &&
      "strip" in value &&
      value.strip === strip &&
      "key" in value &&
      typeof value.key === "string" &&
      value.key !== key;
    effect(() => {
      if (p.activeKey !== key) return;
      const frame = requestAnimationFrame(() =>
        ref?.reveal({ horizontal: "nearest", animated: false }),
      );
      return () => cancelAnimationFrame(frame);
    });
    return (
      <View
        ref={(node) => {
          ref = node;
        }}
        dragValue={{ strip, key }}
        canDrop={accepts}
        onDrop={({ value }) => {
          if (accepts(value)) p.onReorder?.(value.key, key);
        }}
        class="rounded-full data-dragging:opacity-40 data-drag-over:opacity-70"
      >
        {p.renderTab(entry)}
      </View>
    );
  }
  return (
    <View
      desktop={{ windowDrag: !!p.titleRow }}
      style={{
        ...row,
        ...(p.titleRow ? { height: titleBarHeight() } : p.wide ? workspaceHeader : { height: 48 }),
        marginTop:
          (p.wide || platform.os === "windows") && p.titleRow === false ? titleBarHeight() : 0,
        paddingLeft: p.startInset ?? 8,
        paddingRight: p.endInset ?? 8,
        gap: 4,
        borderBottomWidth: 0.5,
        borderBottomColor: colors.line,
      }}
    >
      <Scroll
        horizontal
        ref={(ref) => p.bindScroll?.(ref)}
        scrollbar={false}
        style={{ flexShrink: 1, minWidth: 0 }}
        contentStyle={{ alignItems: "center" }}
      >
        <Tabs accessibilityLabel={p.label} style={{ ...row, gap: 3 }}>
          <Each of={p.entries} key={(entry) => entry.key}>
            {(entry) => draggable(entry)}
          </Each>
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
  availableWidth?: number;
  maxWidth?: number;
  onPress: () => void;
  close?: { testID: string; label: string; onPress: () => void };
}) {
  const hovering = signal(false);
  const iconOnly = () => p.availableWidth !== undefined && p.availableWidth < 66;
  const width = () => Math.min(p.maxWidth ?? 188, p.availableWidth ?? Infinity);
  let ref: ViewRef | undefined;
  effect(() => {
    if (!p.availableWidth || !p.selected) return;
    const frame = requestAnimationFrame(() =>
      ref?.reveal({ horizontal: "nearest", animated: false }),
    );
    return () => cancelAnimationFrame(frame);
  });
  const showClose = () => !!p.close && (hovering() || (!platform.desktop && p.selected));
  return (
    <Tab
      testID={p.testID}
      selected={p.selected}
      accessibilityLabel={p.title}
      ref={(node) => {
        ref = node;
      }}
      tooltip={p.availableWidth ? <Tip label={p.title} placement="bottom" /> : undefined}
      onMouseEnter={() => hovering.set(true)} onMouseLeave={() => hovering.set(false)}
      onPress={p.onPress} selectedStyle={{ backgroundColor: alpha(colors.text, .095) }}
      hoverStyle={{ backgroundColor: alpha(colors.text, .055) }}
      style={{ ...row, gap: 5, position: "relative", height: 30, borderRadius: 15,
        justifyContent: iconOnly() && !showClose() ? "center" : "flex-start",
        paddingHorizontal: iconOnly() ? 2 : 9,
        minWidth: iconOnly() ? 40 : 66,
        maxWidth: width(),
      }}
    >
      {p.icon}
      <If when={!iconOnly()}>
        <View
          style={{
            flexShrink: 1,
            maskImage: showClose()
              ? "linear-gradient(to left, transparent 14px, black 24px)"
              : undefined,
          }}
        >
          <Text
            style={{
              color: p.selected ? colors.text : colors.muted,
              fontSize: 13,
              fontWeight: "500",
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {p.title}
          </Text>
        </View>
      </If>
      <If when={showClose()}>
        <Button
          testID={p.close?.testID}
          accessibilityLabel={p.close?.label}
          onPress={() => p.close?.onPress()}
          style={{
            position: "absolute",
            right: iconOnly() ? 2 : 4,
            top: 5,
            width: 20,
            height: 20,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: alpha(colors.text, 0.09),
          }}
          hoverStyle={{ backgroundColor: alpha(colors.text, 0.18) }}
        >
          <Icon name="close" size={13} tint={colors.text} />
        </Button>
      </If>
    </Tab>
  );
}
