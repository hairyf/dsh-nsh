import { cleanup, colorScheme, effect, Scroll, Text, View } from "nsh";
import { Terminal, type TerminalRef } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import type { TerminalSessionInfo } from "../../shared/domain-types";
import type { RpcResult } from "../../shared/contracts/rpc";
import { alpha, colors, Icon, type IconName, Press, terminal } from "../gallery-ui/index";

// ANSI 0–7, then 8–15. PSReadLine uses bright yellow for commands and gray for arguments.
const lightPalette = {
  ansi: [
    "#16181d", "#ac2334", "#176b38", "#795600", "#1857ac", "#85379a", "#006873", "#485462",
    "#626b77", "#c12137", "#10783d", "#925900", "#125fc4", "#9632a4", "#00727e", "#303946",
  ],
};

const MOBILE_KEYS: { label: string; icon?: IconName; data: string; clear?: boolean }[] = [
  { label: "Esc", data: "\x1b" },
  { label: "Tab", data: "\t", clear: true },
  { label: "Enter", icon: "enter", data: "\r", clear: true },
  { label: "Ctrl+C", data: "\x03", clear: true },
  { label: "Ctrl+D", data: "\x04", clear: true },
  { label: "Up", icon: "arrow-up", data: "\x1b[A" },
  { label: "Down", icon: "arrow-down", data: "\x1b[B" },
  { label: "Left", icon: "arrow-left", data: "\x1b[D" },
  { label: "Right", icon: "arrow-right", data: "\x1b[C" },
  { label: "|", data: "|" },
  { label: "/", data: "/" },
  { label: "-", data: "-" },
  { label: "~", data: "~" },
];

export const terminalPane = { flex: 1, minHeight: 0, padding: 8 } as const;

export function TerminalScreen(props: { store: DshStore; session: () => TerminalSessionInfo; compact?: boolean; embedded?: boolean }) {
  const { store, session } = props;
  const id = session().id;
  let cols = session().cols, rows = session().rows;
  let screen: TerminalRef | undefined;
  let offset = 0;
  let ready = false;
  let mounted = true;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;

  function pull() {
    if (!mounted || !screen || !ready) return;
    const chunk = store.call<RpcResult<"terminal/read">>("terminal/read", { id, offset });
    if (!chunk) return;
    if (chunk.reset) screen.reset();
    if (chunk.data) screen.write(chunk.data);
    offset = chunk.offset;
    const cur = session();
    if (cur.running !== chunk.running || cur.title !== chunk.title) {
      store.terminals.update((list) => list.map((item) => item.id === id
        ? { ...item, running: chunk.running, title: chunk.title, cols: chunk.cols, rows: chunk.rows }
        : item));
    }
  }

  function sendRaw(data: string, clearInput = false) {
    if (!session().running || !data) return;
    store.call("terminal/write", { id, data });
    if (clearInput) screen?.clearInput();
    clearTimeout(flushTimer);
    flushTimer = setTimeout(pull, 18);
  }

  function resize(size: { cols: number; rows: number }) {
    if (!size.cols || !size.rows) return;
    const first = !ready;
    ready = true;
    if (session().running && (first || cols !== size.cols || rows !== size.rows)) {
      if (store.call("terminal/resize", { id, ...size })) ({ cols, rows } = size);
    }
    pull();
    if (first) screen?.focus();
  }

  effect(() => {
    if (!session().running) return;
    const timer = setInterval(pull, 45);
    return () => clearInterval(timer);
  });

  cleanup(() => {
    mounted = false;
    clearTimeout(flushTimer);
  });

  return (
    <View class="flex-1" style={{ minHeight: 0 }}>
        <Terminal
          ref={(ref) => { screen = ref; }}
          testID="terminal-output"
          palette={colorScheme() === "light" ? lightPalette : null}
          cursorBlink
          cursorClass="bg-foreground/50"
          readOnly={!session().running}
          fontSize={props.embedded ? 12 : 13}
          lineHeight={props.embedded ? 17 : 18}
          onData={({ data }) => sendRaw(data)}
          onResize={resize}
          accessibilityLabel={session().title}
          class="flex-1"
        />
      <If when={props.compact && !terminal && session().running}>
        <Scroll horizontal scrollbar={false} keyboardShouldPersistTaps="always" style={{ flexGrow: 0, height: 44 }}>
          <View testID="terminal-mobile-keys" style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}>
            <Each of={MOBILE_KEYS} key={(k) => k.label}>
              {(k) => (
                <Press
                  accessibilityLabel={k().label}
                  onPress={() => { sendRaw(k().data, k().clear); screen?.focus(); }}
                  style={{
                    height: 40,
                    minWidth: 42,
                    paddingHorizontal: 10,
                    borderRadius: 8,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: alpha(colors.text, 0.08),
                  }}
                >
                  <If when={k().icon} else={<Text style={{ fontFamily: "monospace", fontSize: 12, fontWeight: "600", color: colors.text }}>{k().label}</Text>}>
                    <Icon name={k().icon!} size={16} tint={colors.text} />
                  </If>
                </Press>
              )}
            </Each>
          </View>
        </Scroll>
      </If>
    </View>
  );
}
