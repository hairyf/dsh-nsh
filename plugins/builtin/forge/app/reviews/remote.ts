import {
  cleanup,
  Clipboard,
  computed,
  effect,
  linkedSignal,
  openUrl,
  signal,
  type Signal,
} from "nsh";
import { watchDsh } from "../../../../../client/shared/dsh-stream";
import { translator } from "../../../../../client/app/pages/layout";
import type { DshStore } from "../../../../../client/shared/app-store";
import { pastedUrl } from "./model";

export function panel(store: DshStore) {
  const t = translator(store);
  const title = () => t("代码评审", "Code review");
  let disposed = false;
  cleanup(() => { disposed = true; });
  const report = (error: unknown) => {
    if (!disposed) store.showNotice(title(), message(error), "error");
  };
  const call = <T>(method: string, args: Record<string, unknown> = {}) =>
    store.requestAsync<T>("dsh/rpc", { method: "forgePanel/" + method, args });
  async function copy(value: string) {
    try {
      await Clipboard.writeText(value);
      if (!disposed) store.showNotice(title(), t("已复制", "Copied"), "success");
    } catch (error) { report(error); }
  }
  async function open(url: string) {
    try {
      if (!pastedUrl(url) || !(await openUrl(url)).opened) throw Error(t("无法打开链接", "Could not open link"));
    } catch (error) { report(error); }
  }
  return { store, t, report, copy, open, call };
}
export type Panel = ReturnType<typeof panel>;
export const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function stream<T>(remote: Panel, method: string, args: () => Record<string, unknown>, accept?: (value: T) => void) {
  const generation = signal(0);
  const source = computed(() => ({ args: args(), generation: generation() }));
  const frame = linkedSignal((): T | undefined => {
    source();
    return undefined;
  });
  const error = linkedSignal(() => {
    source();
    return "";
  });
  effect(() => {
    return watchDsh<T>(
      remote.store,
      "forgePanel/" + method,
      source().args,
      (value) => {
        frame.set(value);
        accept?.(value);
      },
      error.set,
    );
  });
  return { frame, error, retry: () => generation.update(n => n + 1) };
}

// A keyed read keeps its last good result while refreshing. Old heads and closed pages never publish late replies.
export function read<T>(request: () => Promise<T> | undefined) {
  const version = signal(0);
  const result = computed(() => {
    version();
    return request();
  });
  const available = computed(() => !!result());
  const data = linkedSignal((): T | undefined => {
    available();
    return undefined;
  });
  const loading = linkedSignal(() => !!result());
  const error = linkedSignal(() => {
    result();
    return "";
  });
  effect(() => {
    const pending = result();
    if (!pending) return;
    let stale = false;
    void pending
      .then(
        (value) => {
          if (!stale) data.set(value);
        },
        (reason) => {
          if (!stale) error.set(message(reason));
        },
      )
      .finally(() => {
        if (!stale) loading.set(false);
      });
    return () => {
      stale = true;
    };
  });
  return { data, loading, error, retry: () => version.update(n => n + 1) };
}

export function requestActions(remote: Panel, url: string, pending: Signal<string>) {
  let disposed = false;
  cleanup(() => { disposed = true; });
  const busy = computed(() => !!pending());
  const call = <T>(method: string, args: Record<string, unknown> = {}) => remote.call<T>(method, { url, ...args });
  async function run(method: string, args: Record<string, unknown> = {}, uncertain?: () => void) {
    if (disposed || busy()) return false;
    pending.set(method);
    try {
      const result = await call<{ ok: boolean; message?: string; code?: string } | null>(method, args);
      if (result?.ok === false) {
        if (result.code === "unknown") uncertain?.();
        if (!disposed) remote.report(result.message);
        return false;
      }
      return true;
    } catch (error) {
      uncertain?.();
      if (!disposed) remote.report(error);
      return false;
    } finally { pending.set(""); }
  }
  return { ...remote, url, call, pending, busy, run };
}
export type Actions = ReturnType<typeof requestActions>;
