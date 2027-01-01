import { signal } from "nsh";
import type { DshStore } from "@dsh-nsh/extensions";

import { API_PREFIX, canUseKernel } from "./constants";
import type {
  KernelStatus,
  SelectKernelRequest,
  SelectKernelResponse,
  InstallResponse,
  ModelsRefreshResponse,
} from "./types";
export type { KernelStatus } from "./types";
export function usable(k: KernelStatus) {
  return k.installed && canUseKernel(k);
}
// dsh-third-kernel/src/client/store/kernel-store.ts
export function isInstallActive(kernel: KernelStatus): boolean {
  const stage = kernel.installJob?.stage
  return stage === 'starting' || stage === 'downloading' || stage === 'output' || stage === 'retrying' || stage === 'verifying'
}

export function isLoginActive(kernel: KernelStatus): boolean {
  const state = kernel.loginJob?.state
  return state === 'starting' || state === 'waiting' || state === 'submitting'
}

type Selection=Omit<SelectKernelRequest,'sessionId'>;
type Row = { id: string; label: string; run?: () => void };
type Bridge = {
  requestAsync<T>(action: string, args?: Record<string, unknown>): Promise<T>;
  showNotice: DshStore["showNotice"];
};

export function createKernelPicker(bridge: Bridge, session: () => string | null, chinese: () => boolean,
  selected: (sessionId: string, provider: string,model:string) => void, available:()=>boolean = ()=>true) {
  const kernels = signal<KernelStatus[]>([]);
  const target = signal<KernelStatus['id'] | null>(null);
  const busy = signal(false);
  const error = signal("");
  const detecting = signal(false), detectFailed = signal(false);
  const failedSelection = signal<{sessionId:string;choice:Selection} | null>(null);
  const t = (zh: string, en: string) => chinese() ? zh : en;
  const request = <T>(route: string, body?: object) => bridge.requestAsync<T>("dsh/http", {
    path: `${API_PREFIX}/${route}`, method: body ? "POST" : "GET", ...(body && { body }),
  });
  let epoch = 0;
  let pendingClear=false;
  function clear() {
    pendingClear=false;
    detecting.set(false);
    detectFailed.set(false);
    target.set(null);
    busy.set(false);
    error.set("");
    failedSelection.set(null);
    kernels.set([]);
  }
  function reset() {
    epoch++;
    clear();
  }
  // Invalidate callbacks synchronously, but don't write signals in an availability effect.
  function invalidate() {
    const token=++epoch;
    pendingClear=true;
    queueMicrotask(()=>{ if(token===epoch && pendingClear)clear(); });
  }
  async function perform(action: (token: number) => Promise<void>) {
    if (pendingClear) clear();
    if (busy() || !available()) return;
    busy.set(true);
    error.set("");
    failedSelection.set(null);
    const token = epoch;
    try { await action(token); }
    catch (e) { if (token === epoch) error.set(e instanceof Error ? e.message : String(e)); }
    finally { if (token === epoch) busy.set(false); }
  }
  async function detect(token: number, refresh: boolean | "auth", kernelId?: KernelStatus["id"]) {
    const result = await request<{ kernels: KernelStatus[] }>(refresh ? "detect" : "backends", refresh ? {
      ...(refresh === "auth" ? { authOnly: true } : { refresh: true }),
      ...(kernelId && { kernelIds: [kernelId] }),
    } : undefined);
    if (token !== epoch || !available()) return;
    if (!Array.isArray(result.kernels)) throw Error("Invalid third-kernel response");
    if (!kernelId) { kernels.set(result.kernels); return; }
    const updated = result.kernels.find(k => k.id === kernelId);
    if (!updated) throw Error("Missing kernel status");
    kernels.update(list => list.map(item => item.id === kernelId ? updated : item));
  }
  function load(refresh: boolean | "auth" = false, kernelId?: KernelStatus["id"]) {
    return perform(async token => {
      detecting.set(true);
      detectFailed.set(false);
      try { await detect(token, refresh, kernelId); }
      catch (error) {
        if (token === epoch) detectFailed.set(true);
        throw error;
      } finally { if (token === epoch) detecting.set(false); }
    });
  }
  function refreshModels(kernelId: KernelStatus["id"]) {
    return perform(async token => {
      const { kernel } = await request<ModelsRefreshResponse>("models/refresh", { kernelId });
      if (token !== epoch || !available()) return;
      if (kernel.id !== kernelId) throw Error("Unexpected kernel");
      kernels.update(list => list.map(item => item.id === kernelId ? kernel : item));
    });
  }
  function select(sessionId:string | null, choice:Selection, close:()=>void, token=epoch) {
    if (token !== epoch || !sessionId || sessionId !== session()) return;
    return perform(async () => {
      let res: SelectKernelResponse;
      try {
        res = await request<typeof res>("select", { sessionId, ...choice });
        if (!res.ok || !res.provider || !res.model) throw Error("Invalid kernel selection");
      } catch (failure) {
        if (token !== epoch || !available() || sessionId !== session()) return;
        if (choice.kernelId && kernels().some(k => k.id === choice.kernelId)) {
          try { await detect(token, "auth", choice.kernelId); }
          catch { /* Keep the original selection error for retry. */ }
        }
        if (token === epoch && available() && sessionId === session()) {
          failedSelection.set({sessionId,choice});
          throw failure;
        }
        return;
      }
      if (token !== epoch || !available()) return;
      selected(sessionId,res.provider,res.model);
      if (sessionId !== session()) return;
      close();
      bridge.showNotice("/kernel",`${res.provider}/${res.model}`,"success");
    });
  }
  async function check(k: KernelStatus) {
    const token = epoch;
    if (!available()) return;
    const res = await request<InstallResponse>('install',{kernelId:k.id,action:'check'});
    return epoch === token && available() ? res.update : undefined;
  }
  function manage(k: KernelStatus, route:"install"|"auth", action:"start"|"login"|"status"|"cancel"|"logout"|"submit"|"allow-chatgpt-login"|"upgrade"|"uninstall", options?:{method?:'api-key'|'device-code';code?:string;expectedPath?:string}) {
    return perform(async token=>{
      const loginId = route === "auth" && action !== "login" ? k.loginJob?.loginId : undefined;
      if (!kernels().includes(k)) return;
      if ((action==='upgrade'||action==='uninstall') && (!options?.expectedPath || options.expectedPath!==k.executablePath)) throw Error(t('安装路径已更改','Installation path changed'));
      const {kernel} = await request<{kernel:KernelStatus}>(route,{kernelId:k.id,action,loginId,...options});
      if (epoch !== token || !available()) return;
      if (kernel.id !== k.id) throw Error("Unexpected kernel");
      kernels.update(list=>list.map(row=>row.id===k.id ? kernel : row));
    });
  }
  function rows(close: () => void, draft?: (id: KernelStatus["id"] | null) => void, active?:string): Row[] {
    const token = epoch;
    const sessionId = session();
    if (busy()) return [{ id: "busy", label: t("处理中…", "Working…") }];
    const result: Row[] = [];
    if (error()) result.push({ id: "error", label: error() });
    function add(label: string, choice: Selection) {
      if (!sessionId) {
        result.push({ id: JSON.stringify(choice), label, run: () => {
          if (token !== epoch || !available() || session() || !draft) return;
          draft(choice.kernelId);
          close();
        }});
        return;
      }
      result.push({id:JSON.stringify(choice),label,run:()=>select(sessionId,choice,close,token)});
    }
    for (const k of kernels()) {
      if (target() && target() !== k.id) continue;
      if (!usable(k)) {
        if (k.installed && k.auth === "unknown" && k.authError === "network") {
          result.push({ id: k.id, label: [k.name, t("网络异常", "Network error")].join(" · ") });
          continue;
        }
        let reason = t("未安装", "Not installed");
        if (k.installed) {
          reason =
            k.auth === "missing"
              ? t("请登录", "Sign in required")
              : t("登录状态未知", "Sign-in status unknown");
        }
        const label = [k.name, reason, k.authDetail || k.hint].filter(Boolean).join(" · ");
        result.push({ id: k.id, label });
        continue;
      }
      const kernelId = k.id;
      if (target() !== kernelId) {
        if (target()) continue;
        const checked = active === `third-kernel-${kernelId}`;
        add(`${k.name} · ${checked ? t("恢复原模型", "Restore previous") : t("可用", "Ready")}`, { kernelId: checked ? null : kernelId });
        if (sessionId) result.push({id:`models-${kernelId}`,label:`${k.name} · ${t("模型设置", "Model settings")}`,run:()=>target.set(kernelId)});
        continue;
      }
      for (const model of k.models) {
        const label = `${k.name} · ${model.name}`;
        add(label, { kernelId, model: model.id });
        for (const effort of model.reasoningEfforts ?? []) {
          add(`${label} · ${effort.name}`, { kernelId, model: model.id, reasoningEffort: effort.id });
        }
      }
      result.push({ id: `refresh-${k.id}`, label: `${k.name} · ${t("刷新模型", "Refresh models")}`, run: () => refreshModels(k.id) });
    }
    if (target()) {
      result.push({id:"back",label:t("返回内核", "Back to kernels"),run:()=>target.set(null)});
      return result;
    }
    result.push({ id: "detect", label: t("重新检测内核", "Detect kernels again"), run: () => load(true) });
    if (sessionId || active?.startsWith("third-kernel-")) add(t("恢复之前的模型", "Restore previous model"), { kernelId: null });
    return result;
  }
  return { target, rows, load, reset, invalidate, detecting, detectFailed, failedSelection, available, generation: () => epoch, kernels, busy, error, select, manage, check, refreshModels };
}
