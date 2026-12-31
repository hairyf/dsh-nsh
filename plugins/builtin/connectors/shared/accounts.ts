import { signal } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RpcResult } from "../../../../client/shared/contracts/rpc";
import { local } from "../../../../client/shared/plugin-catalog";
import type { AccountButton, AccountText, ConnectorAccount } from "./rpc";

// Preserve the Host's exact OAuth query string, including signed parameters.
export function authorizationPage(raw?: string) {
  if (!raw || !/^https?:\/\/[^/\\?#]/i.test(raw) || /[\s\\\p{Cc}]/u.test(raw)) return;
  try {
    const url = new URL(raw);
    if (!url.hostname || url.username || url.password) return;
    if (url.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      return raw;
  } catch {
    return;
  }
}

export function createAccounts(store: DshStore, open: (url: string) => Promise<unknown>) {
  const subscription = crypto.randomUUID();
  const current = store.management.installScope();
  const items = signal<ConnectorAccount[]>([]);
  const failed = signal(false);
  const loading = signal(true);
  const pending = signal<string[]>([]);
  const followed = new Map<string, { id: string; opened: Set<string> }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let generation = 0;
  const live = () => !disposed && current();
  const text = (value?: AccountText) => local(value, store.settings().lang) ?? "";
  const report = () => {
    if (live())
      store.showNotice(
        text({ zh: "账号操作失败，请重试。", en: "Account action failed. Try again." }),
        "",
        "error",
      );
  };
  async function authorize(raw?: string) {
    const url = authorizationPage(raw);
    if (!url) return report();
    try {
      await open(url);
    } catch {
      report();
    }
  }
  function track(entries: ConnectorAccount[]) {
    for (const [key, operation] of followed) {
      const entry = entries.find((row) => row.key === key);
      if (!entry || entry.result?.id === operation.id) {
        followed.delete(key);
        const notice = text(entry?.result?.notice);
        if (notice) store.showNotice(notice, "", "success");
        continue;
      }
      if (entry.operation?.id !== operation.id) continue;
      const url = entry.operation.authorizationUrl;
      if (url && !operation.opened.has(url)) {
        operation.opened.add(url);
        void authorize(url);
      }
    }
  }
  async function refresh() {
    if (!live()) return;
    clearTimeout(timer);
    const request = ++generation;
    if (failed()) loading.set(true);
    try {
      const snapshot = await store.requestAsync<RpcResult<"connectorAccounts/watch">>(
        "connectorAccounts/watch",
        { subscription },
      );
      if (!live() || generation !== request) return;
      if (!Array.isArray(snapshot?.accounts)) throw Error("Invalid connector account snapshot");
      items.set(snapshot.accounts);
      failed.set(false);
      track(snapshot.accounts);
    } catch {
      if (live() && generation === request) failed.set(true);
    } finally {
      if (live() && generation === request) {
        loading.set(false);
        const active =
          followed.size || items().some((row) => row.operation || row.display.phase === "checking");
        timer = setTimeout(refresh, active && !failed() ? 650 : 5000);
      }
    }
  }
  async function run(entry: ConnectorAccount, button: AccountButton) {
    const { key } = entry;
    if (!live() || failed() || pending().includes(key)) return;
    const latest = items().find((row) => row.key === key);
    if (
      !latest ||
      latest.packageName !== entry.packageName ||
      latest.operation?.id !== entry.operation?.id
    )
      return;
    const allowed = [...latest.display.buttons, ...latest.display.notes.map((note) => note.button)];
    if (!allowed.some((candidate) => JSON.stringify(candidate) === JSON.stringify(button))) return;
    const { command } = button;
    if (command.kind === "open") return authorize(latest.operation?.authorizationUrl);
    pending.update((keys) => [...keys, key]);
    try {
      if (command.kind === "start") {
        const id = await store.requestAsync<string>("connectorAccounts/start", {
          key,
          operation: command.operation,
        });
        if (!live()) return;
        followed.set(key, { id, opened: new Set() });
      } else if (latest.operation) {
        await store.requestAsync("connectorAccounts/cancel", { key, id: latest.operation.id });
        followed.delete(key);
      }
      await refresh();
    } catch {
      report();
    } finally {
      if (live()) pending.update((keys) => keys.filter((value) => value !== key));
    }
  }
  function dispose() {
    disposed = true;
    clearTimeout(timer);
    followed.clear();
    void store.requestAsync("connectorAccounts/close", { subscription }).catch(() => {});
  }
  return { items, failed, loading, pending, text, run, refresh, dispose };
}

export type Accounts = ReturnType<typeof createAccounts>;
