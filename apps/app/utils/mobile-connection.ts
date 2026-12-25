import { computed, effect, platform, signal, Storage } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import type { PairedComputer, RuntimeStatus } from "../../../shared/domain-types";

export type MobileConnectionMode =
  | { kind: "local" }
  | { kind: "remote"; computerId?: string; hostId?: string; label?: string };

export interface MobileOnboardingPrefs {
  welcomeSeen: boolean;
  mode: MobileConnectionMode | null;
}

const STORAGE_KEY = "mobile.connection.v1";

function parsePrefs(raw: string | null): MobileOnboardingPrefs {
  if (!raw) return { welcomeSeen: false, mode: null };
  try {
    const parsed = JSON.parse(raw) as Partial<MobileOnboardingPrefs>;
    const welcomeSeen = parsed.welcomeSeen === true;
    const m = parsed.mode;
    if (m && m.kind === "local") {
      return { welcomeSeen, mode: { kind: "local" } };
    }
    if (m && m.kind === "remote") {
      return {
        welcomeSeen,
        mode: {
          kind: "remote",
          computerId: typeof m.computerId === "string" ? m.computerId : undefined,
          hostId: typeof m.hostId === "string" ? m.hostId : undefined,
          label: typeof m.label === "string" ? m.label : undefined,
        },
      };
    }
    return { welcomeSeen, mode: null };
  } catch {
    return { welcomeSeen: false, mode: null };
  }
}

export function createMobileConnection(store: DshStore) {
  const isMobile = !platform.desktop;
  const ready = signal(!isMobile);
  const busy = signal(false);
  const resumeFailure = signal<string | null>(null);
  const lastError = signal("");
  const prefs = signal<MobileOnboardingPrefs>(
    isMobile ? { welcomeSeen: false, mode: null } : { welcomeSeen: true, mode: { kind: "local" } },
  );
  const forcingOnboarding = signal(false);
  let mutated = false;
  let resumed = false;

  const mode = computed<MobileConnectionMode | null>(() => prefs().mode);
  const welcomeSeen = computed(() => prefs().welcomeSeen);
  const needsOnboarding = computed(
    () => isMobile && ready() && (forcingOnboarding() || (!activeConnected() && !store.runtime().connected)),
  );

  function persist(next: MobileOnboardingPrefs) {
    mutated = true;
    resumeFailure.set(null);
    store.startupFailure.set(null);
    prefs.set(next);
    void Storage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {});
  }

  function applyConnected(computer: PairedComputer, status: RuntimeStatus) {
    store.runtime.set(status);
    store.starting.set(false);
    store.refreshBootstrap();
    store.reloadSessions();
    store.readCatalog(true);
    forcingOnboarding.set(false);
    persist({
      welcomeSeen: true,
      mode: { kind: "remote", computerId: computer.id, label: computer.name },
    });
  }

  async function pairComputer(link: string): Promise<{ ok: true; computer: PairedComputer } | { ok: false; error: string }> {
    busy.set(true);
    lastError.set("");
    try {
      const res = await store.requestAsync<{ computer: PairedComputer; status: RuntimeStatus }>("remote/pairComputer", {
        link: link.trim(),
        deviceName: platform.os === "android" ? "Android (dsh-nsh)" : "Mobile (dsh-nsh)",
      });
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
    busy.set(true);
    lastError.set("");
    try {
      const res = await store.requestAsync<{ computer: PairedComputer; status: RuntimeStatus }>("remote/connectComputer", {
        id,
        deviceName: platform.os === "android" ? "Android (dsh-nsh)" : "Mobile (dsh-nsh)",
      });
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
    try {
      const status = store.request<RuntimeStatus>("remote/disconnectComputer", {});
      store.runtime.set(status);
      store.refreshBootstrap();
    } catch {
      // Ignore disconnect errors.
    }
  }

  function forgetComputer(id: string) {
    try {
      store.request("remote/forgetComputer", { id });
      store.refreshBootstrap();
      const current = mode();
      if (current?.kind === "remote" && current.computerId === id) {
        persist({ welcomeSeen: true, mode: { kind: "remote" } });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function autoResume(current: MobileOnboardingPrefs) {
    if (!isMobile || resumed || !current.welcomeSeen || !current.mode) return;
    resumed = true;
    if (current.mode.kind === "local") {
      store.ensureRuntime(store.settings().safeMode);
      return;
    }
    if (current.mode.computerId || current.mode.hostId) await resumeRemote();
  }

  async function resumeRemote() {
    const target = mode();
    if (busy() || target?.kind !== "remote") return;
    busy.set(true);
    try {
      if (target.computerId) {
        if (!activeComputer()) throw new Error("Saved device unavailable");
        const result = await store.requestAsync<{computer: PairedComputer; status: RuntimeStatus}>(
          "remote/connectComputer", { id: target.computerId });
        if (mode() !== target) return;
        if (!result.status.connected) throw new Error("Remote runtime unavailable");
        applyConnected(result.computer, result.status);
      } else if (target.hostId) {
        if (!activeHost()) throw new Error("Saved device unavailable");
        const probe = await store.requestAsync<{hasDsh:boolean}>("remote/probe", { id: target.hostId });
        if (mode() !== target) return;
        if (!probe.hasDsh) throw new Error("Remote DSH not installed");
      }
      resumeFailure.set(null);
    } catch (err) {
      if (mode() === target && !String(err).includes("gateway/approval-required")) resumeFailure.set(String(err));
    } finally {
      busy.set(false);
    }
  }

  if (isMobile) {
    void Storage.getItem(STORAGE_KEY)
      .then(async (raw) => {
        if (mutated) return;
        const loaded = parsePrefs(raw);
        prefs.set(loaded);
        await autoResume(loaded);
        ready.set(true);
      })
      .catch(() => {
        if (mutated) return;
        ready.set(true);
      });
  }

  // A failed installation must not become the next launch target.
  const pendingLocal = signal(false);
  if (isMobile) effect(() => {
    if (!pendingLocal() || store.starting()) return;
    if (!store.runtime().connected && !store.startupFailure()) return;
    // Commit after the snapshot update, outside the reactive pass.
    void Promise.resolve().then(() => {
      if (!pendingLocal() || store.starting()) return;
      pendingLocal.set(false);
      if (store.runtime().connected) persist({ welcomeSeen: true, mode: { kind: "local" } });
    });
  });

  function leaveLocalSetup() {
    pendingLocal.set(false);
    if (store.starting() && !store.runtime().connected) store.stopRuntime();
    if (mode()?.kind === "local" && !store.runtime().connected) {
      persist({ welcomeSeen: true, mode: null });
    } else {
      store.startupFailure.set(null);
    }
  }

  function chooseLocal() {
    store.startupFailure.set(null);
    forcingOnboarding.set(false);
    pendingLocal.set(true);
    store.ensureRuntime(store.settings().safeMode);
  }

  function chooseRemote(host?: { computerId?: string; hostId?: string; label?: string }) {
    if (store.runtime().connected || store.starting()) {
      store.stopRuntime();
    }
    persist({
      welcomeSeen: true,
      mode: { kind: "remote", computerId: host?.computerId, hostId: host?.hostId, label: host?.label },
    });
    if (host?.computerId) {
      void connectComputer(host.computerId);
      return;
    }
    if (host?.hostId && store.remoteHosts().some((h) => h.id === host.hostId)) {
      try {
        store.request("remote/probe", { id: host.hostId });
      } catch {
        // Ignore probe failure here; UI will reflect disconnected status.
      }
    }
  }

  function reopenOnboarding() {
    forcingOnboarding.set(true);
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
    if (current.kind === "local") return store.runtime().connected;
    if (current.computerId) return store.runtime().connected;
    const host = activeHost();
    if (host) return host.connected;
    return store.pairedComputers().some((c) => c.connected) || store.remoteHosts().some((h) => h.connected);
  }

  function activeTitle(zh: boolean) {
    const current = mode();
    if (current?.kind === "local") return zh ? "本机运行时" : "Local runtime";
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
      if (store.runtime().connected) return zh ? "运行中 · 点击切换或管理" : "Running · Tap to manage";
      return zh ? "未安装或未启动 · 点击管理" : "Not installed · Tap to manage";
    }
    if (busy()) return zh ? "正在连接桌面端…" : "Connecting to desktop…";
    if (activeConnected()) return zh ? "已连接 · 点击切换或管理" : "Connected · Tap to manage";
    return zh ? "未连接 · 点击切换或管理" : "Disconnected · Tap to manage";
  }

  return {
    resumeRemote,
    resumeFailure,
    localAvailable: true,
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
