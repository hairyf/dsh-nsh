import { batch, cleanup, effect, lifecycle, platform, signal, Storage, untracked } from "nsh";
import type { DshStore } from "../../../../../client/shared/app-store";
import { isLocalPickerDevice } from "../../../../../client/shared/workspace-access";
import { botApi, type Team } from "../../shared/api";
import {
  cleanSemver,
  compareSemver,
  eligible,
  parseFeed,
  type Announcement,
} from "../../shared/news/announcements";
import { readFeed, refreshFeed, pollInterval, type Feed } from "../../shared/news/feed";
import { releaseFor, shouldShowRelease } from "../../shared/news/releases";

// The public feed is identical across connections. Preferences and acknowledgements are local to a connection.
const cacheKey = "ds-bot.news.feed";
interface HostStatus {
  enabled: boolean;
  effectiveEnabled: boolean;
  disabledByEnv?: string;
  checkedAt?: number;
  pending: Announcement[];
  active: Announcement[];
}
type Release = { current: string; pending?: string[] };

function createNews(store: DshStore, scope: string) {
  const api = botApi(store);
  const seenKey = "ds-bot.news.version." + scope;
  const enabledKey = "ds-bot.news.enabled." + scope;
  const dismissedKey = "ds-bot.news.dismissed." + scope;
  const local = isLocalPickerDevice(store);
  const enabled = signal(true),
    locked = signal(false),
    busy = signal(false),
    failed = signal(false),
    ready = signal(false);
  const notices = signal<Announcement[]>([]);
  const dismissed = signal<string[]>([]);
  const version = signal("");
  const checkedAt = signal(0);
  const pendingRelease = signal("");
  const readOnly = signal(false);
  const pending = () => notices().filter((item) => !dismissed().includes(item.id));
  let cache: Feed | undefined;
  let stopped = false;
  let request: AbortController | undefined;
  let seen: string | null = null;
  let lastRefresh = 0;
  let claim = "";
  const alive = () =>
    !stopped && store.deviceScope() === scope && local === isLocalPickerDevice(store);
  function apply(status: HostStatus) {
    if (!alive() || !status || !Array.isArray(status.active) || !Array.isArray(status.pending))
      return;
    const active = parseFeed({ schemaVersion: 1, announcements: status.active });
    const unread = new Set(status.pending.map((item) => item.id));
    batch(() => {
      locked.set(!!status.disabledByEnv);
      enabled.set(status.effectiveEnabled === true);
      notices.set(status.effectiveEnabled ? active : []);
      dismissed.set(active.filter((item) => !unread.has(item.id)).map((item) => item.id));
      checkedAt.set(status.checkedAt ?? 0);
      ready.set(true);
    });
  }
  function updateFeed() {
    notices.set(enabled() && cache ? eligible(cache.entries, version(), platform.os) : []);
  }
  async function load() {
    if (!alive() || busy()) return;
    if (ready()) return refresh(true);
    failed.set(false);
    try {
      if (local) {
        const installed = cleanSemver(
          store.management.bundles()?.find((bundle) => bundle.name === "ds-bot")?.version,
        );
        if (installed && compareSemver(installed, "0.5.0-alpha.1") < 0) {
          enabled.set(false);
          locked.set(true);
          ready.set(true);
          return;
        }
        lastRefresh = Date.now();
        const status = await api.call<HostStatus>("announcement-status", {});
        if (!ready() || (!busy() && (status.checkedAt ?? 0) > checkedAt())) apply(status);
      } else {
        const [pref, raw, ids, last] = await Promise.all(
          [enabledKey, cacheKey, dismissedKey, seenKey].map((key) => Storage.getItem(key)),
        );
        if (!alive()) return;
        cache = readFeed(raw);
        seen = cleanSemver(last);
        enabled.set(pref !== "off");
        checkedAt.set(cache?.fetchedAt ?? 0);
        dismissed.set(ids?.split(",").filter(Boolean).slice(-200) ?? []);
        updateFeed();
        ready.set(true);
      }
    } catch {
      if (alive()) failed.set(true);
    }
  }
  async function refresh(manual: boolean) {
    if (!alive() || busy() || !enabled()) return;
    if (!local) updateFeed();
    const now = Date.now();
    if (!manual && now - lastRefresh < pollInterval && lastRefresh <= now) return;
    if (
      !manual &&
      !local &&
      cache &&
      now - cache.fetchedAt < pollInterval &&
      cache.fetchedAt <= now
    )
      return;
    lastRefresh = now;
    const controller = new AbortController();
    request = controller;
    busy.set(true);
    failed.set(false);
    try {
      if (local) {
        const value = await api.call<HostStatus>(
          manual ? "announcement-refresh" : "announcement-status",
          manual ? { force: true } : {},
        );
        if (!controller.signal.aborted) apply(value);
      } else {
        const next = await refreshFeed(cache, controller.signal);
        if (!alive() || controller.signal.aborted) return;
        cache = next;
        checkedAt.set(cache.fetchedAt);
        updateFeed();
        await Storage.setItem(cacheKey, JSON.stringify(next));
      }
    } catch {
      if (alive() && !controller.signal.aborted) failed.set(true);
    } finally {
      if (request === controller) {
        request = undefined;
        busy.set(false);
      }
    }
  }
  function cancel() {
    if (!request) return;
    request.abort();
    request = undefined;
    lastRefresh = 0;
    busy.set(false);
  }
  async function setEnabled(next: boolean) {
    if (!alive() || locked() || !ready() || enabled() === next || (local && readOnly())) return;
    cancel();
    busy.set(true);
    failed.set(false);
    try {
      if (local) apply(await api.call<HostStatus>("announcement-set", { enabled: next }));
      else {
        await Storage.setItem(enabledKey, next ? "on" : "off");
        if (!alive()) return;
        enabled.set(next);
        updateFeed();
      }
    } catch {
      if (alive()) failed.set(true);
    } finally {
      busy.set(false);
    }
    if (!local && next && enabled()) void refresh(true);
  }
  async function dismiss(ids: string[]) {
    if (!alive() || !ids.length) return;
    cancel();
    const merged = [...new Set([...dismissed(), ...ids])].slice(-200);
    dismissed.set(merged);
    try {
      if (local) apply(await api.call<HostStatus>("announcement-dismiss", { ids }));
      else await Storage.setItem(dismissedKey, merged.join(","));
    } catch {
      if (alive()) failed.set(true);
    }
  }
  async function claimRelease(current: string, hostPending: boolean) {
    if (!alive() || claim === current || !current || (!local && !ready())) return;
    if (local && (!hostPending || readOnly() || !releaseFor(current))) return;
    claim = current;
    try {
      if (local) {
        const receipt = await api.call<{ claimed: boolean; version: string }>(
          "release-notes-claim",
          { version: current },
        );
        if (!receipt.claimed || receipt.version !== current) return;
      } else {
        if (seen && compareSemver(current, seen) <= 0) return;
        const show = shouldShowRelease(current, seen);
        await Storage.setItem(seenKey, current);
        seen = current;
        if (!show) return;
      }
      if (alive() && version() === current) pendingRelease.set(current);
    } catch {
      if (alive()) failed.set(true);
    }
  }
  function setVersion(current: string) {
    if (!current || current === version()) return;
    version.set(current);
    pendingRelease.set("");
    if (!local) updateFeed();
  }
  function observe(team: Team) {
    readOnly.set(!!team.readOnly);
    const host = (team as Team & { announcements?: HostStatus }).announcements;
    if (local && host && !busy() && (!ready() || (host.checkedAt && host.checkedAt > checkedAt())))
      apply(host);
  }
  void load();
  return {
    enabled,
    ready,
    busy,
    failed,
    notices,
    pending,
    pendingRelease,
    version,
    readOnly,
    local,
    locked,
    refresh,
    cancel,
    setEnabled,
    dismiss,
    claimRelease,
    observe,
    setVersion,
    load,
    stop() {
      stopped = true;
      cancel();
    },
  };
}

export type News = ReturnType<typeof createNews>;
const owners = new WeakMap<DshStore, { scope: string; news: News; refs: number }>();
export function useNews(store: DshStore, scope: string, team?: () => Team) {
  let state = owners.get(store);
  if (!state || state.scope !== scope) {
    state?.news.stop();
    state = { scope, news: createNews(store, scope), refs: 0 };
    owners.set(store, state);
  }
  const owner = state;
  owner.refs++;
  cleanup(() => {
    if (--owner.refs === 0) {
      owner.news.stop();
      if (owners.get(store) === owner) owners.delete(store);
    }
  });
  const news = owner.news;
  effect(() => {
    const current = team?.();
    const version =
      cleanSemver(current?.releaseNotes?.current) ??
      cleanSemver(store.management?.bundles()?.find((b) => b.name === "ds-bot")?.version);
    untracked(() => {
      if (current) news.observe(current);
      if (version && (current || !news.version())) news.setVersion(version);
    });
  });
  if (team) {
    effect(() => {
      if (!news.ready() || !news.enabled() || lifecycle() !== "active") return;
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tick = async () => {
        await news.refresh(false);
        if (active) timer = setTimeout(tick, pollInterval);
      };
      untracked(() => void tick());
      return () => {
        active = false;
        clearTimeout(timer);
        news.cancel();
      };
    });
  }
  return news;
}
export function releasePending(team: Team) {
  const release = team.releaseNotes as Release | null | undefined;
  return !!release?.pending?.includes(release.current);
}
