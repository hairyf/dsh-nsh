import { expect, mock, test } from "bun:test";
import type { DshStore } from "../../../../../client/shared/app-store";

let dispose: () => void;
mock.module("nsh", () => ({
  cleanup(fn: () => void) {
    dispose = fn;
  },
  computed: (fn: () => unknown) => fn,
  effect: (fn: () => void) => fn(),
  linkedSignal<T>(initial: () => T) {
    let value = initial();
    return Object.assign(() => value, {
      set(next: T) {
        value = next;
      },
      update(change: (previous: T) => T) {
        value = change(value);
      },
    });
  },
}));
const { createMcpManager, mcpDraft } = await import("../../shared/manager");

test("MCP editing preserves credential references without exposing resolved values", () => {
  const draft = mcpDraft({
    id: "docs",
    name: "Docs",
    state: "on",
    inherited: false,
    raw: {
      transport: "streamable-http",
      headers: {
        Authorization: "Bearer ${credential:API_TOKEN}",
        "X-User": "${credential:USER}",
        Accept: "application/json",
      },
    },
  });
  expect(draft.auth).toBe("token");
  expect(draft.tokenRef).toBe("API_TOKEN");
  expect(draft.token).toBe("");
  expect(draft.headers).toEqual([
    { key: "X-User", value: "", ref: "USER", secret: true },
    { key: "Accept", value: "application/json", secret: false },
  ]);
});

test("MCP discards late reads, imports and errors after switching devices or closing the view", async () => {
  let device = "local";
  const notices: string[] = [];
  const first = Promise.withResolvers<unknown>();
  const imported = Promise.withResolvers<unknown>();
  const saving = Promise.withResolvers<unknown>();
  const lists: string[] = [];
  let picks: unknown;
  const store = {
    settings: () => ({ lang: "en" }),
    runtime: () => ({ connected: true }),
    deviceScope: () => device,
    showNotice: (action: string) => notices.push(action),
    async requestAsync(action: string, args: unknown) {
      if (action === "mcp/status") return [];
      if (action === "mcp/list") {
        lists.push(device);
        if (lists.length === 1) return first.promise;
        return { available: true, revision: device, servers: [] };
      }
      if (action === "mcp/importDetected") {
        picks = args;
        return imported.promise;
      }
      if (action === "mcp/save") return saving.promise;
      throw Error(action);
    },
  } as unknown as DshStore;
  const manager = createMcpManager(store);
  const read = manager.refresh();
  const item = { id: "docs", digest: "1", name: "Docs", disabled: false };
  const importing = manager.importServers([
    item,
    { ...item, id: "blocked", blocked: { kind: "blocked" } },
  ]);
  expect(picks).toEqual({ picks: [{ id: "docs", digest: "1" }] });
  device = "remote";
  await manager.refresh();
  first.resolve({ available: true, revision: "local", servers: [{ name: "Old" }] });
  imported.resolve([{ id: "docs", status: "imported" }]);
  await read;
  expect(await importing).toBeNull();
  expect(manager.revision()).toBe("remote");
  expect(manager.servers()).toEqual([]);
  const save = manager.saveServer(mcpDraft(), "remote");
  dispose();
  saving.reject(Error("old error"));
  expect(await save).toBe(false);
  expect(notices).toEqual([]);
  expect(lists).toEqual(["local", "remote"]);
});
