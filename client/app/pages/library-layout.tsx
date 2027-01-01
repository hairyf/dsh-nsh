import { type JSX, platform, safeArea, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogTitle,
  fieldLook,
  fieldText,
  Icon,
  iconButtonGlyph,
  insetSurface,
  listRow,
  toastText,
} from "../../components/gallery-ui";
import type { translator } from "./layout";
import { Tool } from "../features/sessions/controls";
import { Dialog } from "../../components/native/dialog";
import { modalEscape } from "../../components/native/modal-escape";
import { DialogNotice } from "../ui/notice-toast";

export const libraryColumn = { width: "100%", maxWidth: 960, alignSelf: "center" } as const;

export function LibraryDialog(p: {
  title: string;
  id?: string;
  busy?: boolean;
  close: () => void;
  children: JSX.Element;
  footer: JSX.Element;
}) {
  const close = () => {
    if (!p.busy) p.close();
  };
  modalEscape(() => true, close);
  const card = platform.desktop;
  return (
    <Dialog
      open
      accessibilityLabel={p.title}
      animation={card ? "fade" : "slide"}
      closeOnEscape={!p.busy}
      closeOnBackdropPress={!p.busy}
      closeOnSwipe={!p.busy}
      backdropStyle={card ? backdrop() : undefined}
      onOpenChange={({ open }) => {
        if (!open) close();
      }}
      style={
        card
          ? { margin: "auto", width: 540, maxWidth: "94%", maxHeight: "90%" }
          : { flex: 1, width: "100%" }
      }
    >
      <View
        testID={p.id}
        style={
          card
            ? { ...dialogCard(), maxHeight: "100%", minHeight: 0 }
            : {
                flex: 1,
                gap: 14,
                backgroundColor: colors.background,
                paddingTop: safeArea().top + 16,
                paddingBottom: safeArea().bottom + 16,
                paddingLeft: safeArea().left + 16,
                paddingRight: safeArea().right + 16,
              }
        }
      >
        <Text style={{ ...dialogTitle(), numberOfLines: 2 }}>{p.title}</Text>
        <Scroll
          testID={p.id && p.id + "-body"}
          keyboardShouldPersistTaps="handled"
          smoothWheel
          bounces={false}
          style={card ? { flexShrink: 1, minHeight: 0 } : { flex: 1, minHeight: 0 }}
          contentStyle={{ gap: 12 }}
        >
          {p.children}
        </Scroll>
        {p.footer}
        <DialogNotice />
      </View>
    </Dialog>
  );
}

export function LibraryScroll(p: {
  id: string;
  compact: boolean;
  resize: (width: number) => void;
  initialY?: number;
  onScroll?: (y: number) => void;
  children: JSX.Element;
}) {
  return (
    <Scroll
      testID={p.id}
      class="bg-background"
      contentOffset={p.initialY ? { x: 0, y: p.initialY } : undefined}
      onScroll={p.onScroll ? (event) => p.onScroll?.(event.offset.y) : undefined}
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      contentStyle={{ paddingHorizontal: p.compact ? 16 : 32, paddingTop: 12, paddingBottom: 40 }}
    >
      <View
        testID={p.id + "-content"}
        style={{ ...libraryColumn, gap: 18 }}
        onLayout={({ bounds }) => p.resize(bounds.size.width)}
      >
        {p.children}
      </View>
    </Scroll>
  );
}

export function LibrarySearch(p: {
  id: string;
  value: string;
  hint: string;
  clear: string;
  focus: (focused: boolean) => void;
  change: (value: string) => void;
  submit?: () => void;
  children: JSX.Element;
}) {
  return (
    <View testID={p.id + "-row"} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <View
        testID={p.id + "-field"}
        {...fieldLook({ style: { flex: 1, minWidth: 0, gap: 8, paddingHorizontal: 10 } })}
      >
        <Icon name="search" {...iconButtonGlyph()} />
        <Input
          testID={p.id}
          value={p.value}
          placeholder={p.hint}
          accessibilityLabel={p.hint}
          autoCapitalize="none"
          autoCorrect={false}
          onFocus={() => p.focus(true)}
          onBlur={() => p.focus(false)}
          onChange={({ value }) => p.change(value)}
          onSubmit={p.submit}
          style={{ ...fieldText({ inWell: true }), flex: 1, minWidth: 0 }}
        />
        <If when={p.value}>
          <Tool compact name="close" label={p.clear} onPress={() => p.change("")} />
        </If>
      </View>
      {p.children}
    </View>
  );
}

function pairRows<T>(items: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return rows;
}

export function libraryExpansion() {
  const expanded = signal<Record<string, boolean>>({});
  return {
    active: (id: string) => !!expanded()[id],
    toggle: (id: string) => expanded.update((prev) => ({ ...prev, [id]: !prev[id] })),
  };
}

const initialCount = 8;

export function LibrarySection<T>(p: {
  id: string;
  title: string;
  description?: string;
  t: ReturnType<typeof translator>;
  expansion?: ReturnType<typeof libraryExpansion>;
  showAll?: boolean;
  actions?: JSX.Element;
  footer?: JSX.Element;
  items: T[];
  single: boolean;
  itemKey: (item: T) => string;
  render: (item: () => T) => JSX.Element;
}) {
  const expanded = () => p.expansion?.active(p.id);
  const visible = () =>
    !p.expansion || p.showAll || expanded() ? p.items : p.items.slice(0, initialCount);
  const remaining = () => p.items.length - initialCount;
  return (
    <View style={{ gap: 8, paddingTop: 6 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingHorizontal: 10 }}>
        <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, maxWidth: "100%", gap: 2 }}>
          <Text style={dialogTitle()}>{p.title}</Text>
          <If when={p.description}>
            <Text style={toastText()}>{p.description}</Text>
          </If>
        </View>
        <If when={p.actions}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", maxWidth: "100%", alignItems: "center", justifyContent: "flex-end", marginLeft: "auto", gap: 8 }}>
            {p.actions}
          </View>
        </If>
      </View>
      <View style={{ gap: 4 }}>
        <If
          when={p.single}
          else={
            <Each of={pairRows(visible())} key={(pair) => JSON.stringify(pair.map(p.itemKey))}>
              {(pair) => (
                <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 20 }}>
                  <Each of={pair()} key={(item) => p.itemKey(item)}>
                    {(item) => <View style={{ flex: 1, minWidth: 0 }}>{p.render(item)}</View>}
                  </Each>
                  <If when={pair().length === 1}>
                    <View style={{ flex: 1 }} />
                  </If>
                </View>
              )}
            </Each>
          }
        >
          <Each of={visible()} key={(item) => p.itemKey(item)}>
            {(item) => p.render(item)}
          </Each>
        </If>
      </View>
      <If when={p.expansion && !p.showAll && remaining() > 0}>
        <View style={{ alignSelf: "flex-start" }}>
          <Button
            testID={p.id}
            onPress={() => p.expansion?.toggle(p.id)}
            variant="ghost"
            size="small"
            label={
              expanded()
                ? p.t("收起", "Show less")
                : p.t("展开其余 " + remaining() + " 项", "Show " + remaining() + " more")
            }
          />
        </View>
      </If>
      {p.footer}
    </View>
  );
}

export function LibraryCard(p: { id: string; disableHover?: boolean; children: JSX.Element }) {
  const look = listRow({ first: true, disabled: () => !!p.disableHover });
  return (
    <View
      testID={p.id}
      hoverStyle={look.hoverStyle}
      style={{
        minWidth: 0,
        borderRadius: look.style.borderRadius,
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        paddingVertical: 4,
        paddingHorizontal: 10,
      }}
    >
      {p.children}
    </View>
  );
}

export function libraryCardButton(disabled?: () => boolean) {
  return listRow({
    first: true,
    disabled,
    style: { flexGrow: 1, flexShrink: 1, flexBasis: 158, gap: 12, minWidth: 0 },
  });
}

export function LibraryIcon(p: { children: JSX.Element }) {
  return (
    <View
      style={{
        ...insetSurface(),
        width: 36,
        height: 36,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {p.children}
    </View>
  );
}
