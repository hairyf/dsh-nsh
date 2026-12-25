import { computed, effect, linkedSignal, Overlay, signal, Text, View, windowSize, type InputRef, type KeyEvent } from "nsh";
import { colors, finish, Icon, menuHighlight, Press, type IconName } from "../../../../components/gallery-ui/index";
import type { DshStore } from "../../../../shared/app-store";
import type { FileEntry } from "../../../../shared/domain-types";
import { searchSlashCommands, skillCommands } from "../../../../shared/slash-commands";

interface Choice {
  key: string;
  icon: IconName;
  label: string;
  detail: string;
  requiresArgument?: boolean;
  choose: () => void;
}

export function composerSuggestions(store: DshStore, editor: () => InputRef | undefined, submit: (value: string) => void, busy: () => boolean, commands = true) {
  const dismissed = signal(false);
  const composing = signal(false);
  const selected = signal(0);
  const caret = signal<number | null>(null);
  const cwd = computed(() => store.transcript().cwd);
  const skills = computed(() => skillCommands(store.skills()));
  const end = () => caret() ?? store.draft().length;
  const query = computed(() => {
    if (dismissed() || composing()) return null;
    const before = store.draft().slice(0, end());
    return /(?:^|\s)@([^\s@]*)$/.exec(before)?.[1] ?? null;
  });

  // Search returns workspace-relative paths. Keep results separate from the file browser.
  const files = linkedSignal((): FileEntry[] => { query(); cwd(); return []; });
  effect(() => {
    const value = query();
    if (value === null) return;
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
    const token = /\s/.test(path) ? `@"${path}"` : `@${path}`;
    const prefix = draft.slice(0, start) + token + " ";
    edit(prefix + draft.slice(end()), prefix.length);
  };
  const choices = computed((): Choice[] => {
    if (dismissed() || composing()) return [];
    const draft = store.draft();
    if (commands && /^\/[^\s/]*$/.test(draft)) {
      return searchSlashCommands(draft, store.settings().lang, skills()).slice(0, 6).map((cmd) => ({
        key: cmd.name,
        icon: "code",
        label: `/${cmd.name}`,
        detail: cmd.usage ? `${cmd.usage} · ${cmd.description}` : cmd.description,
        requiresArgument: cmd.usage?.startsWith("<"),
        choose: () => {
          if (cmd.usage || busy()) edit(`/${cmd.name} `);
          else submit(`/${cmd.name}`);
        },
      }));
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
      if (query() !== null || choice.requiresArgument) return choice.choose();
      // A partial match must never execute a different command on Return.
      if (value !== choice.label) return edit(choice.label + " ");
    }
    submit(value);
  };
  return { choices, selected, composing, dismiss, change, move, keyDown, enter, mention, edit };
}

export function Suggestions(props: { state: ReturnType<typeof composerSuggestions>; anchor?: InputRef }) {
  const { state } = props;
  return (
    <If when={state.choices().length > 0}>
      <Overlay anchor={props.anchor} placement="top" align="start" offset={12} margin={10}
        onPressOutside={state.dismiss} onCancel={state.dismiss}>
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
      </Overlay>
    </If>
  );
}
