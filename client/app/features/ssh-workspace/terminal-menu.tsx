import { cleanup, signal, Text } from "nsh";
import { Menu, MenuItem } from "nsh/base";
import { MenuLabel, menuItemLabel, menuItemLook, menuPopup } from "../../../components/gallery-ui";
import type { DshStore } from "../../../shared/app-store";
import { Action, Separator, Tool } from "../sessions/controls";
import { activeRemote, workspacePath } from "./active";
import type { Remote } from "./rpc";
import { terminalsFor, tmuxLabel } from "./terminal-session";

export function RemoteTerminalMenu(p: { store: DshStore; open: () => void }) {
  const t = (zh: string, en: string) => (p.store.settings().lang === "zh-CN" ? zh : en);
  const current = () => activeRemote(workspacePath(p.store));
  const sessions = signal<string[]>([]);
  const state = signal<"loading" | "ready" | "missing" | "failed">("loading");
  let owner: Remote | undefined;
  let request = 0;
  cleanup(() => request++);
  async function load() {
    const remote = current();
    if (!remote?.tmux) return;
    owner = remote;
    const id = ++request;
    state.set("loading");
    try {
      const result = await remote.call("termList", {});
      if (request !== id || remote !== current()) return;
      const tabs = terminalsFor(remote)?.tabs();
      sessions.set(
        result.sessions.filter(
          (name) => !tabs?.some((tab) => tab.tmux() === name && tab.running()),
        ),
      );
      state.set("ready");
    } catch (e) {
      if (request !== id || remote !== current()) return;
      state.set(String(e).includes("tmux/unavailable") ? "missing" : "failed");
    }
  }
  function spawn(name?: string) {
    if (!owner || owner !== current()) return;
    const group = terminalsFor(owner);
    if (!group) return;
    group.spawn(t("终端", "Terminal"), name);
    p.open();
  }

  return (
    <If when={current()?.tmux}>
      <Menu
        align="end"
        {...menuPopup()}
        trigger={
          <Tool
            compact
            name="history"
            testID="ssh-terminal-menu"
            label={t("新建或恢复终端（tmux）", "Create or resume a tmux terminal")}
          />
        }
        onOpenChange={({ open }) => {
          if (open) void load();
          else request++;
        }}
      >
        <If when={state() === "loading"}>
          <MenuLabel text={t("正在查找终端…", "Looking for terminals…")} />
        </If>
        <If when={state() === "ready"}>
          <Action
            testID="ssh-tmux-new"
            label={t("新建可恢复终端（tmux）", "New persistent terminal (tmux)")}
            onSelect={() => spawn("new")}
          />
          <MenuLabel
            text={t("关闭标签页后仍在服务器上运行。", "Keeps running when you close the tab.")}
          />
          <If when={sessions().length}>
            <Separator />
            <MenuLabel text={t("重新接入", "Resume")} />
            <Each of={sessions()} key={(name) => name}>
              {(name) => (
                <Action
                  testID={"ssh-tmux-resume-" + name()}
                  label={tmuxLabel(name())}
                  onSelect={() => spawn(name())}
                />
              )}
            </Each>
          </If>
        </If>
        <If when={state() === "missing" || state() === "failed"}>
          <MenuLabel
            text={
              state() === "missing"
                ? t("服务器上找不到 tmux。", "tmux is unavailable on this server.")
                : t("无法获取终端列表。", "Could not list terminals.")
            }
          />
          <MenuItem {...menuItemLook()} closeOnSelect={false} onSelect={() => void load()}>
            <Text style={menuItemLabel()}>{t("重试", "Retry")}</Text>
          </MenuItem>
          <Action
            testID="ssh-tmux-plain"
            label={t("新建普通终端", "New regular terminal")}
            onSelect={() => spawn()}
          />
        </If>
      </Menu>
    </If>
  );
}
