import {
  cleanup,
  computed,
  effect,
  Notifications,
  platform,
  signal,
  untracked,
  UrlScheme,
} from "nsh";
import { NativeNotifications } from "dsh-native";
import { registeredAppPlugins, getActiveAppPlugins } from "../../../inject/app";
import type { DshStore } from "../../../shared/app-store";
import type { SessionSummary } from "../../../shared/contracts/models";
import { notificationEnabled } from "../../../shared/notification-settings";
import type { Modes } from "../../shell/modes";
import {
  decode,
  notificationId,
  type NotificationEvent,
  type NotificationTarget,
  type PublishNotification,
} from "../session-notifications";
import { responses, type Interactive } from "./actions";
import { classicActivity, type Activity } from "./activity";

function linkTarget(url: string) {
  try {
    const link = new URL(url);
    if (link.protocol !== "dshnsh:") return;
    if (link.host === "notice") return decode(link.searchParams.get("id") ?? "");
    const owner = link.searchParams.get("host"),
      session = link.searchParams.get("sessionId");
    if (link.host === "live" && owner && session)
      return { owner, mode: "classic", path: [session] };
  } catch {
    return;
  }
}

export function nativeNotifications(
  store: DshStore,
  modes: Modes,
  foreground: () => boolean,
  route: (target: NotificationTarget) => void,
) {
  const mobile = platform.os === "android" || platform.os === "ios";
  const chinese = () => store.settings().lang === "zh-CN";
  const filters = signal<(() => ((row: SessionSummary) => boolean) | null)[]>([]);
  effect(() => {
    const current = registeredAppPlugins(store)
      .filter((plugin) => plugin.notificationFilter)
      .map((plugin) => {
        const filter = signal<((row: SessionSummary) => boolean) | null>(null);
        const enabled = computed(
          () => store.engineReady() && getActiveAppPlugins(store).includes(plugin),
        );
        effect(() => {
          if (!enabled()) return;
          const check = plugin.notificationFilter!(store);
          untracked(() => filter.set(check));
          cleanup(() => filter.set(null));
        });
        return filter;
      });
    untracked(() => filters.set(current));
  });
  const allow = (row: SessionSummary) =>
    !modes.available().some((plugin) => plugin.modeSessionIds?.(store)?.has(row.id)) &&
    filters().every((filter) => filter()?.(row) !== false);
  const permitted = (id: string) =>
    store.sessions().some((row) => row.id === id && !row.archived && allow(row));
  const show = (event: Interactive) => {
    const zh = chinese();
    return NativeNotifications.show(
      JSON.stringify({
        id: notificationId(event.target),
        title: event.title,
        body: event.body,
        publicText: event.publicText ?? event.body,
        channel: event.urgent ? (zh ? "待处理请求" : "Requests") : zh ? "回复" : "Replies",
        urgent: event.urgent,
        actions: event.actions,
      }),
    );
  };
  const actions = responses(
    store,
    () => NativeNotifications.token(),
    show,
    (event) => route(event.target),
    permitted,
  );
  const token = NativeNotifications.token();
  let disposed = false;
  async function listen() {
    NativeNotifications.listen(token);
    while (!disposed) {
      const raw = await NativeNotifications.next(token);
      if (!raw || disposed) break;
      const { id, input } = JSON.parse(raw);
      const target = decode(id);
      if (target) route(target);
      else actions.action(id, input);
    }
  }
  if (platform.os === "windows" || platform.os === "macos" || platform.os === "ios") void listen();
  if (platform.os === "ios")
    cleanup(
      UrlScheme.on("open", ({ url }) => {
        const target = linkTarget(url);
        if (target) route(target);
      }),
    );
  const delivered = signal<NotificationEvent[]>([]);
  function deliver(event: NotificationEvent) {
    const interactive = actions.prepare(event);
    if (platform.os === "android")
      interactive.actions = interactive.actions.filter((action) => !action.placeholder);
    if (!interactive.actions.length && platform.os !== "android") return false;
    if (!show(interactive)) return false;
    const id = notificationId(event.target);
    delivered.update((items) => [
      ...items.filter((item) => notificationId(item.target) !== id).slice(-127),
      event,
    ]);
    return true;
  }
  effect(() => {
    const owner = store.deviceScope();
    const settings = store.settings();
    const ready = store.engineReady();
    store.transcript();
    actions.prune();
    const keep = delivered().filter((event) => {
      if (
        ready &&
        settings.notificationsEnabled &&
        event.target.owner === owner &&
        (!event.preference || notificationEnabled(settings, event.preference))
      ) {
        if (
          event.target.mode !== "classic" &&
          modes.available().some((plugin) => plugin.meta.id === event.target.mode)
        )
          return true;
        const id = event.target.path[0];
        if (
          event.target.mode === "classic" &&
          permitted(id) &&
          !(foreground() && store.activeSessionId() === id && !modes.active())
        ) {
          if (!event.requestId) return true;
          const chat = store.transcript();
          if (
            chat.sessionId === id &&
            [...chat.approvals, ...chat.questions].some((item) => item.eventId === event.requestId)
          )
            return true;
        }
      }
      const id = notificationId(event.target);
      if (platform.os === "windows") void Notifications.close(id);
      else NativeNotifications.show(JSON.stringify({ close: true, id }));
      return false;
    });
    if (keep.length !== delivered().length) untracked(() => delivered.set(keep));
  });
  const activity = signal<Activity | null>(null);
  function subscribe(publish: PublishNotification) {
    effect(() => {
      for (const plugin of registeredAppPlugins(store)) {
        const source = plugin.notifications;
        if (!source) continue;
        const enabled = computed(() => modes.available().includes(plugin));
        effect(() => {
          if (!enabled()) return;
          const owner = store.deviceScope();
          source.subscribe(
            store,
            owner,
            publish,
            mobile
              ? (item) =>
                  untracked(() => {
                    if (item || activity()?.target.mode === plugin.meta.id) activity.set(item);
                  })
              : undefined,
            foreground,
          );
        });
      }
    });
  }
  const clear = () => NativeNotifications.show(JSON.stringify({ live: true, close: true }));
  if (mobile) {
    const classic = signal<Activity | null>(null);
    const live = computed(
      () =>
        store.engineReady() && notificationEnabled(store.settings(), "live") && !modes.restoring(),
    );
    effect(() => {
      if (!live() || modes.active()) return;
      classicActivity(store, store.deviceScope(), foreground, allow, (value) =>
        untracked(() => classic.set(value)),
      );
      cleanup(() => classic.set(null));
    });
    let last = "";
    let refresh: ReturnType<typeof setInterval> | undefined;
    cleanup(() => clearInterval(refresh));
    effect(() => {
      const mode = modes.active()?.meta.id ?? "classic";
      const value = mode === "classic" ? classic() : activity();
      const current =
        live() && value?.target.owner === store.deviceScope() && value.target.mode === mode
          ? value
          : null;
      const zh = chinese();
      const key = JSON.stringify([
        current,
        zh,
        store.transcript().running,
        store.transcript().sessionId,
      ]);
      if (key === last) return;
      last = key;
      clearInterval(refresh);
      if (!current) {
        clear();
        return;
      }
      const { target, kind, requestId, title, text, publicText } = current;
      const id = notificationId(target);
      const sessionId = target.path[0];
      const buttons = actions.prepare(
        { target, title, body: text, kind: "approval", requestId, eventId: requestId ?? "" },
        true,
      ).actions;
      const canStop =
        mode === "classic" &&
        kind === "running" &&
        store.transcript().sessionId === sessionId &&
        store.transcript().running;
      const eventId = canStop
        ? actions.stop(
            sessionId,
            () =>
              live() &&
              last === key &&
              !modes.active() &&
              store.deviceScope() === target.owner &&
              store.transcript().sessionId === sessionId &&
              store.transcript().running,
          )
        : current.eventId;
      if (canStop && eventId) buttons.push({ id: eventId, label: zh ? "停止" : "Stop" });
      const payload = JSON.stringify({
        ...current,
        id,
        live: true,
        active: true,
        enabled: true,
        mode: current.template,
        sessionId,
        host: target.owner,
        channel: zh ? "实时活动" : "Live Activities",
        body: text,
        publicText,
        requestId: requestId ? buttons[0]?.id.split(":allowed-once")[0] : undefined,
        eventId,
        canStop,
        actions: buttons,
        deepLink: "dshnsh://notice?id=" + encodeURIComponent(id),
        labels: {
          stop: zh ? "停止" : "Stop",
          stale: zh ? "已暂停更新，打开应用查看" : "Not updating · open the app",
        },
      });
      NativeNotifications.show(payload);
      // Keep the Android timeout as a safeguard for a lost process, while a
      // long, quiet turn still owns its notification on a connected device.
      if (platform.os === "android" && (kind === "running" || kind === "waiting"))
        refresh = setInterval(() => NativeNotifications.show(payload), 120000);
    });
    cleanup(clear);
  }
  cleanup(() => {
    disposed = true;
    NativeNotifications.stop(token);
    actions.clear();
  });
  return { deliver, action: actions.action, allow, subscribe };
}
