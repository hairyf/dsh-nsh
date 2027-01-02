import { expect, mock, test } from "bun:test";
import type { DshStore } from "../../shared/app-store";

let saved: string | null;
let readFails = false;
let observe: () => void;
let releases: Array<() => void> = [];
function signal<T>(initial: T) {
  let value = initial;
  return Object.assign(() => value, { set(next: T) { value = next; observe?.(); } });
}
mock.module("nsh", () => ({
  platform: { desktop: false, os: "android" }, lifecycle: () => "active",
  batch: (fn: () => void) => fn(), cleanup(fn: () => void) { releases.push(fn); },
  signal, computed: (read: Function) => read, effect(fn: () => void) {
    const previous = observe;
    let dispose: unknown;
    const run = () => { if (typeof dispose === "function") dispose(); dispose = fn(); };
    releases.push(() => { if (typeof dispose === "function") dispose(); });
    observe = () => { previous?.(); run(); };
    run();
  },
  Storage: {
    async getItem() {
      if (readFails) throw new Error("Storage unavailable");
      return saved;
    },
    async setItem(_: string, value: string) { saved = value; },
  },
}));
const { createMobileConnection } = await import("../../app/utils/mobile-connection");
const settle = () => new Promise<void>(resolve => queueMicrotask(() => setImmediate(resolve)));
const laptop = { kind: "remote", computerId: "a", label: "Laptop" };
const phone = { kind: "local" };

async function launch(mode: object | null, connected = false, raw = JSON.stringify({ welcomeSeen: !!mode, mode }), failRead = false) {
  for (const release of releases.splice(0)) release();
  observe = () => {};
  readFails = failRead;
  saved = raw;
  const starts: boolean[] = [];
  const requests: string[] = [];
  const store = {
    runtime: signal<{ connected: boolean; lastError?: string }>({ connected }),
    starting: signal(false),
    settings: () => ({ safeMode: false }),
    deviceScope: signal("current"),
    startupFailure: signal<{ message: string } | null>(null),
    pairedComputers: signal([{ id: "a", name: "Laptop", connected: false }]),
    remoteHosts: () => [],
    ensureRuntime(safe: boolean) {
      starts.push(safe);
      store.starting.set(true);
    },
    async requestAsync(
      action: string,
      params: { id: string },
    ): Promise<
      | boolean
      | {
          computer: { id: string; name: string; connected?: boolean };
          status: { connected: boolean };
        }
    > {
      if (action === "mobile/installed") return true;
      const { id } = params;
      requests.push(id);
      if (requests.length === 1) throw new Error("gateway/approval-required");
      const computer = { id, name: "Laptop", connected: true };
      if (id === "a") store.pairedComputers.set([computer]);
      return { computer, status: { connected: id === "a" } };
    },
    request(action: string) {
      if (action === "mobile/beginSwitch") return "ticket";
      if (action === "mobile/cancelSwitch") return true;
      store.pairedComputers.set([]);
      store.runtime.set({ connected: false });
    },
    activateDevice() {}, refreshBootstrap() {}, reloadSessions() {}, readCatalog() {},
  };
  const connection = createMobileConnection(store as unknown as DshStore);
  expect(connection.needsOnboarding()).toBe(false);
  await settle();
  readFails = false;
  return { store, connection, starts, requests };
}

test("failed remote restore names the computer and retries without starting local", async () => {
  const { connection, requests, starts } = await launch(laptop);
  expect(connection.activeTitle(false)).toBe("Laptop");
  expect(connection.resumeFailure()).toBe("gateway/approval-required");
  expect(connection.needsOnboarding()).toBe(false);
  await connection.resumeRemote();
  expect(requests).toEqual(["a", "a"]);
  expect(starts).toEqual([]);
  expect(connection.resumeFailure()).toBeNull();
  expect(connection.needsOnboarding()).toBe(false);
  connection.forgetComputer("a");
  await settle();
  expect(JSON.parse(saved!).mode).toBeNull();
  expect(connection.needsOnboarding()).toBe(true);
});

test("switch keeps the previous computer until a new local start succeeds", async () => {
  const { connection, store } = await launch(laptop);
  connection.reopenOnboarding();
  expect(connection.needsOnboarding()).toBe(true);
  expect((await connection.connectComputer("b")).ok).toBe(false);
  connection.chooseLocal();
  store.startupFailure.set({ message: "disk full" });
  store.starting.set(false);
  await settle();
  connection.leaveLocalSetup();
  expect(JSON.parse(saved!).mode).toEqual(laptop);
  connection.chooseLocal();
  store.runtime.set({ connected: true });
  store.starting.set(false);
  await settle();
  expect(JSON.parse(saved!).mode).toEqual(phone);
  expect(connection.needsOnboarding()).toBe(false);
});

test("local restore waits for startup and supports retry after failure", async () => {
  const { connection, store, starts } = await launch(phone);
  expect(connection.ready()).toBe(false);
  store.startupFailure.set({ message: "launch failed" });
  store.starting.set(false);
  await settle();
  expect(connection.ready()).toBe(true);
  expect(connection.resumeFailure()).toBe("launch failed");
  connection.resumeLocal(true);
  expect(starts).toEqual([false, true]);
  store.runtime.set({ connected: true });
  store.starting.set(false);
  await settle();
  expect(connection.resumeFailure()).toBeNull();
  expect(connection.needsOnboarding()).toBe(false);
});

test("an already running phone runtime is reused", async () => {
  const { connection, starts } = await launch(phone, true);
  expect(starts).toEqual([]);
  expect(connection.ready()).toBe(true);
  expect(connection.activeConnected()).toBe(true);
});

test("a legacy host probe is not a session to retry", async () => {
  const { connection, requests, starts } = await launch({ kind: "remote", hostId: "lan" });
  expect(connection.needsOnboarding()).toBe(true);
  expect(JSON.parse(saved!).mode).toBeNull();
  expect(requests).toEqual([]);
  expect(starts).toEqual([]);
});

test("device setup stays visible while switching from a computer to the phone", async () => {
  const { connection, store, starts } = await launch(laptop);
  await connection.resumeRemote();
  store.pairedComputers.set([{ id: "a", name: "Laptop", connected: true }]);
  store.request = () => {
    store.runtime.set({ connected: false });
    return { connected: false };
  };
  connection.localSetupOpen.set("devices");
  connection.chooseLocal();
  expect(starts).toEqual([false]);
  expect(connection.needsOnboarding()).toBe(false);
  store.startupFailure.set({ message: "disk full" });
  store.starting.set(false);
  await settle();
  expect(connection.needsOnboarding()).toBe(false);
  connection.leaveLocalSetup();
  expect(connection.needsOnboarding()).toBe(true);
  expect(JSON.parse(saved!).mode).toEqual(laptop);
});

test("a refused disconnect leaves the remote session active", async () => {
  const { connection, store } = await launch(laptop);
  await connection.resumeRemote();
  store.request = () => { throw new Error("disconnect failed"); };
  expect(connection.disconnectComputer()).toBe(false);
  expect(store.runtime().connected).toBe(true);
  expect(connection.mode()).toEqual(laptop);
});

test("a different connected computer cannot replace the saved target on retry", async () => {
  const { store, connection } = await launch(laptop);
  store.requestAsync = async () => ({ computer: { id: "b", name: "Other", connected: true }, status: { connected: true } });
  await connection.resumeRemote();
  await settle();
  expect(connection.resumeFailure()).toBeTruthy();
  expect(connection.activeConnected()).toBe(false);
  expect(store.runtime().connected).toBe(false);
  expect(JSON.parse(saved!).mode).toEqual(laptop);
});

test("a runtime alone is not proof that a new pairing opened a session", async () => {
  const { store, connection } = await launch(null);
  store.requestAsync = async () => ({ computer: { id: "a", name: "Laptop", publicKey: "key" }, status: { connected: true } });
  expect((await connection.pairComputer("dnsh://pair?k=key")).ok).toBe(false);
  await settle();
  expect(connection.needsOnboarding()).toBe(true);
  expect(JSON.parse(saved!).mode).toBeNull();
});

test("pairing requires the selected identity and saves only a confirmed session for restart", async () => {
  const { store, connection } = await launch(null);
  const link = "dnsh://pair?k=key";
  const result = { computer: { id: "a", name: "Laptop", publicKey: "other", connected: true }, status: { connected: true } };
  store.requestAsync = async () => result;
  expect((await connection.pairComputer(link)).ok).toBe(false);
  await settle();
  expect(JSON.parse(saved!).mode).toBeNull();
  result.computer.publicKey = "key";
  store.pairedComputers.set([result.computer]);
  expect((await connection.pairComputer(link)).ok).toBe(true);
  await settle();
  expect(JSON.parse(saved!).mode).toEqual(laptop);
  const reopened = await launch(JSON.parse(saved!).mode);
  expect(reopened.requests).toEqual(["a"]);
  expect(reopened.connection.resumeFailure()).toBe("gateway/approval-required");
  expect(reopened.starts).toEqual([]);
});

test("Remote directory uses the selected membership and only remembers an approved session", async () => {
  const { store, connection } = await launch(null);
  const host = {
    deviceId: "desk",
    membershipId: "member",
    online: true,
    name: "Laptop",
    platform: "windows",
    clientVersion: "0.1.0+dsh-nsh.1",
    harnessVersion: null,
    lastSeenAt: null,
  };
  const computer = { id: "remote-desk", name: host.name, connected: true };
  const bootstrap = mock(() => {});
  store.refreshBootstrap = bootstrap;
  let approved = false;
  store.requestAsync = async (action, params) => {
    expect(action).toBe("remote/accountConnect");
    expect(params).toMatchObject({ deviceId: host.deviceId, membershipId: host.membershipId });
    if (!approved) throw Error("gateway/approval-required");
    store.pairedComputers.set([computer]);
    return { computer, status: { connected: true } };
  };
  expect((await connection.connectComputer(computer.id, host)).ok).toBe(false);
  expect(JSON.parse(saved!).mode).toBeNull();
  approved = true;
  expect((await connection.connectComputer(computer.id, host)).ok).toBe(true);
  await settle();
  expect(bootstrap).toHaveBeenCalledWith(true);
  expect(JSON.parse(saved!).mode.computerId).toBe(computer.id);
});

test("a dropped session offers recovery rather than fresh onboarding until the user switches", async () => {
  const { store, connection, starts } = await launch(laptop);
  await connection.resumeRemote();
  store.runtime.set({ connected: false, lastError: "Tunnel closed" });
  expect(connection.resumeFailure()).toBe("Tunnel closed");
  expect(connection.needsOnboarding()).toBe(false);
  connection.reopenOnboarding();
  expect(connection.needsOnboarding()).toBe(true);
  expect(starts).toEqual([]);
  expect(connection.mode()).toEqual(laptop);
});

test("restarting a dropped local runtime keeps recovery visible while starting", async () => {
  const { store, connection } = await launch(phone, true);
  store.runtime.set({ connected: false, lastError: "Runtime stopped" });
  connection.resumeLocal();
  expect(connection.resumeFailure()).toBe("Runtime stopped");
  store.runtime.set({ connected: true });
  store.starting.set(false);
  await settle();
  expect(connection.resumeFailure()).toBeNull();
  expect(connection.activeConnected()).toBe(true);
});

test("an unannounced disconnect keeps the last confirmed device in recovery", async () => {
  for (const target of [laptop, phone]) {
    const { connection, store, starts } = await launch(target, target === phone);
    if (target === laptop) await connection.resumeRemote();
    store.runtime.set({ connected: false });
    expect(connection.resumeFailure()).toBeTruthy();
    expect(connection.needsOnboarding()).toBe(false);
    expect(connection.mode()).toEqual(target);
    expect(starts).toEqual([]);
    connection.reopenOnboarding();
    expect(connection.needsOnboarding()).toBe(true);
  }
});

test("a user disconnect goes to the chooser even if the host retained an old error", async () => {
  const { connection, store } = await launch(laptop);
  await connection.resumeRemote();
  store.request = () => ({ connected: false, lastError: "previous failure" });
  expect(connection.disconnectComputer()).toBe(true);
  expect(connection.needsOnboarding()).toBe(true);
  expect(connection.resumeFailure()).toBeNull();
  expect(connection.mode()).toEqual(laptop);
  await connection.connectComputer("a");
  store.runtime.set({ connected: false });
  expect(connection.resumeFailure()).toBeTruthy();
});

test("legacy device IDs restore independently of the welcome screen flag", async () => {
  const raw = JSON.stringify({ mode: laptop });
  const { requests, connection, starts } = await launch(null, false, raw);
  expect(requests).toEqual(["a"]);
  expect(starts).toEqual([]);
  expect(saved).toBe(raw);
  expect(connection.resumeFailure()).toBe("gateway/approval-required");
  const local = await launch(null, false, JSON.stringify({ welcomeSeen: false, mode: phone }));
  expect(local.starts).toEqual([false]);
  expect(local.connection.ready()).toBe(false);
});

test("a storage failure is retryable without opening onboarding or assuming local", async () => {
  const { connection, requests, starts } = await launch(laptop, false, undefined, true);
  expect(connection.needsOnboarding()).toBe(false);
  expect(connection.resumeFailure()).toBeTruthy();
  expect(requests).toEqual([]);
  await connection.retryReadDevice();
  expect(requests).toEqual(["a"]);
  expect(starts).toEqual([]);
  expect(connection.resumeFailure()).toBe("gateway/approval-required");
});

test("disconnect stops this session only; a failed switch still restores the last success on restart", async () => {
  const { connection, store } = await launch(laptop);
  await connection.resumeRemote();
  store.request = () => ({ connected: false });
  expect(connection.disconnectComputer()).toBe(true);
  await settle();
  expect(connection.needsOnboarding()).toBe(true);
  expect((await connection.connectComputer("b")).ok).toBe(false);
  await settle();
  expect(JSON.parse(saved!)).toEqual({ welcomeSeen: true, mode: laptop });
  const again = await launch(null, false, saved!);
  expect(again.requests).toEqual(["a"]);
  expect(again.connection.mode()).toEqual(laptop);
  expect(again.connection.needsOnboarding()).toBe(false);
  expect(again.connection.resumeFailure()).toBe("gateway/approval-required");
});

test("a legacy forget marker does not infer a target from the remaining pairings", async () => {
  const { connection, requests } = await launch({ kind: "remote" });
  expect(requests).toEqual([]);
  expect(connection.resumeFailure()).toBeNull();
  expect(connection.needsOnboarding()).toBe(true);
});

test("losing the selected gateway cannot expose another connected runtime", async () => {
  const { connection, store } = await launch(laptop);
  await connection.resumeRemote();
  store.pairedComputers.set([{ id: "b", name: "Other", connected: true }]);
  expect(connection.activeConnected()).toBe(false);
  expect(connection.resumeFailure()).toBeTruthy();
  expect(connection.needsOnboarding()).toBe(false);
  expect(JSON.parse(saved!).mode).toEqual(laptop);
});

test("an existing live session bypasses the chooser without inventing a saved target", async () => {
  const { connection, store, requests, starts } = await launch(null, true);
  expect(connection.ready()).toBe(true);
  expect(connection.needsOnboarding()).toBe(false);
  expect(connection.resumeFailure()).toBeNull();
  expect(requests).toEqual([]);
  expect(starts).toEqual([]);
  expect(JSON.parse(saved!).mode).toBeNull();
  store.runtime.set({ connected: false });
  expect(connection.needsOnboarding()).toBe(true);
  store.runtime.set({ connected: true });
  expect(connection.needsOnboarding()).toBe(false);
  connection.reopenOnboarding();
  expect(connection.needsOnboarding()).toBe(true);
});

test("a running runtime cannot substitute for a remembered computer on cold start", async () => {
  const { connection, requests, starts } = await launch(laptop, true);
  expect(requests).toEqual(["a"]);
  expect(starts).toEqual([]);
  expect(connection.activeConnected()).toBe(false);
  expect(connection.resumeFailure()).toBe("gateway/approval-required");
  expect(connection.needsOnboarding()).toBe(false);
  expect(JSON.parse(saved!).mode).toEqual(laptop);
});

test("manual setup can return only to the same live device without starting, connecting or persisting", async () => {
  for (const target of [laptop, phone, null]) {
    const { connection, store, requests, starts } = await launch(target, target !== laptop);
    if (target === laptop) await connection.resumeRemote();
    await settle();
    const original = saved, calls = [...requests];
    expect(connection.returnToApp()).toBe(false);
    connection.reopenOnboarding("app");
    expect(connection.needsOnboarding()).toBe(true);
    expect(connection.canReturnToApp()).toBe(true);
    connection.busy.set(true);
    expect(connection.returnToApp()).toBe(false);
    expect(connection.needsOnboarding()).toBe(true);
    connection.busy.set(false);
    expect(connection.returnToApp()).toBe(true);
    expect(connection.returnToApp()).toBe(false);
    expect(connection.needsOnboarding()).toBe(false);
    await settle();
    expect(saved).toBe(original);
    expect(requests).toEqual(calls);
    expect(starts).toEqual([]);
    connection.reopenOnboarding("app");
    store.deviceScope.set("different");
    expect(connection.returnToApp()).toBe(false);
  }
});

test("setup cannot bypass a required first run, provider setup, recovery or a lost device", async () => {
  for (const target of [null, phone, laptop]) {
    const { connection } = await launch(target, target !== null);
    if (target !== phone) connection.reopenOnboarding("app");
    if (target === laptop) expect(connection.resumeFailure()).toBe("gateway/approval-required");
    connection.reopenOnboarding();
    expect(connection.returnToApp()).toBe(false);
    expect(connection.needsOnboarding()).toBe(true);
  }
  const { connection, store } = await launch(laptop);
  await connection.resumeRemote();
  connection.reopenOnboarding("app");
  store.runtime.set({ connected: false, lastError: "Tunnel closed" });
  expect(connection.returnToApp()).toBe(false);
  expect(connection.needsOnboarding()).toBe(false);
  expect(connection.resumeFailure()).toBe("Tunnel closed");
});

test("late retry cannot replace a device after scope change or disposal", async () => {
  for (const change of ["scope", "dispose"]) {
    const { store, connection } = await launch(laptop);
    let finish!: () => void;
    store.requestAsync = () => new Promise(resolve => {
      finish = () => resolve({ computer: { id: "a", name: "Laptop", connected: true }, status: { connected: true } });
    });
    const retry = connection.resumeRemote();
    expect(connection.busy()).toBe(true);
    expect((await connection.connectComputer("b")).ok).toBe(false);
    if (change === "scope") store.deviceScope.set("other");
    else for (const release of releases.splice(0)) release();
    finish();
    await retry;
    expect(store.runtime().connected).toBe(false);
    expect(connection.mode()).toEqual(laptop);
  }
});

test("only the previously authenticated device can retain its conversation after a loss", async () => {
  const { store, connection } = await launch(laptop);
  expect(connection.awaitingRemote()).toBe(true);
  expect(connection.reconnecting()).toBe(false);
  await connection.resumeRemote();
  store.runtime.set({ connected: false });
  expect(connection.reconnecting()).toBe(true);
  expect(connection.awaitingRemote()).toBe(false);
  store.deviceScope.set("other");
  expect(connection.reconnecting()).toBe(false);
  expect(connection.awaitingRemote()).toBe(true);
});
