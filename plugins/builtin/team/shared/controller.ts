import { computed, linkedSignal, platform } from "nsh";
import type { ExtensionContext } from "../../../../client/inject/extension-context";
import type { TeamTask } from "../../../../client/shared/domain-types";
import { team } from "../meta";

export function controller(ctx: ExtensionContext) {
  const { store } = ctx;
  const zh = () => store.settings().lang === "zh-CN";
  const t = (cn: string, en: string) => (zh() ? cn : en);
  const title = () => t(team.title.zh, team.title.en);
  const active = store.activeSessionId;
  const draft = linkedSignal((): boolean | null => {
    store.deviceScope();
    return null;
  });
  const live = () => store.conversation().team;
  const enabled = () => (active() ? live().enabled : draft() === true);
  const available = () =>
    store.conversation().backend === "dsh" &&
    !store.sessions().find((row) => row.id === active())?.parentSessionId;
  const identity = computed(() => ({
    session: active(),
    device: store.deviceScope(),
    generation: store.draftGeneration(),
  }));
  const warning = linkedSignal(() => {
    identity();
    return "";
  });
  const confirming = linkedSignal(() => {
    identity();
    return false;
  });
  const busy = linkedSignal(() => {
    identity();
    return false;
  });
  const locked = () => busy() || store.syncing() || !!store.syncError() || store.sending();
  let disposed = false;
  ctx.effect(() => () => {
    disposed = true;
  });

  ctx.effect(() => {
    if (!active() && store.runtime().connected && draft() === null && available() && !warning()) {
      queueMicrotask(() => void load());
    }
  });

  async function load() {
    if (disposed || active() || busy() || draft() !== null) return;
    const request = identity();
    busy.set(true);
    warning.set("");
    try {
      const { enabled } = await ctx.request<{ enabled: boolean }>("team/default");
      if (!disposed && request === identity()) draft.set(enabled);
    } catch (err) {
      if (!disposed && request === identity()) warning.set(String(err));
    } finally {
      if (!disposed && request === identity()) busy.set(false);
    }
  }

  async function change(value: boolean, confirmed = false) {
    if (disposed || !available() || locked()) return;
    const sessionId = active();
    if (
      !value &&
      !confirmed &&
      sessionId &&
      (live().lastUsed || store.transcript().items.some((item) => item.role === "user"))
    ) {
      if (platform.idiom === "terminal") store.overlay.set("plugin:team");
      else confirming.set(true);
      return;
    }
    const request = identity();
    busy.set(true);
    warning.set("");
    try {
      const result = await ctx.request<{ defaultSaved: boolean }>(
        sessionId ? "team/update" : "team/default",
        {
          sessionId,
          enabled: value,
        },
      );
      if (disposed || request !== identity()) return;
      if (result.defaultSaved) draft.set(value);
      if (sessionId) store.refreshActiveTranscript();
      confirming.set(false);
      if (!result.defaultSaved) {
        const message = t(
          "本次会话已切换，无法确认新会话的默认值是否已保存",
          "Team mode changed for this session. Could not confirm the default was saved for new sessions.",
        );
        warning.set(message);
        store.showNotice(title(), message, "warning");
      }
    } catch (err) {
      if (disposed || request !== identity()) return;
      const message =
        t("设置保存失败，请重试：", "Could not save this setting. Try again: ") + String(err);
      warning.set(message);
      store.showNotice(title(), message, "error");
    } finally {
      if (!disposed && request === identity()) busy.set(false);
    }
  }
  const tasks = () =>
    active() && live().enabled ? live().tasks.filter((task) => task.status !== "deleted") : [];
  const status = (task: TeamTask) => {
    if (task.status === "completed") return t("已完成", "Completed");
    if (task.status === "in_progress") return t("进行中", "In progress");
    const blocked =
      task.ready == null
        ? task.dependsOn.some((id) =>
            tasks().some((other) => other.id === id && other.status !== "completed"),
          )
        : !task.ready;
    return blocked ? t("被依赖阻塞", "Blocked by dependencies") : t("待处理", "Pending");
  };
  function command(argument: string) {
    if (!active() || !available()) {
      store.showNotice("/team", t("请先打开主会话", "Open a root session first"), "warning");
      return false;
    }
    const mode = argument.trim().toLowerCase();
    if (mode === "on" || mode === "off") {
      if (locked()) return false;
      void change(mode === "on");
      return true;
    }
    if (mode && mode !== "status") {
      store.showNotice("/team", "/team [status|on|off]", "warning");
      return false;
    }
    const count = live().members.length;
    store.showNotice(
      "/team",
      (enabled() ? t("已开启", "On") : t("已关闭", "Off")) +
        " · " +
        count +
        t(" 位成员", " members"),
    );
    return true;
  }
  return {
    store,
    t,
    title,
    active,
    available,
    load,
    draft,
    enabled,
    change,
    busy,
    locked,
    confirming,
    warning,
    tasks,
    status,
    live,
    command,
  };
}

export type TeamController = ReturnType<typeof controller>;
