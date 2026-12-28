import {
  batch,
  computed,
  keyboardFrame,
  platform,
  safeArea,
  Scroll,
  type ScrollRef,
  signal,
  Text,
  View,
} from "nsh";
import { Button as BaseButton, Tab, Tabs, Input, MenuItem } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import type { TerminalSessionInfo } from "../../shared/domain-types";
import {
  alpha,
  Button,
  colors,
  Icon,
  inputLook,
  menuItemLabel,
  menuItemLook,
  terminal,
  TERMINAL_ROW,
  Tip,
} from "../gallery-ui";
import { ShellMenu } from "./shell-menu";
import { TerminalScreen } from "./screen";

type Props = {
  store: DshStore;
  compact?: boolean;
  embedded?: boolean;
  back?: () => void;
  inset?: number;
};

export function TerminalPane(props: Props) {
  const { store } = props;
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  const active = computed(
    () =>
      store.terminals().find((s) => s.id === store.selectedTerminalId()) ?? store.terminals()[0],
  );
  const renaming = signal<string | null>(null);
  const target = () => store.terminals().find((s) => s.id === renaming());
  const title = signal("");
  const preferred = store.preferredShell;
  const hoverClose = platform.desktop && !terminal;
  const height = () => (terminal ? TERMINAL_ROW : props.compact ? 42 : 30);
  const hover = () => ({ backgroundColor: alpha(colors.text, 0.07) });
  const button = () =>
    ({
      height: height(),
      width: height(),
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 4,
    }) as const;
  let tabs: ScrollRef | undefined;
  const revealLast = () => {
    if (active()?.id === store.terminals().at(-1)?.id) tabs?.scrollToEnd({ animated: false });
  };
  const select = (id: string) => {
    renaming.set(null);
    store.selectedTerminalId.set(id);
  };
  function create(shell = preferred()) {
    const item = store.call<TerminalSessionInfo>("terminal/create", {
      shell,
      cwd: store.transcript().cwd ?? undefined,
    });
    if (!item) return;
    batch(() => {
      store.terminals.update((list) => [...list, item]);
      select(item.id);
    });
  }
  function edit(item: TerminalSessionInfo) {
    title.set(item.title);
    renaming.set(item.id);
  }
  function rename() {
    const item = target();
    if (!item) return;
    const id = item.id;
    const name = title().trim();
    if (!name || !store.call("terminal/rename", { id, title: name })) return;
    store.terminals.update((list) => list.map((s) => (s.id === id ? { ...s, title: name } : s)));
    renaming.set(null);
  }
  function close(id: string) {
    const index = store.terminals().findIndex((s) => s.id === id);
    if (index < 0 || !store.call("terminal/close", { id })) return;
    const remaining = store.terminals().filter((s) => s.id !== id);
    batch(() => {
      if (renaming() === id) renaming.set(null);
      if (active()?.id === id)
        store.selectedTerminalId.set((remaining[index] ?? remaining.at(-1))?.id ?? null);
      store.terminals.set(remaining);
    });
  }

  return (
    <View
      testID="terminal-pane"
      style={{
        flex: 1,
        minHeight: 0,
        gap: terminal ? 0 : 10,
        paddingHorizontal: terminal ? 0 : 10,
        paddingTop: terminal ? 0 : props.compact ? safeArea().top + 6 : 10,
        paddingBottom: terminal
          ? 0
          : props.compact
            ? Math.max(safeArea().bottom, keyboardFrame().height) + 4
            : 8,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 3,
          height: props.embedded ? 48 : height(),
          paddingRight: props.inset ?? 0,
        }}
      >
        <If when={props.back}>
          <BaseButton
            testID="terminal-back"
            accessibilityLabel={t("返回", "Back")}
            onPress={() => props.back?.()}
            style={button()}
            hoverStyle={hover()}
          >
            <Icon name="back" size={16} tint={colors.text} />
          </BaseButton>
        </If>
        <Scroll
          ref={(node) => {
            tabs = node;
          }}
          horizontal
          scrollbar={false}
          keyboardShouldPersistTaps="always"
          onLayout={revealLast}
          style={{ flexShrink: 1, minWidth: 0, height: height() }}
        >
          <Tabs
            accessibilityLabel={t("终端标签", "Terminal tabs")}
            style={{ flexDirection: "row", gap: 3 }}
            onLayout={revealLast}
          >
            <Each of={store.terminals()} key={(s) => s.id}>
              {(item) => {
                const selected = () => item().id === active()?.id;
                const hovering = signal(false);
                return (
                  <View
                    onMouseEnter={() => hovering.set(true)}
                    onMouseLeave={() => hovering.set(false)}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      borderRadius: 8,
                      height: height(),
                      backgroundColor: selected() ? alpha(colors.text, 0.08) : "transparent",
                    }}
                    hoverStyle={hover()}
                  >
                    <Tab
                      testID={`terminal-tab-${item().id}`}
                      accessibilityLabel={item().title}
                      selected={selected()}
                      tooltip={<Tip label={`${item().shell} · ${item().cwd}`} />}
                      onPress={() => select(item().id)}
                    >
                      <View
                        onLongPress={() => edit(item())}
                        onContextMenu={() => edit(item())}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 5,
                          height: height(),
                          paddingLeft: terminal ? 0 : 8,
                          paddingRight: hoverClose ? 8 : 0,
                          minWidth: hoverClose ? 56 : undefined,
                          maskImage:
                            hoverClose && hovering()
                              ? "linear-gradient(to left, transparent 22px, black 32px)"
                              : undefined,
                        }}
                      >
                        <If when={!terminal && selected()}>
                          <Icon name="terminal" size={14} tint={colors.text} />
                        </If>
                        <Text
                          style={{
                            fontSize: 12,
                            maxWidth: props.embedded ? 84 : 115,
                            numberOfLines: 1,
                            color: selected() ? colors.text : colors.muted,
                          }}
                        >
                          {item().title + (item().running ? "" : t(" · 已退出", " · Exited"))}
                        </Text>
                      </View>
                    </Tab>
                    <If when={!hoverClose || hovering()}>
                      <BaseButton
                        testID={`terminal-close-${item().id}`}
                        accessibilityLabel={`${t("关闭", "Close")} ${item().title}`}
                        onPress={() => close(item().id)}
                        hoverStyle={hover()}
                        style={{
                          ...button(),
                          width: props.compact && !hoverClose ? 36 : 20,
                          ...(hoverClose
                            ? ({
                                position: "absolute",
                                top: (height() - 20) / 2,
                                right: 2,
                                height: 20,
                              } as const)
                            : {}),
                        }}
                      >
                        <If when={!terminal} else={<Text>×</Text>}>
                          <Icon name="close" size={13} tint={colors.muted} />
                        </If>
                      </BaseButton>
                    </If>
                  </View>
                );
              }}
            </Each>
          </Tabs>
        </Scroll>
        <BaseButton
          testID="terminal-new"
          accessibilityLabel={t("新建终端", "New terminal")}
          tooltip={<Tip label={t("新建终端", "New terminal")} />}
          onPress={() => create()}
          style={button()}
          hoverStyle={hover()}
        >
          <If when={!terminal} else={<Text>+</Text>}>
            <Icon name="plus" size={16} tint={colors.muted} />
          </If>
        </BaseButton>
        <ShellMenu
          store={store}
          minWidth={154}
          spawn={create}
          trigger={
            <BaseButton
              testID="terminal-shells"
              accessibilityLabel={t("选择终端", "Choose shell")}
              style={{ ...button(), width: props.compact ? 38 : 22 }}
              hoverStyle={hover()}
            >
              <If when={!terminal} else={<Text>Shell</Text>}>
                <Icon name="chevron-down" size={14} tint={colors.muted} />
              </If>
            </BaseButton>
          }
        >
          <If when={active()}>
            <MenuItem testID="terminal-rename" onSelect={() => edit(active()!)} {...menuItemLook()}>
              <Text style={menuItemLabel()}>{t("重命名当前终端", "Rename terminal")}</Text>
            </MenuItem>
          </If>
        </ShellMenu>
      </View>
      <If when={target()}>
        <View class="flex-row items-center gap-1">
          <Input
            {...inputLook({ style: { flex: 1 } })}
            autoFocus
            selectTextOnFocus
            value={title()}
            onSubmit={rename}
            onChange={(e) => title.set(e.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") renaming.set(null);
            }}
          />
          <Button
            label={t("取消", "Cancel")}
            size="small"
            variant="ghost"
            onPress={() => renaming.set(null)}
          />
          <Button label={t("保存", "Save")} size="small" onPress={rename} />
        </View>
      </If>
      <If when={!active()}>
        <View class="flex-1 items-center justify-center">
          <Button
            icon="terminal"
            variant="ghost"
            label={t("新建终端", "New terminal")}
            onPress={() => create()}
          />
        </View>
      </If>
      <Each of={active() ? [active()!] : []} key={(s) => s.id}>
        {(session) => (
          <TerminalScreen
            store={store}
            session={session}
            compact={props.compact}
            embedded={props.embedded}
          />
        )}
      </Each>
    </View>
  );
}
