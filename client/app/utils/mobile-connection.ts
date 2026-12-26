import { computed, effect, platform, signal, Storage } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { PairedComputer, RuntimeStatus } from "../../shared/domain-types";

export type MobileConnectionMode =
  | { kind: "local" }
  | { kind: "remote"; computerId?: string; hostId?: string; label?: string };

export interface MobileOnboardingPrefs {
  welcomeSeen: boolean;
  mode: MobileConnectionMode | null;
}

const STORAGE_KEY = "mobile.connection.v1";

function parsePrefs(raw: string | null): MobileOnboardingPrefs {
  if (raw === null) return { welcomeSeen: false, mode: null };
  const parsed = JSON.parse(raw) as Partial<MobileOnboardingPrefs>;
  const welcomeSeen = parsed.welcomeSeen === true;
  const m = parsed.mode;
  if (m?.kind === "local") return { welcomeSeen, mode: { kind: "local" } };
  if (m?.kind === "remote") {
    const computerId = typeof m.computerId === "string" ? m.computerId.trim() : "";
    const hostId = typeof m.hostId === "string" ? m.hostId.trim() : "";
    // Older versions left an empty remote mode after forgetting a computer.
    if (computerId || hostId) return {
      welcomeSeen,
      mode: {
        kind: "remote", computerId: computerId || undefined, hostId: hostId || undefined,
        label: typeof m.label === "string" ? m.label : undefined,
      },
    };
  }
  return { welcomeSeen, mode: null };
}

export function createMobileConnection(store: DshStore) {
  const isMobile = !platform.desktop;
  const localAvailable = platform.desktop || platform.os === "android";
  const localSetupOpen = signal(false);
  const ready = signal(!isMobile);
  const busy = signal(false);
  const restoreError = signal<string | null>(null);
  const lastError = signal("");
  const prefs = signal<MobileOnboardingPrefs>(
    isMobile ? { welcomeSeen: false, mode: null } : { welcomeSeen: true, mode: { kind: "local" } },
  );
  const forcingOnboarding = signal(false);
  const disconnectedByUser = signal(false);
  let mutated = false;
  let writes = Promise.resolve();
  const pendingLocal = signal<"restore" | "choice" | null>(null);
  const restoringLocal = computed(() => pendingLocal() === "restore");

  const mode = computed<MobileConnectionMode | null>(() => prefs().mode);
  const welcomeSeen = computed(() => prefs().welcomeSeen);
  const resumeFailure = computed(() => {
    if (restoreError()) return restoreError();
    if (!isMobile || !ready() || !mode() || forcingOnboarding() || localSetupOpen() || pendingLocal()) return null;
    const runtime = store.runtime();
    if (activeConnected() || disconnectedByUser()) return null;
    if (runtime.lastError) return runtime.lastError;
    const zh = store.settings().lang === "zh-CN";
    return mode()?.kind === "remote"
      ? zh ? "与电脑的连接已断开。" : "Connection to the computer was lost."
      : zh ? "本地内核已停止。" : "The local runtime stopped.";
  });
  const needsOnboarding = computed(() => {
    if (!isMobile || !ready() || resumeFailure()) return false;
    if (forcingOnboarding()) return true;
    if (localSetupOpen() || restoringLocal()) return false;
    // A live session can predate preferences, but never substitutes for a saved target.
    return disconnectedByUser() || (!mode() && !store.runtime().connected);
  });

  function persist(next: MobileOnboardingPrefs) {
    mutated = true;
    prefs.set(next);
    disconnectedByUser.set(false);
    restoreError.set(null);
    store.startupFailure.set(null);
    writes = writes.then(() => Storage.setItem(STORAGE_KEY, JSON.stringify(next))).catch(() => {});
  }

  function applyConnected(computer: PairedComputer, status: RuntimeStatus) {
    if (status.connected !== true || computer.connected !== true || !computer.id?.trim()) throw new Error(status.lastError || "Remote runtime unavailable");
    store.runtime.set(status);
    store.activateDevice(computer.id);
    store.starting.set(false);
    store.refreshBootstrap();
    if (!store.runtime().connected || !store.pairedComputers().some(c => c.id === computer.id && c.connected)) {
      throw new Error(store.runtime().lastError || "Remote runtime unavailable");
    }
    persist({
      welcomeSeen: true,
      mode: { kind: "remote", computerId: computer.id, label: computer.name },
    });
    forcingOnboarding.set(false);
  }

  async function pairComputer(link: string): Promise<{ ok: true; computer: PairedComputer } | { ok: false; error: string }> {
    if (busy() || pendingLocal()) return { ok: false, error: "Connection in progress" };
    busy.set(true);
    lastError.set("");
    try {
      const res = await store.requestAsync<{ computer: PairedComputer; status: RuntimeStatus }>("remote/pairComputer", {
        link: link.trim(),
        deviceName: platform.os === "android" ? "Android (dsh-nsh)" : "Mobile (dsh-nsh)",
      });
      const expectedKey = new URL(link.trim()).searchParams.get("k");
      if (!expectedKey || res.computer.publicKey !== expectedKey) throw new Error("Unexpected remote computer");
      applyConnected(res.computer, res.status);
      return { ok: true, computer: res.computer };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      lastError.set(message);
      return { ok: false, error: message };
    } finally {
      busy.set(false);
    }
  }

  async function connectComputer(id: string): Promise<{ ok: true; computer: PairedComputer } | { ok: false; error: string }> {
    if (busy() || pendingLocal()) return { ok: false, error: "Connection in progress" };
    busy.set(true);
    lastError.set("");
    try {
      const res = await store.requestAsync<{ computer: PairedComputer; status: RuntimeStatus }>("remote/connectComputer", {
        id,
        deviceName: platform.os === "android" ? "Android (dsh-nsh)" : "Mobile (dsh-nsh)",
      });
      if (res.computer.id !== id) throw new Error("Unexpected remote computer");
      applyConnected(res.computer, res.status);
      return { ok: true, computer: res.computer };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      lastError.set(message);
      return { ok: false, error: message };
    } finally {
      busy.set(false);
    }
  }

  function disconnectComputer() {
    if (busy() || pendingLocal()) return false;
    try {
      const status = store.request<RuntimeStatus>("remote/disconnectComputer", {});
      if (status.connected) return false;
      // Disconnect affects this session only. Only forgetting removes the saved target.
      disconnectedByUser.set(true);
      store.runtime.set(status);
      store.refreshBootstrap();
      return true;
    } catch {
      return false;
    }
  }

  function forgetComputer(id: string) {
    if (busy() || pendingLocal()) return false;
    try {
      store.request("remote/forgetComputer", { id });
      store.refreshBootstrap();
      const current = mode();
      if (current?.kind === "remote" && current.computerId === id) {
        persist({ welcomeSeen: true, mode: null });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function resumeRemote() {
    const target = mode();
    if (busy() || target?.kind !== "remote") return;
    if (ready() && !activeComputer()) store.refreshBootstrap();
    if (!target.computerId || !activeComputer()) {
      restoreError.set("Saved device unavailable");
      return;
    }
    if (activeConnected()) {
      restoreError.set(null);
      return;
    }
    const result = await connectComputer(target.computerId);
    if (!result.ok && mode() === target) restoreError.set(result.error || "Remote runtime unavailable");
  }

  if (isMobile) {
    effect(() => {
      const attempt = pendingLocal();
      if (!attempt || store.starting()) return;
      if (!store.runtime().connected && !store.startupFailure()) return;
      // The store publishes failure, runtime and starting in separate signal updates.
      void Promise.resolve().then(() => {
        if (attempt !== pendingLocal() || store.starting()) return;
        if (store.startupFailure()) {
          if (attempt === "restore") restoreError.set(store.startupFailure()!.message);
        } else if (store.runtime().connected) {
          store.activateDevice(null);
          if (attempt === "choice") store.refreshBootstrap();
          persist({ welcomeSeen: true, mode: { kind: "local" } });
          forcingOnboarding.set(false);
        } else return;
        pendingLocal.set(null);
        ready.set(true);
      });
    });

    void readDevice();
  }

  async function readDevice() {
    ready.set(false);
    restoreError.set(null);
    try {
      const loaded = parsePrefs(await Storage.getItem(STORAGE_KEY));
      if (mutated || forcingOnboarding()) return;
      prefs.set(loaded);
      // Welcome is presentation history, not a prerequisite for a saved target.
      if (loaded.mode?.kind === "local") {
        resumeLocal();
      } else if (loaded.mode?.computerId) {
        await resumeRemote();
      } else if (loaded.mode?.hostId) {
        // Legacy probes never authenticated a session. Keep the host, not the launch target.
        persist({ welcomeSeen: true, mode: null });
      }
    } catch {
      if (!mutated && !forcingOnboarding()) restoreError.set(store.settings().lang === "zh-CN"
        ? "无法读取上次使用的设备。" : "Could not read the last device.");
    } finally {
      if (!restoringLocal()) ready.set(true);
    }
  }

  function leaveLocalSetup() {
    localSetupOpen.set(false);
    pendingLocal.set(null);
    if (store.starting() && !store.runtime().connected) store.stopRuntime();
    store.startupFailure.set(null);
  }

  function startLocal(attempt: "restore" | "choice", safeMode: boolean) {
    if (busy() || pendingLocal()) return;
    if (attempt === "restore") restoreError.set(resumeFailure());
    store.startupFailure.set(null);
    if (!localAvailable) {
      restoreError.set(store.settings().lang === "zh-CN" ? "此设备不支持本地内核" : "Local runtime is unsupported on this device");
      return;
    }
    const gateway = store.pairedComputers().some(c => c.connected);
    if (gateway && store.runtime().connected && !disconnectComputer()) {
      restoreError.set("Could not disconnect from computer");
      return;
    }
    if (attempt === "choice" && !localSetupOpen()) forcingOnboarding.set(true);
    if (!store.runtime().connected && !store.starting()) store.ensureRuntime(safeMode);
    pendingLocal.set(attempt);
  }

  function resumeLocal(safeMode = store.settings().safeMode) {
    startLocal("restore", safeMode);
  }

  function chooseLocal() {
    startLocal("choice", store.settings().safeMode);
  }

  function chooseRemote(host?: { computerId?: string; hostId?: string; label?: string }) {
    if (host?.computerId) void connectComputer(host.computerId);
    else if (host?.hostId) void store.callAsync("remote/probe", { id: host.hostId });
  }

  function reopenOnboarding() {
    forcingOnboarding.set(true);
    restoreError.set(null);
  }

  function activeComputer() {
    const current = mode();
    if (!current || current.kind !== "remote" || !current.computerId) return undefined;
    return store.pairedComputers().find((c) => c.id === current.computerId);
  }

  function activeHost() {
    const current = mode();
    if (!current || current.kind !== "remote" || !current.hostId) return undefined;
    return store.remoteHosts().find((h) => h.id === current.hostId);
  }

  function activeConnected() {
    const current = mode();
    if (!current) return false;
    if (current.kind === "local") return store.runtime().connected && !store.pairedComputers().some(c => c.connected);
    if (current.computerId) return store.runtime().connected && !!activeComputer()?.connected;
    return false;
  }

  function activeTitle(zh: boolean) {
    const current = mode();
    if (current?.kind === "local") return zh ? "这台手机" : "This phone";
    const pc = activeComputer();
    if (pc) return pc.name;
    const host = activeHost();
    if (host) return host.name;
    if (current?.kind === "remote" && current.label) return current.label;
    return zh ? "桌面端 / 远程主机" : "Desktop / Remote";
  }

  function activeSubtitle(zh: boolean) {
    const current = mode();
    if (current?.kind === "local") {
      if (store.starting()) return zh ? "正在下载/启动本机运行时…" : "Installing / starting runtime…";
      if (activeConnected()) return zh ? "运行中 · 点击切换或管理" : "Running · Tap to manage";
      return zh ? "未安装或未启动 · 点击管理" : "Not installed · Tap to manage";
    }
    if (busy()) return zh ? "正在连接桌面端…" : "Connecting to desktop…";
    if (activeConnected()) return zh ? "已连接 · 点击切换或管理" : "Connected · Tap to manage";
    return zh ? "未连接 · 点击切换或管理" : "Disconnected · Tap to manage";
  }

  return {
    restoringLocal,
    retryReadDevice: () => isMobile && ready() && !mode() && restoreError() ? readDevice() : undefined,
    resumeLocal,
    resumeRemote,
    resumeFailure,
    localAvailable,
    localSetupOpen,
    ready,
    busy,
    lastError,
    mode,
    welcomeSeen,
    needsOnboarding,
    leaveLocalSetup,
    chooseLocal,
    chooseRemote,
    pairComputer,
    connectComputer,
    disconnectComputer,
    forgetComputer,
    reopenOnboarding,
    activeComputer,
    activeConnected,
    activeTitle,
    activeSubtitle,
  };
}

export type MobileConnection = ReturnType<typeof createMobileConnection>;
