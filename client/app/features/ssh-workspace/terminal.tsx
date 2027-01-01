import { cleanup, colorScheme, effect, Text, View } from "nsh";
import { Terminal, type TerminalRef } from "nsh/base";
import { Button, colors, Spinner, Tip } from "../../../components/gallery-ui";
import type { DshStore } from "../../../shared/app-store";
import type { SshTerminalSession } from "./terminal-session";

export function SshTerminal(p: { session: SshTerminalSession; store: DshStore; active: boolean }) {
  const t = (zh: string, en: string) => (p.store.settings().lang === "zh-CN" ? zh : en);
  const { remote, error, running, busy, exited, open, send, attach, setTitle, tmux } = p.session;
  let screen: TerminalRef | undefined;
  let detach: (() => void) | undefined;
  function resize(size: { cols: number; rows: number }) {
    if (!screen || !size.cols || !size.rows) return;
    detach ??= attach(screen, () => p.active);
    if (p.active) p.session.resize(size);
  }
  cleanup(() => detach?.());
  effect(() => {
    if (!p.active || !running() || remote.closed()) return;
    const timer = setTimeout(() => screen?.focus(), 0);
    return () => clearTimeout(timer);
  });
  const message = () => {
    if (error().includes("too many open terminals"))
      return t("请先关闭一个终端再重试。", "Close another terminal and try again.");
    if (error())
      return running()
        ? t("终端通信失败", "Terminal communication failed")
        : t("无法连接到终端", "Could not connect to the terminal");
    if (tmux())
      return t("tmux 连接已断开或会话已结束。", "tmux disconnected or the session ended.");
    const code = exited()?.code;
    return code == null
      ? t("终端已退出", "Terminal exited")
      : t("已退出，退出码 ", "Exited with code ") + code;
  };
  return (
    <View class="flex-1" style={{ minHeight: 0 }}>
      <Terminal
        ref={(r) => {
          screen = r;
        }}
        testID={p.active ? "ssh-terminal" : undefined}
        class="flex-1"
        fontSize={12}
        lineHeight={17}
        palette={
          colorScheme() === "light"
            ? {
                ansi: [
                  "#16181d",
                  "#ac2334",
                  "#176b38",
                  "#795600",
                  "#1857ac",
                  "#85379a",
                  "#006873",
                  "#485462",
                  "#626b77",
                  "#c12137",
                  "#10783d",
                  "#925900",
                  "#125fc4",
                  "#9632a4",
                  "#00727e",
                  "#303946",
                ],
              }
            : null
        }
        accessibilityLabel={t("终端", "Terminal")}
        readOnly={!p.active || !running() || remote.closed()}
        onTitleChange={({ title }) => setTitle(title)}
        cursorClass="bg-foreground/50"
        onResize={resize}
        onData={({ data }) => {
          void send(data);
        }}
        cursorBlink
      />
      <If when={busy()}>
        <View style={{ position: "absolute", top: 8, right: 8 }}>
          <Spinner size={14} tint={colors.muted} />
        </View>
      </If>
      <If when={!remote.closed() && (error() || exited())}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}>
          <View
            style={{ flex: 1, minWidth: 0 }}
            tooltip={error() ? <Tip label={error()} /> : undefined}
          >
            <Text style={{ fontSize: 13, color: error() ? colors.danger : colors.muted }}>
              {message()}
            </Text>
          </View>
          <If when={!running()}>
            <Button
              testID="ssh-terminal-start"
              size="small"
              variant="secondary"
              label={
                tmux() && tmux() !== "new"
                  ? t("重新接入", "Reattach")
                  : error()
                    ? t("重试", "Retry")
                    : t("重新启动", "Restart")
              }
              onPress={() => void open()}
            />
          </If>
        </View>
      </If>
    </View>
  );
}
