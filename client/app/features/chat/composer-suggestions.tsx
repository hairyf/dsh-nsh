import { PathLabel } from "../../../components/native/path-label";
import { isLocalPickerDevice, localWorkspace } from "../../../shared/workspace-access";
import { pathToken, sessionToken } from "../../../shared/prompt-images";
import { listedMentions, mentionAtCaret, sessionMatches } from "../../../shared/mentions";
import { computed, effect, keymap, linkedSignal, Overlay, Scroll, signal, Text, View, windowSize, type InputRef, type ScrollRef } from "nsh";
import { modalEscape } from "../../../components/native/modal-escape";
import { colors, finish, Icon, menuHighlight, Press, type IconName } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { FileEntry } from "../../../shared/domain-types";
import {
  groupSlashCommands,
  searchSlashCommands,
  type CommandSource,
} from "../../../shared/slash-commands";
import { activeRemote, isSshPath, workspacePath } from "../ssh-workspace/active";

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
  browse?: () => void;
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
  const focused = signal(false);
  const composing = signal(false);
  const selected = signal(0);
  const caret = signal<number | null>(null);
  const cwd = computed(() => workspacePath(store));
  const end = () => caret() ?? store.draft().length;
  const token = computed(() => {
    if (dismissed() || composing()) return null;
    return mentionAtCaret(store.draft(), end());
  });
  const query = computed(() => token()?.query.replace(/\\/g, "/") ?? null);

  // A new session or transport invalidates suggestions even when the user
  // typed the same query in the same project. Never search a local SSH marker.
  const lookup = computed(() => {
    const value = query();
    if (value === null) return null;
    const root = cwd();
    const session = store.activeSessionId();
    const ssh = isSshPath(root);
    if (ssh ? !isLocalPickerDevice(store) : !localWorkspace(store, root ?? "")) return null;
    const remote = ssh ? activeRemote(root) : undefined;
    if (ssh && (!remote || remote.closed())) return null;
    return { value, root, session, remote, device: store.deviceScope() };
  });
  const files = linkedSignal((): Pick<FileEntry, "path" | "name" | "isDir">[] => {
    lookup();
    return [];
  });
  effect(() => {
    const request = lookup();
    if (!request) return;
    const { value, root, remote } = request;
    let live = true;
    const current = () =>
      live && lookup() === request && (!remote || activeRemote(root) === remote);
    const list = async () => {
      const slash = value.lastIndexOf("/");
      if (!value || slash >= 0) {
        const path = value.slice(0, Math.max(0, slash));
        const prefix = value.slice(slash + 1).toLowerCase();
        const entries = remote
          ? (await remote.call("list", { path })).entries
              .filter(row => row.kind === "dir" || row.kind === "file")
              .map(row => ({ name: row.name, isDir: row.kind === "dir" }))
          : await store.requestAsync<FileEntry[]>("files/list", { cwd: root, path });
        return listedMentions(entries, path, prefix);
      }
      if (!remote) return store.requestAsync<FileEntry[]>("files/search", { cwd: root, query: value, limit: 60 });
      const { paths } = await remote.call("findFiles", { query: value });
      return paths.map(path => ({ path, name: path.slice(path.lastIndexOf("/") + 1), isDir: false }));
    };
    const timer = setTimeout(() => {
      if (!current()) return;
      void list().then(rows => {
        if (!current()) return;
        files.set(rows);
      }).catch(() => {
        // A disconnected workspace must not hide session suggestions.
      });
    }, value && !value.endsWith("/") ? 100 : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  });

  const edit = (value: string, position = value.length) => {
    if (store.sending?.()) return;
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
  const insert = (text: string) => {
    const draft = store.draft();
    const range = token();
    if (!range) return;
    const prefix = draft.slice(0, range.start) + text;
    edit(prefix + draft.slice(range.end), prefix.length);
  };
  const browse = (path: string) => insert((/\s|@/.test(path) ? '@"' : '@') + (path ? path + "/" : ""));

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
    if (store.sending?.() || dismissed() || composing()) return [];
    if (isSlashMode()) {
      return slashSections().flatMap((s) => s.items.map((entry) => entry.choice));
    }
    const term = query()?.toLowerCase();
    if (term === undefined) return [];
    const entries = files().map((file): Choice => ({
      key: "path:" + file.path,
      icon: file.isDir ? "folder" : "file",
      label: file.name,
      detail: file.path === file.name ? "" : file.path,
      choose: () => insert(pathToken(file.path) + (token()?.suffix ?? "") + " "),
      browse: file.isDir ? () => browse(file.path) : undefined,
    }));
    const sessions = sessionMatches(store, term)
      .map((row): Choice => ({
        key: "session:" + row.id,
        icon: "chat",
        label: row.title || row.id,
        detail: row.cwd || row.id,
        choose: () => insert(sessionToken(row.id, row.title) + " "),
      }));
    entries.splice(4, 0, ...sessions);
    return entries;
  });

  const dismiss = () => dismissed.set(true);
  const change = (value: string) => {
    store.draft.set(value);
    caret.set(null);
    dismissed.set(false);
    selected.set(0);
  };
  const move = (start: number, stop: number) => {
    if (start === stop && stop === end()) return;
    caret.set(start === stop ? stop : 0);
    selected.set(0);
  };
  const active = () => focused() && !composing() && !dismissed();
  modalEscape(() => active() && (query() !== null || !!choices().length), dismiss, true);
  effect(() => {
    if (!active()) return;
    const items = choices();
    const keys: Record<string, () => void> = {};
    const path = query();
    if (path?.endsWith("/")) keys.left = () => browse(path.split("/").slice(0, -2).join("/"));
    if (items.length) {
      const current = items[selected()] ?? items[0];
      keys.up = () => selected.update(i => (i + items.length - 1) % items.length);
      keys.down = () => selected.update(i => (i + 1) % items.length);
      keys.tab = current.browse ?? current.choose;
      if (current.browse) keys.right = current.browse;
    }
    if (Object.keys(keys).length) return keymap.bind(keys, { when: "always", overFocused: true });
  });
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
  return { choices, slashSections, isSlashMode, selected, focused, composing, dismiss, change, move, enter, mention, edit };
}

export function Suggestions(props: { state: ReturnType<typeof composerSuggestions>; anchor?: InputRef }) {
  const { state } = props;
  const maxListHeight = () => Math.max(180, Math.min(360, windowSize().height - 180));
  let scroll: ScrollRef | undefined;
  effect(() => {
    const index = state.selected();
    scroll?.scrollTo({ y: Math.max(0, (index + 1) * 34 - maxListHeight()), animated: false });
  });
  return (
    <If when={state.choices().length > 0}>
      <Overlay anchor={props.anchor} placement="top" align="start" offset={12} margin={10}
        onPressOutside={state.dismiss} onCancel={state.dismiss}>
        <If
          when={state.isSlashMode()}
          else={
            <View testID="app-slash-palette" style={{ ...finish.menu, width: Math.min(420, windowSize().width - 24), padding: 5, borderRadius: 16 }}>
              <Scroll ref={node => { scroll = node; }} style={{ maxHeight: maxListHeight() }}>
              <Each of={state.choices()} key={(choice) => choice.key}>
                {(choice, i) => (
                  <Press testID={state.selected() === i() ? "mention-selected" : undefined}
                    onPress={() => (choice().browse ?? choice().choose)()} hoverStyle={menuHighlight()}
                    style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 34, paddingHorizontal: 9, borderRadius: 8,
                      ...(state.selected() === i() ? menuHighlight() : {}) }}>
                    <Icon name={choice().icon} tint={colors.muted} size={16} />
                    <Text style={{ color: colors.text, maxWidth: "55%", numberOfLines: 1, fontSize: 13, fontWeight: "500" }}>{choice().label}</Text>
                    <If when={!!choice().detail}>
                      <View testID="mention-detail" style={{ flexShrink: 1, minWidth: 0, justifyContent: "center" }}>
                        <PathLabel path={choice().detail} passive />
                      </View>
                    </If>
                  </Press>
                )}
              </Each>
              </Scroll>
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
