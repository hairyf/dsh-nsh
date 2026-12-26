import { signal, Text, type JSX } from "nsh";
import { Menu, MenuItem } from "nsh/base";
import { colors, Icon, menuItemLabel, menuItemLook, menuPopup } from "../gallery-ui";
import type { DshStore } from "../../shared/app-store";

export function ShellMenu(p: { store: DshStore; trigger: JSX.Element; spawn: (shell: string) => void; children?: JSX.Element; minWidth: number }) {
  const { store } = p;
  const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
  const state = signal<"empty" | "loading" | "failed">("empty");
  let request = 0;
  async function load() {
    const owner = store.deviceScope(), id = ++request;
    state.set("loading");
    try {
      const shells = await store.requestAsync<string[]>("terminal/shells");
      if (id !== request || owner !== store.deviceScope()) return;
      if (!Array.isArray(shells)) throw new Error("Invalid shell list");
      if (!store.shells().length) store.shells.set(shells);
      state.set("empty");
    } catch {
      if (id === request && owner === store.deviceScope()) state.set("failed");
    }
  }
  const status = () => state() === "loading" ? t("正在加载…", "Loading…") : state() === "failed"
    ? t("加载失败", "Could not load shells") : t("暂无可用终端", "No shells available");
  return <Menu align="end" margin={8} {...menuPopup({ minWidth: p.minWidth })} trigger={p.trigger}
    onOpenChange={({ open }) => {
      if (!open) { request++; state.set("empty"); }
      else if (!store.shells().length) void load();
    }}>
    <If when={!store.shells().length}>
      <MenuItem {...menuItemLook()} disabled><Text style={menuItemLabel()}>{status()}</Text></MenuItem>
      <If when={state() !== "loading"}>
        <MenuItem {...menuItemLook()} closeOnSelect={false} onSelect={() => void load()}>
          <Text style={menuItemLabel()}>{t("重试", "Retry")}</Text>
        </MenuItem>
      </If>
    </If>
    <Each of={store.shells()} key={s => s}>{shell =>
      <MenuItem testID={`terminal-shell-${shell()}`} accessibilityLabel={shell()} {...menuItemLook()} onSelect={() => {
        const selected = shell();
        store.selectShell(selected);
        p.spawn(selected);
      }}>
        <Text style={{ ...menuItemLabel(), flex: 1 }}>{shell()}</Text>
        <If when={store.preferredShell() === shell()}><Icon name="check" size={15} tint={colors.text} /></If>
      </MenuItem>}
    </Each>
    {p.children}
  </Menu>;
}
