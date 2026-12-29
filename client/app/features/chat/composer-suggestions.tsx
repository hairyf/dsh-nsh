import { localWorkspace } from "../../../shared/workspace-access";
import { pathToken } from "../../../shared/prompt-images";
import { computed, effect, linkedSignal, Overlay, Scroll, signal, Text, View, windowSize, type InputRef, type KeyEvent } from "nsh";
import { colors, finish, Icon, menuHighlight, Press, type IconName } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { FileEntry } from "../../../shared/domain-types";
import { groupSlashCommands, searchSlashCommands, type CommandSource } from "../../../shared/slash-commands";

interface Choice {
  key: string;
  icon: IconName;
  label: string;
  usage?: string;
  detail: string;
  source?: CommandSource;
  group?: string;
  groupLabel?: string;
  requiresArgument?: boolean;
  choose: () => void;
}

interface DisplaySection {
  id: string;
  label: string;
  items: { choice: Choice; flatIndex: number }[];
}

export function composerSuggestions(
  store: DshStore,
  editor: () => InputRef | undefined,
  submit: (value: string) => void,
  busy: () => boolean,
  commands = true,
) {
  const dismissed = signal(false);
  const composing = signal(false);
  const selected = signal(0);
  const caret = signal<number | null>(null);
  const cwd = computed(() => store.transcript().cwd);
  const end = () => caret() ?? store.draft().length;
  const query = computed(() => {
    if (dismissed() || composing()) return null;
    const before = store.draft().slice(0, end());
    return /(?:^|\s)@([^\s@]*)$/.exec(before)?.[1] ?? null;
  });

  // Search returns workspace-relative paths. Keep results separate from the file browser.
  // files/search is served locally, even for a paired gateway. Never use a
  // remote cwd as a client path or retain the previous device's matches.
  const source = computed(() => {
    const root = cwd();
    return query() !== null && localWorkspace(store, root ?? "") ? store.deviceScope() : null;
  });
  const files = linkedSignal((): FileEntry[] => { query(); cwd(); source(); return []; });
  effect(() => {
    const value = query();
    if (value === null || !source()) return;
    const root = cwd();
    const timer = setTimeout(() => {
      const result = store.call<FileEntry[]>("files/search", { cwd: root, query: value, limit: 6 });
      if (result) files.set(result);
    }, value ? 100 : 0);
    return () => clearTimeout(timer);
  });

  const edit = (value: string, position = value.length) => {
    selected.set(0);
    dismissed.set(false);
    store.draft.set(value);
    caret.set(position);
    editor()?.focus();
    editor()?.setSelection(position);
  };
  const mention = () => {
    const draft = store.draft();
    const before = draft.slice(0, end());
    const prefix = before + (before && !/\s$/.test(before) ? " @" : "@");
    edit(prefix + draft.slice(end()), prefix.length);
  };
  const insertPath = (path: string) => {
    const draft = store.draft();
    const start = draft.lastIndexOf("@", end() - 1);
    const prefix = draft.slice(0, start) + pathToken(path) + " ";
    edit(prefix + draft.slice(end()), prefix.length);
  };

  const isSlashMode = computed(() => {
    if (dismissed() || composing() || !commands) return false;
    return /^\/[^\s/]*$/.test(store.draft());
  });

  const slashSections = computed((): DisplaySection[] => {
    if (!isSlashMode()) return [];
    const draft = store.draft();
    const lang = store.settings().lang;
    const matched = searchSlashCommands(draft, lang, store.slashContributions()).filter(command => !command.terminalOnly);
    const grouped = groupSlashCommands(matched, lang);
    let flatIndex = 0;
    return grouped.map((g) => ({
      id: g.id,
      label: g.label,
      items: g.items.map((cmd) => {
        const isSkill = cmd.source === "skill";
        const choice: Choice = {
          key: `${cmd.source}:${cmd.name}`,
          icon: "code",
          label: isSkill ? cmd.name : `/${cmd.name}`,
          usage: !isSkill ? cmd.usage : undefined,
          detail: cmd.description,
          source: cmd.source,
          group: g.id,
          groupLabel: g.label,
          requiresArgument: cmd.usage?.startsWith("<"),
          choose: () => {
            if (isSkill || cmd.usage || busy()) edit(`/${cmd.name} `);
            else submit(`/${cmd.name}`);
          },
        };
        return { choice, flatIndex: flatIndex++ };
      }),
    }));
  });

  const choices = computed((): Choice[] => {
    if (dismissed() || composing()) return [];
    if (isSlashMode()) {
      return slashSections().flatMap((s) => s.items.map((entry) => entry.choice));
    }
    if (query() === null) return [];
    return files().map((file) => ({
      key: file.path,
      icon: file.isDir ? "folder" : "file",
      label: file.name,
      detail: file.path === file.name ? "" : file.path,
      choose: () => insertPath(file.path),
    }));
  });

  const dismiss = () => dismissed.set(true);
  const change = (value: string) => {
    store.draft.set(value);
    caret.set(null);
    dismissed.set(false);
    selected.set(0);
  };
  const move = (start: number, stop: number) => {
    caret.set(start === stop ? stop : 0);
    selected.set(0);
  };
  const keyDown = (e: KeyEvent) => {
    const n = choices().length;
    if (!n || !e.defaultPrevented || e.isComposing) return;
    if (e.key === "Tab") choices()[selected()]?.choose();
    else if (e.key === "Escape") dismiss();
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      selected.update((i) => (i + (e.key === "ArrowUp" ? n - 1 : 1)) % n);
    }
  };
  const enter = (value: string) => {
    const choice = choices()[selected()];
    if (choice && value === store.draft()) {
      if (query() !== null || choice.source === "skill" || choice.requiresArgument) return choice.choose();
      const expected = choice.label.startsWith("/") ? choice.label : `/${choice.label}`;
      // A partial match must never execute a different command on Return.
      if (value !== expected) return edit(expected + " ");
    }
    submit(value);
  };
  return { choices, slashSections, isSlashMode, selected, composing, dismiss, change, move, keyDown, enter, mention, edit };
}

export function Suggestions(props: { state: ReturnType<typeof composerSuggestions>; anchor?: InputRef }) {
  const { state } = props;
  const maxListHeight = () => Math.max(180, Math.min(360, windowSize().height - 180));
  return (
    <If when={state.choices().length > 0}>
      <Overlay anchor={props.anchor} placement="top" align="start" offset={12} margin={10}
        onPressOutside={state.dismiss} onCancel={state.dismiss}>
        <If
          when={state.isSlashMode()}
          else={
            <View testID="app-slash-palette" style={{ ...finish.menu, width: Math.min(420, windowSize().width - 24), padding: 5, borderRadius: 16 }}>
              <Each of={state.choices()} key={(choice) => choice.key}>
                {(choice, i) => (
                  <Press onPress={() => choice().choose()} hoverStyle={menuHighlight()}
                    style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 34, paddingHorizontal: 9, borderRadius: 8,
                      ...(state.selected() === i() ? menuHighlight() : {}) }}>
                    <Icon name={choice().icon} tint={colors.muted} size={16} />
                    <Text style={{ color: colors.text, maxWidth: "55%", numberOfLines: 1, fontSize: 13, fontWeight: "500" }}>{choice().label}</Text>
                    <Text style={{ flex: 1, color: colors.muted, fontSize: 12, numberOfLines: 1 }}>{choice().detail}</Text>
                  </Press>
                )}
              </Each>
            </View>
          }
        >
          <View
            testID="app-slash-palette"
            style={{
              ...finish.menu,
              width: Math.min(680, windowSize().width - 32),
              padding: 6,
              borderRadius: 16,
              overflow: "hidden",
            }}
          >
            <Scroll style={{ maxHeight: maxListHeight() }} contentStyle={{ gap: 2 }}>
              <Each of={state.slashSections()} key={(section) => section.id}>
                {(section) => (
                  <View style={{ gap: 1, paddingBottom: 4 }}>
                    <Text
                      style={{
                        color: colors.muted,
                        fontSize: 12,
                        lineHeight: 18,
                        paddingHorizontal: 10,
                        paddingTop: 6,
                        paddingBottom: 2,
                      }}
                    >
                      {section().label}
                    </Text>
                    <Each of={section().items} key={(entry) => entry.choice.key}>
                      {(entry) => (
                        <Press
                          onPress={() => entry().choice.choose()}
                          hoverStyle={menuHighlight()}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 12,
                            height: 34,
                            paddingHorizontal: 10,
                            borderRadius: 8,
                            ...(state.selected() === entry().flatIndex ? menuHighlight() : {}),
                          }}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0, maxWidth: "55%" }}>
                            <Text style={{ color: colors.text, fontSize: 13, fontWeight: "500", numberOfLines: 1 }}>
                              {entry().choice.label}
                            </Text>
                            <If when={!!entry().choice.usage}>
                              <Text style={{ color: colors.faint, fontSize: 12, numberOfLines: 1 }}>
                                {entry().choice.usage}
                              </Text>
                            </If>
                          </View>
                          <Text
                            style={{
                              flex: 1,
                              minWidth: 0,
                              color: colors.muted,
                              fontSize: 12,
                              textAlign: "right",
                              numberOfLines: 1,
                            }}
                          >
                            {entry().choice.detail}
                          </Text>
                        </Press>
                      )}
                    </Each>
                  </View>
                )}
              </Each>
            </Scroll>
          </View>
        </If>
      </Overlay>
    </If>
  );
}
