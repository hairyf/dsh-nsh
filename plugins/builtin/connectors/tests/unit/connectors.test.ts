import { expect, mock, test } from "bun:test";
import type { DshStore } from "../../../../../client/shared/app-store";
import { isAdapterActive } from "../../../../../client/inject/activation";
import { catalog } from "../../../../../client/registry/catalog";
import { connectors, installTarget } from "../../shared/catalog";
import { connectorsMeta } from "../../meta";
import type { AccountButton, ConnectorAccount } from "../../shared/rpc";

mock.module("nsh", () => ({
  signal<T>(value: T) {
    return Object.assign(() => value, {
      set(next: T) {
        value = next;
      },
      update(fn: (previous: T) => T) {
        value = fn(value);
      },
    });
  },
}));
const { createAccounts, authorizationPage } = await import("../../shared/accounts");

const login: AccountButton = {
  label: "Sign in",
  command: { kind: "start", operation: "authorize" },
};
const cancel: AccountButton = { label: "Cancel", command: { kind: "cancel" } };
const entry: ConnectorAccount = {
  packageName: connectors[0].name,
  key: "mcp:feishu",
  copy: { title: "Feishu", hint: "" },
  display: { phase: "disconnected", status: "Signed out", buttons: [login], notes: [] },
};
const url = "https://example.com/login?redirect=%2Fhome&scope=read+docs";

function client() {
  let live = true;
  let snapshot = async () => ({ accounts: [entry] });
  const calls: Array<[string, Record<string, unknown>]> = [];
  const opened: string[] = [];
  const notices: string[] = [];
  const store = {
    settings: () => ({ lang: "zh-CN" }),
    management: { installScope: () => () => live },
    showNotice: (message: string) => notices.push(message),
    async requestAsync(method: string, params: Record<string, unknown>) {
      calls.push([method, params]);
      if (method === "connectorAccounts/watch") return snapshot();
      if (method === "connectorAccounts/start") return "local-id";
      return null;
    },
  } as unknown as DshStore;
  const accounts = createAccounts(store, async (page) => opened.push(page));
  return {
    accounts,
    opened,
    calls,
    notices,
    changeDevice() {
      live = false;
    },
    read(next: typeof snapshot) {
      snapshot = next;
    },
  };
}

test("official catalog order and release pin use the connected DSH runtime", () => {
  expect(connectors.map((item) => item.id)).toEqual([
    "feishu",
    "wecom",
    "dingtalk",
    "tencent-meeting",
    "notion",
    "tencent-docs",
    "linear",
  ]);
  expect(installTarget(connectors[0], "0.4.0-rc.1")?.installTarget).toEqual({
    spec: "@deepseek-ai/dsh-feishu@0.4.0-rc.1",
    version: "0.4.0-rc.1",
  });
  for (const version of [null, "latest", "1.0.0/path"])
    expect(installTarget(connectors[0], version)).toBeUndefined();
  const target = installTarget(connectors[0], "0.4.0-rc.1")!;
  const bundle = { ...target, name: connectorsMeta.packageName, installed: true, enabled: true };
  expect(catalog.market([], []).some((row) => row.name === bundle.name)).toBe(false);
  expect(catalog.market([bundle], []).filter((row) => row.name === bundle.name)).toHaveLength(1);
  const inventory = { management: { plugins: () => [], bundles: () => [bundle] } };
  expect(isAdapterActive(inventory, connectorsMeta)).toBe(true);
  bundle.enabled = false;
  expect(isAdapterActive(inventory, connectorsMeta)).toBe(false);
});

test("only HTTPS or loopback HTTP authorization pages can be opened", () => {
  for (const raw of [url, "http://localhost:9876/a", "http://127.0.0.1/", "http://[::1]/"])
    expect(authorizationPage(raw)).toBe(raw);
  for (const raw of [
    "http://localhost.example.org/",
    "javascript:foo",
    "file://test",
    "http://local",
    "https://me@host",
    "https://",
    "https://bad host/",
  ])
    expect(authorizationPage(raw)).toBeUndefined();
});

test("only locally started operations open the OAuth page and report success once", async () => {
  const ui = client();
  const { accounts } = ui;
  const operation = { id: "other-device", authorizationUrl: url };
  ui.read(async () => ({ accounts: [{ ...entry, operation }] }));
  await accounts.refresh();
  expect(ui.opened).toHaveLength(0);
  ui.read(async () => ({ accounts: [entry] }));
  await accounts.refresh();
  ui.read(async () => ({ accounts: [{ ...entry, operation: { ...operation, id: "local-id" } }] }));
  await Promise.all([accounts.run(entry, login), accounts.run(entry, login)]);
  await accounts.refresh();
  expect(ui.calls.filter(([method]) => method.endsWith("/start"))).toEqual([
    ["connectorAccounts/start", { key: "mcp:feishu", operation: "authorize" }],
  ]);
  expect(ui.opened).toEqual([url]);
  ui.read(async () => ({
    accounts: [{ ...entry, result: { id: "local-id", notice: { zh: "已连接" } } }],
  }));
  await accounts.refresh();
  await accounts.refresh();
  expect(ui.notices).toEqual(["已连接"]);
  accounts.dispose();
  expect(ui.calls.at(-1)).toEqual(["connectorAccounts/close", ui.calls[0][1]]);
});

test("retry recovers, cancellation targets the displayed operation, device changes discard late results", async () => {
  const ui = client();
  ui.read(async () => {
    throw Error("offline");
  });
  await ui.accounts.refresh();
  expect(ui.accounts.failed()).toBe(true);
  const pending = {
    ...entry,
    operation: { id: "running" },
    display: { ...entry.display, buttons: [cancel] },
  };
  ui.read(async () => ({ accounts: [pending] }));
  await ui.accounts.refresh();
  expect(ui.accounts.failed()).toBe(false);
  await ui.accounts.run({ ...pending, operation: { id: "old" } }, cancel);
  await ui.accounts.run(pending, cancel);
  expect(ui.calls.filter(([method]) => method.endsWith("/cancel"))).toEqual([
    ["connectorAccounts/cancel", { key: entry.key, id: "running" }],
  ]);
  ui.read(async () => ({ accounts: [entry] }));
  const late = ui.accounts.refresh();
  ui.changeDevice();
  await late;
  expect(ui.accounts.items()).toEqual([pending]);
  ui.accounts.dispose();
});
