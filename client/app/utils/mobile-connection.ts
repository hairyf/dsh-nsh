import { batch, cleanup, computed, effect, lifecycle, platform, signal, Storage } from "nsh";
import { remoteIssue } from "./remote-issue";
import type { DshStore } from "../../shared/app-store";
import type { RemoteAccountHost } from "../../shared/contracts/remote-account";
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

function supportsLocalRuntime(store: DshStore) {
  if (platform.desktop || platform.os === "android") return true;
  if (platform.os !== "ios") return false;
  try {
    // Availability belongs to the installed app, even while connected to a computer.
    return store.backend.localRuntimeAvailable?.() === true;
  } catch {
    return false;
  }
}

export function createMobileConnection(
  store: DshStore,
  choosingDevice: () => boolean = () => false,
  openSavedDevice?: (computerId: string) => void,
) {
  const isMobile = !platform.desktop;
  const localAvailable = supportsLocalRuntime(store);
  if (platform.os === "ios" && localAvailable) {
    effect(() => store.backend.setLocalRuntimeForeground?.(lifecycle() !== "background"));
  }
  // System back retraces the entry, unlike the explicit computer-setup action.
  const localSetupOpen = signal<false | "sheet" | "devices">(false);
  const ready = signal(!isMobile);
  const busy = signal(false);
  const restoreError = signal<string | null>(null);
  const lastError = signal("");
  const prefs = signal<MobileOnboardingPrefs>(
    isMobile ? { welcomeSeen: false, mode: null } : { welcomeSeen: true, mode: { kind: "local" } },
  );
  // Only an explicit visit from a live app can be dismissed. Required setup
  // (including recovery and provider setup) has no previous app to reveal.
  const forcingOnboarding = signal<false | "setup" | { scope: string; mode: MobileConnectionMode | null }>(false);
  const disconnectedByUser = signal(false);
  const linkedScope = signal<string | null>(null);
  let disposed = false;
  let mutated = false;
  let writes = Promise.resolve();
  const pendingLocal = signal<"restore" | "choice" | null>(null);
  const restoringLocal = computed(() => pendingLocal() === "restore");

  const mode = computed<MobileConnectionMode | null>(() => prefs().mode);
  const welcomeSeen = computed(() => prefs().welcomeSeen);
  const resumeFailure = computed(() => {
    if (restoreError()) return restoreError();
    if (!isMobile || !ready() || !mode() || forcingOnboarding() === "setup" || localSetupOpen() || pendingLocal()) return null;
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

  // A remembered address alone is never authority to render an existing session.
  // Only a previously verified link in this process can keep its conversation mounted.
  const remoteOffline = computed(() => isMobile && ready() && mode()?.kind === "remote" &&
    !activeConnected() && !disconnectedByUser() && forcingOnboarding() !== "setup");
  const reconnecting = computed(() => remoteOffline() && !!activeComputer() && !store.runtime().connected &&
    linkedScope() === store.deviceScope());
  const awaitingRemote = computed(() => remoteOffline() && !reconnecting());
  const issue = computed(() => remoteIssue(resumeFailure() || ""));

  function persist(next: MobileOnboardingPrefs) {
    mutated = true;
    prefs.set(next);
    linkedScope.set(next.mode?.kind === "remote" ? store.deviceScope() : null);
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
    // The gateway already awaited the initial session inventory on this device.
    store.refreshBootstrap(true);
    if (!store.runtime().connected || !store.pairedComputers().some(c => c.id === computer.id && c.connected)) {
      throw new Error(store.runtime().lastError || "Remote runtime unavailable");
    }
    persist({
      welcomeSeen: true,
      mode: { kind: "remote", computerId: computer.id, label: computer.name },
    });
    forcingOnboarding.set(false);
  }

  async function pairComputer(
    link: string,
    relayToken?: string,
  ): Promise<{ ok: true; computer: PairedComputer } | { ok: false; error: string }> {
    if (disposed || busy() || pendingLocal()) return { ok: false, error: "Connection in progress" };
    const origin = store.deviceScope();
    busy.set(true);
    lastError.set("");
    try {
      const res = await store.requestAsync<{ computer: PairedComputer; status: RuntimeStatus }>(
        "remote/pairComputer",
        {
          link: link.trim(),
          ...(relayToken ? { relayToken } : {}),
          deviceName: platform.os === "android" ? "Android (dsh-nsh)" : "Mobile (dsh-nsh)",
        },
      );
      const expectedKey = new URL(link.trim()).searchParams.get("k");
      if (disposed || store.deviceScope() !== origin || !expectedKey || res.computer.publicKey !== expectedKey) throw new Error("Unexpected remote computer");
      batch(() => applyConnected(res.computer, res.status));
      return { ok: true, computer: res.computer };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      lastError.set(message);
      return { ok: false, error: message };
    } finally {
      busy.set(false);
    }
  }

  async function connectComputer(
    id: string,
    account?: RemoteAccountHost,
    relay?: { relayUrl: string; relayToken: string },
  ): Promise<{ ok: true; computer: PairedComputer } | { ok: false; error: string }> {
    if (disposed || busy() || pendingLocal()) return { ok: false, error: "Connection in progress" };
    const origin = store.deviceScope();
    busy.set(true);
    lastError.set("");
    try {
      const deviceName = platform.os === "android" ? "Android (dsh-nsh)" : "Mobile (dsh-nsh)";
      const res = await store.requestAsync<{ computer: PairedComputer; status: RuntimeStatus }>(
        account ? "remote/accountConnect" : "remote/connectComputer",
        account
          ? { deviceId: account.deviceId, membershipId: account.membershipId, deviceName }
          : { id, deviceName, ...relay },
      );
      if (disposed || store.deviceScope() !== origin || res.computer.id !== id) throw new Error("Unexpected remote computer");
      batch(() => applyConnected(res.computer, res.status));
      return { ok: true, computer: res.computer };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      lastError.set(message);
      return { ok: false, error: message };
    } finally {
      busy.set(false);
    }
  }

  let switching:
    | { ticket: string; background: boolean; cancel: (error: Error) => void }
    | undefined;
  function cancelSwitch(reason = "mobile/cancelled") {
    if (!switching) return;
    const { ticket, cancel } = switching;
    // A false reply means the native commit already won. Apply that reply even
    // if the panel closes in the interval before the bridge delivers it.
    try {
      if (store.request<boolean>("mobile/cancelSwitch", { ticket }) === false) return;
    } catch {
      // A disconnected bridge cannot acknowledge cancellation. Retire its reply locally.
    }
    switching = undefined;
    cancel(new Error(reason));
    busy.set(false);
  }

  async function switchDevice(id?: string, background = false) {
    if (disposed || busy() || pendingLocal() || store.starting()) throw new Error("mobile/busy");
    let ticket: string;
    try {
      ticket = store.request<string>("mobile/beginSwitch");
      if (!ticket) throw new Error("mobile/unavailable");
    } catch {
      // A development host can predate native switching. Setup remains reachable.
      if (!id) return "setup";
      throw new Error("mobile/unavailable");
    }
    const origin = store.deviceScope();
    const cancelled = new Promise<never>((_, cancel) => {
      switching = { ticket, background, cancel };
    });
    busy.set(true);
    let committed = false;
    const timer = setTimeout(() => {
      if (switching?.ticket === ticket) cancelSwitch("mobile/timeout");
    }, 45_000);
    try {
      const request = store.requestAsync<{
        computer?: PairedComputer;
        status: RuntimeStatus;
        needsSetup?: boolean;
      }>("mobile/switch", {
        ticket,
        id,
        local: !id,
        safeMode: store.settings().safeMode,
        deviceName: platform.os === "android" ? "Android (dsh-nsh)" : "Mobile (dsh-nsh)",
      });
      const result = await Promise.race([request, cancelled]);
      if (disposed || switching?.ticket !== ticket || origin !== store.deviceScope())
        return "cancelled";
      if (!id && result.needsSetup) return "setup";
      if (!result.status.connected) throw new Error("mobile/disconnected");
      // Changing the device scope closes its sheet synchronously. The native
      // request has committed, so the sheet's cleanup must not cancel it.
      committed = true;
      switching = undefined;
      if (id) {
        const computer = result.computer;
        if (computer?.id !== id) throw new Error("Unexpected remote computer");
        batch(() => applyConnected(computer, result.status));
      } else {
        batch(() => {
          store.runtime.set(result.status);
          store.activateDevice(null);
          store.refreshBootstrap(true);
          persist({ welcomeSeen: true, mode: { kind: "local" } });
          forcingOnboarding.set(false);
        });
      }
      return "connected";
    } finally {
      clearTimeout(timer);
      if (committed || switching?.ticket === ticket) {
        switching = undefined;
        busy.set(false);
      }
    }
  }

  async function uninstallLocal() {
    if (disposed || busy() || pendingLocal() || store.starting()) return false;
    busy.set(true);
    try {
      const result = await store.requestAsync<{ status: RuntimeStatus }>("mobile/uninstall");
      batch(() => {
        if (mode()?.kind === "local") {
          persist({ welcomeSeen: true, mode: null });
          store.runtime.set(result.status);
        }
      });
      await writes;
      return true;
    } catch {
      return false;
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
      linkedScope.set(null);
      restoreError.set(null);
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
    if (disposed || busy() || target?.kind !== "remote" || disconnectedByUser() || pendingLocal() || forcingOnboarding() === "setup") return;
    if (ready() && !activeComputer()) store.refreshBootstrap();
    if (!target.computerId || !activeComputer()) {
      restoreError.set("Saved device unavailable");
      return;
    }
    if (activeConnected()) {
      linkedScope.set(store.deviceScope());
      restoreError.set(null);
      return;
    }
    try {
      await switchDevice(target.computerId, true);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (
        !disposed &&
        message !== "mobile/cancelled" &&
        mode() === target &&
        forcingOnboarding() !== "setup"
      ) {
        restoreError.set(message || "Remote runtime unavailable");
      }
    }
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
        batch(() => {
          pendingLocal.set(null);
          ready.set(true);
        });
      });
    });

    cleanup(() => {
      disposed = true;
      cancelSwitch();
    });
    effect(() => {
      if (!busy() || !switching?.background || (!choosingDevice() && lifecycle() === "active"))
        return;
      const attempt = switching;
      queueMicrotask(() => {
        if (switching === attempt) cancelSwitch();
      });
    });
    // Native gateway operations change the active transport. Never race a user's
    // choice with a background dial, or schedule two retries for the same loss.
    const mayRetry = () =>
      !disposed &&
      lifecycle() === "active" &&
      reconnecting() &&
      !busy() &&
      !choosingDevice() &&
      !localSetupOpen() &&
      !pendingLocal() &&
      !store.starting() &&
      !!activeComputer() &&
      issue() === "network";
    effect(() => {
      if (!mayRetry()) return;
      const target = mode();
      const timer = setTimeout(() => {
        if (mode() === target && mayRetry()) void resumeRemote();
      }, restoreError() ? 2_000 : 0);
      return () => clearTimeout(timer);
    });
    void readDevice();
  }

  async function readDevice() {
    ready.set(false);
    restoreError.set(null);
    try {
      const loaded = parsePrefs(await Storage.getItem(STORAGE_KEY));
      if (disposed || mutated || forcingOnboarding()) return;
      prefs.set(loaded);
      // Welcome is presentation history, not a prerequisite for a saved target.
      if (loaded.mode?.kind === "local") {
        // A remote-only IPA can replace a local build. Keep the previous choice until
        // another device actually connects, without offering an impossible retry.
        if (localAvailable) {
          if (platform.os === "android" && !store.runtime().connected) {
            const installed = await store
              .requestAsync<boolean>("mobile/installed")
              .catch(() => false);
            if (disposed || mutated || forcingOnboarding()) return;
            if (!installed) {
              forcingOnboarding.set("setup");
              return;
            }
          }
          if (!store.runtime().connected) store.restoreCachedDevice?.(null);
          resumeLocal();
        } else forcingOnboarding.set("setup");
      } else if (loaded.mode?.computerId) {
        const computerId = loaded.mode.computerId;
        if (!activeConnected()) store.restoreCachedDevice?.(computerId);
        ready.set(true);
        if (activeConnected()) linkedScope.set(store.deviceScope());
        else if (openSavedDevice) openSavedDevice(computerId);
        else if (lifecycle() === "active") await resumeRemote();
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
    if (attempt === "choice" && !localSetupOpen()) forcingOnboarding.set("setup");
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

  const liveTarget = () => mode() ? activeConnected() : store.runtime().connected;
  const canReturnToApp = computed(() => {
    const origin = forcingOnboarding();
    return !!origin && origin !== "setup" && origin.scope === store.deviceScope() && origin.mode === mode()
      && !disconnectedByUser() && !restoreError() && liveTarget();
  });

  function reopenOnboarding(from?: "app") {
    if (from === "app") {
      if (!isMobile || !ready() || busy() || pendingLocal() || needsOnboarding() || resumeFailure() || !liveTarget()) return;
      forcingOnboarding.set({ scope: store.deviceScope(), mode: mode() });
      return;
    }
    forcingOnboarding.set("setup");
    restoreError.set(null);
  }

  function returnToApp() {
    if (busy() || pendingLocal() || !canReturnToApp()) return false;
    forcingOnboarding.set(false);
    return true;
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
      if (store.starting()) return zh ? "正在准备本机运行时…" : "Preparing local runtime…";
      if (activeConnected()) return zh ? "运行中 · 点击切换或管理" : "Running · Tap to manage";
      return zh ? "未安装或未启动 · 点击管理" : "Not installed · Tap to manage";
    }
    if (busy()) return zh ? "正在连接桌面端…" : "Connecting to desktop…";
    if (activeConnected()) return zh ? "已连接 · 点击切换或管理" : "Connected · Tap to manage";
    return zh ? "未连接 · 点击切换或管理" : "Disconnected · Tap to manage";
  }

  return {
    restoringLocal,
    awaitingRemote,
    reconnecting,
    issue,
    restoreError: computed(() => restoreError()),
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
    switchDevice,
    cancelSwitch,
    uninstallLocal,
    pairComputer,
    connectComputer,
    disconnectComputer,
    forgetComputer,
    reopenOnboarding,
    canReturnToApp,
    returnToApp,
    activeComputer,
    activeConnected,
    activeTitle,
    activeSubtitle,
  };
}

export type MobileConnection = ReturnType<typeof createMobileConnection>;
