import { signal } from "nsh";
import type { BootstrapSnapshot, RuntimeStatus } from "./domain-types";

export interface NativeBackendLike {
  extensionGrants?(): string;
  approveExtension?(
    name: string,
    id: string,
    root: string,
    data: string,
    zh: boolean,
  ): Promise<Uint8Array>;
  revokeExtension?(id: string): void;
  keepAwake?(enabled: boolean): boolean;
  captureWebviewPng?(rect: string): string;
  bootstrapJson(): string;
  dispatch(action: string, params: string): string;
  dispatchAsync?(action: string, params: string): Promise<string>;
  sessionImage?(sessionId: string, attachmentId: string): Promise<string>;
  startRuntime(safeMode: boolean): string;
  runtimeSnapshot(): string;
  localRuntimeAvailable?(): boolean;
  setLocalRuntimeForeground?(foreground: boolean): void;
  localFootprint?(): Promise<string>;
  exportLogs?(context?: string): Promise<Uint8Array>;
  clientEvent?(name: string): void;
  startServer(): string;
  pollEventsJson(): string;
  version(): string;
  profile(): string;
  defaultHome(): string;
  serverUrl(): string;
  port(): number;
}

export interface NoticeMessage {
  id: string;
  level: "info" | "warning" | "success" | "error";
  title: string;
  detail: string;
}

export type Startup = {
  busy: boolean;
  status: RuntimeStatus;
  progress?: { stage: string; percent: number; message: string };
  error?: string;
};

export function connectBridge(backend: NativeBackendLike) {
  const notice = signal<NoticeMessage | null>(null);
  let serial = 0;
  function showNotice(title: string, detail: string, level: NoticeMessage["level"] = "info") {
    notice.set({ id: String(++serial), title, detail, level });
  }
  function request<T>(action: string, args: Record<string, unknown> = {}): T {
    const reply = JSON.parse(backend.dispatch(action, JSON.stringify(args))) as
      | { ok: true; value: T }
      | { ok: false; error: string };
    if (!reply.ok) throw new Error(reply.error);
    return reply.value;
  }
  function call<T = unknown>(action: string, args?: Record<string, unknown>): T | null {
    try {
      return request<T>(action, args);
    } catch (error) {
      showNotice(action, error instanceof Error ? error.message : String(error), "error");
      return null;
    }
  }
  async function requestAsync<T>(action: string, args: Record<string, unknown> = {}): Promise<T> {
    const raw = backend.dispatchAsync
      ? await backend.dispatchAsync(action, JSON.stringify(args))
      : backend.dispatch(action, JSON.stringify(args));
    const reply = JSON.parse(raw) as { ok: true; value: T } | { ok: false; error: string };
    if (!reply.ok) throw new Error(reply.error);
    return reply.value;
  }
  async function callAsync<T = unknown>(
    action: string,
    args?: Record<string, unknown>,
  ): Promise<T | null> {
    try {
      return await requestAsync<T>(action, args);
    } catch (error) {
      showNotice(action, error instanceof Error ? error.message : String(error), "error");
      return null;
    }
  }
  const snapshot: BootstrapSnapshot = JSON.parse(backend.bootstrapJson());
  return { backend, notice, showNotice, call, request, callAsync, requestAsync, snapshot };
}
