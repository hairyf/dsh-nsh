import { terminalCommands } from "../registry/terminal";
import { createExtensions } from "../registry/runtime";
import { missingChatProvider, providerChatFilter, registeredProviders } from "../inject/providers";
import { extensionEvents } from "../inject/extension-events";
import { isSshPath, sshLocation, workspacePath } from "./ssh-workspace";
import { isLocalPickerDevice } from "./workspace-access";
import { computed, effect, platform, setColorScheme, signal, Storage } from "nsh";
import type { RpcResult } from "./contracts/rpc";
import { connectBridge, type NativeBackendLike, type Startup } from "./bridge";
import { timedStep, type StartupProgress } from "./startup-detail";
import { createSessions, type BillingPick, type Delivery } from "./sessions";
import { createManagement } from "./management";
import { allSlashContributions, resolveSlashCommand } from "./slash-commands";
import { choiceLabel } from "./choice-labels";
import type { AppSettings, BootstrapSnapshot, DoctorReport, GitStatusInfo, MigrationPreview,
  OverlayKind, RuntimeStatus, SessionSummary, SessionTreeNode, TerminalSessionInfo } from "./domain-types";
export type { NativeBackendLike, NoticeMessage } from "./bridge";

type Route = (command: string, arg: string) => boolean | void;
export function createDshStore(backend: NativeBackendLike) {
  const bridge = connectBridge(backend);
  const { call, snapshot, showNotice } = bridge;
  // Mobile boot reads the saved target asynchronously. Never render a different
  // computer's cached rows during that read, even for the first frame.
  const mobile = platform.os === "android" || platform.os === "ios";
  const cached = mobile && !snapshot.runtime.connected ? snapshot : undefined;
  if (cached) bridge.snapshot = { ...snapshot, sessions: [], workspaces: [], folders: [] };
  const preferences = signal(snapshot.settings);
  const runtime = signal(snapshot.runtime);
  const starting = signal(false);
  const engineReady = computed(() => runtime().connected && !starting());
  const deviceId = signal<string | null>(
    snapshot.pairedComputers?.find((c) => c.connected)?.id ?? null,
  );
  const gateway = () => deviceId() !== null;
  const management = createManagement(
    bridge,
    () => (runtime().connected ? runtime() : undefined),
    engineReady,
    gateway,
  );
  // Keep the failure while retrying; idle snapshots must not reopen it.
  const startupFailure=signal<{message:string; safeMode:boolean}|null>(null);
  let pendingStart:boolean|undefined;
  function finishStart(message?:string|null){
    if(pendingStart===undefined)return;
    const safeMode=pendingStart;
    pendingStart=undefined;
    startupFailure.set(message?{message,safeMode}:null);
  }
  const progress=signal<StartupProgress | undefined>(undefined);
  let stepStartedAt: number | undefined;
  const workspaces = signal(bridge.snapshot.workspaces);
  const folders = signal(bridge.snapshot.folders);
  const terminal = platform.idiom === "terminal";
  // The app renders interruption and sync errors inline with the conversation.
  const reportSessionError = (title:string, detail:string) => showNotice(title,detail,"error");
  const chat=createSessions(bridge,preferences,runtime,()=>{
    const saved=savedModel(), host=hostModel();
    if(!saved) return undefined;
    if(host && host.provider===saved.provider && host.model===saved.model && (host.reasoningEffort ?? "")===(saved.reasoningEffort ?? "")) return undefined;
    return {model:saved};
    },
    workspaces,
    (id, model) => {
      sessionProviders.update((previous) => ({ ...previous, [id]: model.provider }));
    },
    (provider, model): boolean =>
      chatFilter()(provider, model) && extensions.modelAvailable(provider),
    terminal ? reportSessionError : undefined,
    gateway,
    extensionEvents(management),
    applyBilling,
  );
  type Catalog = RpcResult<"catalog/read">;
  const hostSelection = signal<Catalog["selection"]>(null);
  const hostPreset = signal<string | null>(null);
  const sessionProviders = signal<Record<string, string>>({});
  const catalogModels = signal(snapshot.models);
  const chatFilter = computed(() => providerChatFilter({ management }));
  const models = computed(() => {
    const allowed = chatFilter();
    return catalogModels().filter((model) => allowed(model.provider, model.id));
  });
  const hostModel = computed(() => {
    const selected = hostSelection();
    return selected && chatFilter()(selected.provider, selected.model) ? selected : null;
  });
  const modelKey = (m: BootstrapSnapshot["models"][number]) => `${m.provider}/${m.id}`;
  function findModel(id: string, provider?: string, entries = models()) {
    const matches = entries.filter((m) =>
      provider ? m.id === id && m.provider === provider : modelKey(m) === id || m.id === id,
    );
    return matches.length === 1 ? matches[0] : undefined;
  }
  const savedModel=computed(()=>{
    const local=preferences();
    if(!local.defaultModel || models().length===0) return null;
    const entry=findModel(local.defaultModel);
    return entry ? {provider:entry.provider,model:entry.id,reasoningEffort:local.defaultEffort || undefined} : null;
  });
  const displayedSetup = () => chat.openingDraft() ?? chat.draftSetup();
  const resolvedModel = computed(() => displayedSetup().model ?? savedModel() ?? hostModel());
  const settings=computed(()=>{
    const local = preferences(),
      pick = displayedSetup(),
      model = resolvedModel();
    return {...local,defaultPreset:pick.preset ?? hostPreset() ?? local.defaultPreset,
      defaultPermission:pick.permission ?? local.defaultPermission,
      defaultModel:model?.model ?? "",defaultEffort:model?.reasoningEffort ?? ""};
  });
  const conversation = computed(() => {
    const current = chat.conversation();
    const draft = chat.openingDraft();
    if (!draft) return current;
    const defaults = settings();
    return {
      ...current,
      ...draft,
      model: defaults.defaultModel,
      effort: defaults.defaultEffort,
      permission: defaults.defaultPermission,
      preset: defaults.defaultPreset,
    };
  });
  const overlay=signal<OverlayKind>(null);
  const doctorReport=signal<DoctorReport|null>(null);
  const sessionTree=signal<SessionTreeNode[]>([]);
  const migrations=signal<MigrationPreview[]>([]);
  const visibleTerminals = (list: TerminalSessionInfo[]) =>
    list.filter((t) => t.owner !== "@clone" && !t.owner?.startsWith("plugin:"));
  const initialTerminals = visibleTerminals(snapshot.terminals);
  const selectedTerminalId=signal<string|null>(initialTerminals[0]?.id ?? null);
  const sharePayload=signal("");
  const emptyGit: GitStatusInfo = {
    isRepo: false,
    branch: "",
    headShort: "",
    dirtyCount: 0,
    worktrees: [],
    changedFiles: [],
    pullRequest: null,
  };
  const git = signal<{ cwd?: string; status: GitStatusInfo }>({
    cwd: workspaces()[0]?.path,
    status: cached ? emptyGit : snapshot.git,
  });
  const gitStatus = computed(() => {
    const cwd = projectPath() ?? workspaces()[0]?.path;
    return cwd === git().cwd && !isSshPath(cwd) ? git().status : emptyGit;
  });
  const terminals=signal(initialTerminals);
  const verboseTranscript=signal(false);
  let workspaceEpoch=0, nextWorkspaceRead=0, readingWorkspaces=false;
  const deviceScope=computed(()=>JSON.stringify([deviceId() ? "remote" : "local",deviceId(),runtime().profile]));
  const providersByDevice=new Map<string,Record<string,string>>();
  let providerOwner=deviceScope();
  chat.switchOwner(providerOwner);
  let awaitingRemoteLogin = false;
  function loadWorkspaces(rows: BootstrapSnapshot["workspaces"]) {
    workspaces.set(rows);
    chat.syncDraftWorkspace();
  }
  function restoreCachedDevice(id: string | null) {
    // A hot reload can leave a different native runtime alive. Its status
    // alone cannot authorize sends or populate the remembered computer.
    if (id && runtime().connected) runtime.update((status) => ({ ...status, connected: false }));
    activateDevice(id);
    awaitingRemoteLogin = id !== null;
    if (!cached || cached.inventoryDevice !== (id ?? "local")) return;
    loadWorkspaces(cached.workspaces);
    folders.set(cached.folders);
    chat.replaceSessions(cached.sessions, false);
  }
  function activateDevice(id:string | null) {
    awaitingRemoteLogin = false;
    deviceId.set(id);
    if (!chat.switchOwner(deviceScope())) return;
    confirmedBilling.set(null);
    providersByDevice.set(providerOwner,sessionProviders());
    providerOwner=deviceScope();
    sessionProviders.set(providersByDevice.get(providerOwner) ?? {});
    overlay.set(null);
    bridge.notice.set(null);
    sessionTree.set([]);
    sharePayload.set("");
    doctorReport.set(null);
    migrations.set([]);
    git.set({ cwd: undefined, status: emptyGit });
    shells.set([]);
    channels.set([]);
    permissions.set([]);
    management.resetDevice();
    invalidateWorkspaces();
    workspaces.set([]);folders.set([]);terminals.set([]);selectedTerminalId.set(null);
    resetCatalog();
  }
  const workspaceOwner=()=>JSON.stringify([deviceScope(),runtime().dshPid]);
  let workspaceFailure="";
  function invalidateWorkspaces(){
    workspaceFailure="";
    workspaceEpoch++; nextWorkspaceRead=0; readingWorkspaces=false;
  }
  async function syncWorkspaces() {
    if (
      !engineReady() ||
      readingWorkspaces ||
      Date.now() < nextWorkspaceRead ||
      (gateway() && chat.syncing())
    )
      return;
    const epoch = workspaceEpoch,
      owner = workspaceOwner(),
      before = workspaces();
    readingWorkspaces = true;
    try {
      const rows=await bridge.requestAsync<BootstrapSnapshot["workspaces"]>("workspaces/list");
      if(epoch!==workspaceEpoch || !engineReady() || owner!==workspaceOwner() || before!==workspaces())return;
      if(!Array.isArray(rows))throw new Error("workspaces/list: invalid response");
      workspaceFailure="";
      if (JSON.stringify(rows) !== JSON.stringify(before)) loadWorkspaces(rows);
    } catch(error) {
      if(epoch!==workspaceEpoch || owner!==workspaceOwner() || !engineReady())return;
      const message=String(error);
      if(workspaceFailure!==message){
        workspaceFailure=message;
        showNotice(settings().lang.startsWith("zh")?"DSH 工作区同步失败":"DSH workspace sync failed",message,"warning");
      }
    } finally {
      if (epoch === workspaceEpoch) {
        readingWorkspaces = false;
        nextWorkspaceRead = Date.now() + (gateway() ? 15000 : 5000);
      }
    }
  }
  const channels = signal(snapshot.channels),
    skills = signal(snapshot.skills),
    hostCommands = signal(snapshot.commands ?? []);
  const presets = signal(snapshot.presets),
    permissions = signal(snapshot.permissions);
  const extensions = createExtensions(
    bridge,
    management,
    () => runtime().connected,
    () => settings().lang === "zh-CN",
  );
  function modelSelected(id: string, provider: string, model: string) {
    sessionProviders.update(p=>({...p,[id]:provider}));
    if(chat.activeSessionId()===id){
      chat.transcript.update(current=>({...current,model}));
      chat.refreshActiveTranscript();readCatalog(true);
    }
  }
  const slashContributions=computed(()=>{
    const rows=allSlashContributions(hostCommands(),skills(),settings().lang)
      .filter(row=>row.source!=="host" || extensions.commandVisible(row.name));
    rows.push(...extensions.commands());
    return rows;
  });
  const choiceName = (kind: "permission" | "preset" | "effort", id: string) => {
    const catalog = kind === "permission" ? permissions() : kind === "preset" ? presets() : [];
    return choiceLabel(kind, id, settings().lang, catalog.find(item => item.id === id)?.label);
  };
  const remoteHosts=signal(snapshot.remoteHosts),pairedComputers=signal(snapshot.pairedComputers ?? []),shells=signal(snapshot.shells);
  const shellKey = "terminal.preferredShell";
  const savedShell = signal("");
  const preferredShell = computed(() => shells().includes(savedShell()) ? savedShell() : shells()[0]);
  void Storage.getItem(shellKey).then(value => {
    if (value && !savedShell()) savedShell.set(value);
  }, () => {});
  function selectShell(shell: string) {
    if (!shells().includes(shell)) return;
    savedShell.set(shell);
    void Storage.setItem(shellKey, shell).catch(() => {});
  }
  const catalogErrors=signal<string[]>([]);
  const catalogPending=signal(false);
  let catalogKey:string|undefined;
  let catalogEpoch = 0;
  let readingCatalog = false;
  // The settings directory can become ready before DSH advertises a route.
  // Recheck once per picker opening, never fabricate a route from settings.
  effect(() => {
    if (overlay() !== "model") return;
    queueMicrotask(() => {
      if (overlay() === "model" && !catalogPending() && missingChatProvider(management, models()))
        void readCatalog(true);
    });
  });
  async function readCatalog(refresh = false) {
    const sessionId = chat.transcript().backend === "dsh" ? chat.activeSessionId() : null;
    const active = sessionId ? chat.sessions().find((s) => s.id === sessionId) : undefined;
    const preset =
      (sessionId ? chat.transcript().preset || active?.preset : settings().defaultPreset) || null;
    const cwd = chat.transcript().cwd || workspaces()[0]?.path || null;
    const nextKey = `${sessionId ?? ""}|${preset ?? ""}|${cwd ?? ""}`;
    if (!runtime().connected || starting()) return;
    if (!refresh && nextKey === catalogKey && (readingCatalog || !catalogPending())) return;
    catalogKey = nextKey;
    const epoch = ++catalogEpoch;
    readingCatalog = true;
    catalogPending.set(true);
    let result:Catalog;
    try {
      const params = { sessionId, preset, cwd, refresh };
      result = backend.dispatchAsync
        ? await bridge.requestAsync<Catalog>("catalog/read", params)
        : bridge.request<Catalog>("catalog/read", params);
      if (epoch !== catalogEpoch || !engineReady()) return;
      if(!result)throw new Error(preferences().lang==="zh-CN"?"无法读取模型目录":"Model catalog unavailable");
    } catch(error) {
      if (epoch !== catalogEpoch || !engineReady()) return;
      skills.set([]);hostCommands.set([]);
      catalogErrors.set([error instanceof Error?error.message:String(error)]);
      catalogPending.set(false);
      return;
    } finally {
      if (epoch === catalogEpoch) readingCatalog = false;
    }
    // New hosts reconcile each adapter independently. Older hosts may report
    // only a subset while loading or after a provider fails.
    if (result.modelsKnown ?? (!result.pending && !result.errors?.length)) {
      catalogModels.set(result.models);
      hostSelection.set(result.selection);
    } else if (result.models.length) {
      const updated = new Set(result.models.map((model) => model.provider));
      catalogModels.update((previous) => [
        ...result.models,
        ...previous.filter((model) => !updated.has(model.provider)),
      ]);
      if (result.selection) hostSelection.set(result.selection);
    }
    skills.set(result.skills);
    hostCommands.set(result.commands ?? []);
    presets.set(result.presets);
    hostPreset.set(result.defaultPreset);
    catalogErrors.set(result.errors);
    catalogPending.set(!!result.pending);
    if (
      !result.pending &&
      !result.errors?.length &&
      result.models.length > 0 &&
      preferences().defaultModel &&
      !findModel(preferences().defaultModel, undefined, result.models) &&
      result.selection &&
      chatFilter()(result.selection.provider, result.selection.model)
    ) {
      updateSettings({
        defaultModel:`${result.selection.provider}/${result.selection.model}`,
        defaultEffort:result.selection.reasoningEffort ?? "",
      });
    }
  }
  function resetCatalog(){
    catalogEpoch++;
    readingCatalog = false;
    catalogKey = undefined;
    catalogPending.set(false);
    catalogErrors.set([]);
    skills.set([]);
    hostCommands.set([]);
    catalogModels.set([]);
    presets.set([]);
    hostSelection.set(null);
    hostPreset.set(null);
  }
  function defaultModel(){
    const model=savedModel() ?? hostModel();
    return model ? findModel(model.model,model.provider) : undefined;
  }
  function setDefaultModel(key:string){
    const entry=models().find(m=>modelKey(m)===key);
    if(!entry)return false;
    const effort=preferences().defaultEffort;
    if(!updateSettings({defaultModel:key,defaultEffort:entry.efforts.includes(effort)?effort:""}))return false;
    if(chat.draftSetup().model)chat.chooseSetup({model:undefined});
    return true;
  }
  function currentModel(){
    const sid=chat.activeSessionId();
    if (!sid || chat.openingDraft())
      return findModel(settings().defaultModel, resolvedModel()?.provider || undefined);
    const id=chat.transcript().model;
    return findModel(id,sessionProviders()[sid]);
  }
  function billingProvider(provider: string) {
    return registeredProviders
      .entries({ management })
      .find(
        ({ id, source }) =>
          id === provider && !source.userDefined() && source.enabled() && source.selectBillingGroup,
      )?.source;
  }
  let billingRequest: { generation: number; pick: BillingPick; result: Promise<void> } | undefined;
  const confirmedBilling = signal<{ sessionId: string; pick: BillingPick } | null>(null);
  function billingGroup(provider: string, model: string) {
    const sessionId = chat.activeSessionId();
    const confirmed = confirmedBilling();
    const pick = sessionId
      ? confirmed?.sessionId === sessionId
        ? confirmed.pick
        : null
      : chat.draftSetup().billing;
    return (
      (sessionId && billingProvider(provider)?.currentBillingGroup?.({ sessionId, model })) ||
      (pick?.provider === provider && pick.model === model ? pick.group : undefined)
    );
  }
  function applyBilling(sessionId: string | null, pick: BillingPick) {
    const generation = chat.draftGeneration();
    if (billingRequest?.generation === generation && billingRequest.pick === pick)
      return billingRequest.result;
    const result = saveBilling(sessionId, pick).finally(() => {
      if (billingRequest?.result === result) billingRequest = undefined;
    });
    billingRequest = { generation, pick, result };
    return result;
  }
  async function saveBilling(sessionId: string | null, pick: BillingPick) {
    const source = billingProvider(pick.provider);
    const generation = chat.draftGeneration();
    const matches = () =>
      source === billingProvider(pick.provider) &&
      generation === chat.draftGeneration() &&
      sessionId === chat.activeSessionId() &&
      currentModel()?.provider === pick.provider &&
      currentModel()?.id === pick.model;
    const unavailable = () =>
      Error(
        settings().lang === "zh-CN"
          ? "计费分组不可用，请重新选择。"
          : "Billing group unavailable. Choose again.",
      );
    const entry = source?.models?.().find((item) => item.id === pick.model && item.enabled);
    if (
      !source?.selectBillingGroup ||
      !matches() ||
      !entry?.billingGroups?.some((group) => group.group === pick.group)
    )
      throw unavailable();
    await source.selectBillingGroup({ sessionId, model: pick.model, group: pick.group });
    if (!matches()) throw unavailable();
    if (sessionId) confirmedBilling.set({ sessionId, pick });
    else chat.chooseSetup({ billing: pick });
  }
  async function selectBillingGroup(pick: BillingPick) {
    const generation = chat.draftGeneration();
    if (chat.syncing() || chat.sending() || billingRequest?.generation === generation) return false;
    const sessionId = chat.activeSessionId();
    if (
      currentModel()?.provider !== pick.provider ||
      currentModel()?.id !== pick.model ||
      !sessionId
    ) {
      if (!selectModel(pick.provider, pick.model)) return false;
    }
    if (sessionId) chat.setPendingBilling(pick);
    await applyBilling(sessionId, pick);
    if (generation !== chat.draftGeneration()) return false;
    if (sessionId) chat.setPendingBilling();
    return true;
  }
  function selectModel(provider: string, model: string, reasoningEffort?: string) {
    const entry = findModel(model, provider);
    if (!entry || (reasoningEffort && !entry.efforts.includes(reasoningEffort))) return false;
    const sessionId = chat.activeSessionId();
    if (!sessionId) {
      const effort =
        reasoningEffort ??
        (entry.efforts.includes(settings().defaultEffort) ? settings().defaultEffort : undefined);
      chat.chooseSetup({ model: { provider, model, reasoningEffort: effort || undefined } });
      updateSettings({ defaultModel: modelKey(entry), defaultEffort: effort ?? "" });
      return true;
    }
    const selected = call<RpcResult<"sessions/selectModel">>("sessions/selectModel", {
      sessionId,
      provider,
      model,
      reasoningEffort: reasoningEffort || undefined,
    });
    if (!selected) return false;
    if (currentModel()?.provider !== provider || currentModel()?.id !== model)
      chat.setPendingBilling();
    sessionProviders.update((p) => ({ ...p, [sessionId]: selected.provider }));
    chat.transcript.update((value) => ({
      ...value,
      model: selected.model,
      effort: selected.reasoningEffort ?? "",
    }));
    updateSettings({
      defaultModel: selected.provider + "/" + selected.model,
      defaultEffort: selected.reasoningEffort ?? "",
    });
    if (selected.defaultSave?.status === "saved") readCatalog(true);
    chat.refreshActiveTranscript();
    return true;
  }
  // Terminal ink uses the emulator's default foreground. Its hover palette
  // must use that same terminal's appearance, never a GUI theme override.
  if (!terminal && settings().colorScheme !== "system") setColorScheme(settings().colorScheme);
  function acceptSettings(next: AppSettings) {
    if (next.generationDelivery !== preferences().generationDelivery)
      chat.sendMode.set(next.generationDelivery ?? "steer");
    preferences.set(next);
  }
  function refreshBootstrap(sessionsSynced = false) {
    const s=call<BootstrapSnapshot>("bootstrap");
    if(!s) return;
    if (
      awaitingRemoteLogin ||
      (mobile && !s.runtime.connected && s.inventoryDevice !== (deviceId() ?? "local"))
    ) {
      if (!s.runtime.connected) runtime.set(s.runtime);
      remoteHosts.set(s.remoteHosts);
      pairedComputers.set(s.pairedComputers ?? []);
      return;
    }
    acceptSettings(s.settings);
    runtime.set(s.runtime);
    if (s.runtime.connected)
      activateDevice(s.pairedComputers?.find((c) => c.connected)?.id ?? deviceId());
    git.set({ cwd: s.workspaces[0]?.path, status: s.git });
    invalidateWorkspaces();
    loadWorkspaces(s.workspaces);
    folders.set(s.folders);
    terminals.set(visibleTerminals(s.terminals));
    // Gateway installation already synced workspace/follow and kicked off
    // the model/preset refresh. Reuse that generation on initial attachment.
    if (sessionsSynced) nextWorkspaceRead = Date.now() + 15000;
    channels.set(s.channels);
    readCatalog(!sessionsSynced);
    permissions.set(s.permissions);
    remoteHosts.set(s.remoteHosts);
    pairedComputers.set(s.pairedComputers ?? []);
    shells.set(s.shells);
    chat.replaceSessions(s.sessions, false);
    if (!sessionsSynced && s.runtime.connected) void chat.reloadSessions();
    if (sessionsSynced && s.runtime.connected && chat.activeSessionId())
      chat.refreshActiveTranscript();
  }
  function updateSettings(patch: Partial<AppSettings>) {
    const next = call<AppSettings>("settings/update", patch);
    if (next) {
      acceptSettings(next);
      if (!terminal && patch.colorScheme) setColorScheme(next.colorScheme);
    }
    return next;
  }
  function accept(raw:string){
    if (awaitingRemoteLogin && pendingStart === undefined) return;
    const {status,busy,progress:step,error}=JSON.parse(raw) as Startup;
    if(!busy){
      if(status.connected && startupFailure())startupFailure.set(null);
      finishStart(status.connected ? null : error || status.lastError || "Runtime did not connect");
    }
    const changed=starting()!==busy || runtime().connected!==status.connected || runtime().dshPid!==status.dshPid || runtime().profile!==status.profile;
    if(!busy && !changed && runtime().lastError===(error ?? status.lastError)) return;
    if(changed)invalidateWorkspaces();
    if(runtime().profile!==status.profile)workspaces.set([]);
    runtime.set({...status,lastError:error ?? status.lastError}); starting.set(busy);
    if (busy && step && timedStep(step)) {
      const now = Date.now();
      if (stepStartedAt === undefined || timedStep(progress()) !== timedStep(step))
        stepStartedAt = now;
      progress.set({
        ...step,
        elapsedSeconds: Math.max(0, Math.floor((now - stepStartedAt) / 1000)),
      });
    } else {
      stepStartedAt = undefined;
      progress.set(step);
    }
    if(!busy && changed){
      if(status.connected)activateDevice(deviceId());
      chat.invalidate(gateway());
      resetCatalog();
      if(status.connected){const rows=call<SessionSummary[]>("sessions/cached");if(rows)chat.replaceSessions(rows,false);chat.refreshActiveTranscript();}
    }
  }
  function ensureRuntime(safeMode=settings().safeMode){
    if(starting()) return;
    pendingStart=safeMode;
    stepStartedAt = undefined;
    chat.invalidate(); starting.set(true); progress.set(undefined);
    try {accept(backend.startRuntime(safeMode));}
    catch(e){failedStart(e);}
  }
  function failedStart(e:unknown){
    if(pendingStart===undefined)return;
    finishStart(String(e));
    starting.set(false);
    runtime.update(old=>({...old,phase:"error",connected:false,lastError:String(e)}));
  }
  function startRuntime(autoStart=platform.desktop){
    if(autoStart) ensureRuntime();
    let next=0;
    const timer=setInterval(()=>{
      if(Date.now()>=next || starting()){
        next=Date.now()+1500;
        try {accept(backend.runtimeSnapshot());} catch(e){failedStart(e);}
      }
      void syncWorkspaces();
      chat.tick();
      if (!chat.openingDraft() && (!gateway() || !chat.syncing())) readCatalog();
    }, 120);
    return () => {
      clearInterval(timer);
      invalidateWorkspaces();
      chat.invalidate();
    };
  }
  function stopRuntime(){
    const stopped=call<RuntimeStatus>("runtime/stop");
    if(stopped){invalidateWorkspaces();pendingStart=undefined;startupFailure.set(null);chat.invalidate();resetCatalog();runtime.set(stopped);starting.set(false);}
    return stopped;
  }
  function runDoctor(){ doctorReport.set(call<DoctorReport>("runtime/doctor")); }
  function projectPath(): string | null | undefined {
    return workspacePath({
      activeSessionId: chat.activeSessionId,
      sessions: chat.sessions,
      transcript: chat.transcript,
      workspaces,
    });
  }
  const remoteProject = () => isSshPath(projectPath());
  function ensureTerminal(){
    if (remoteProject() || terminals().length) return;
    const t=call<TerminalSessionInfo>("terminal/create",{shell:preferredShell(),cwd:chat.transcript().cwd});
    if(t){terminals.set([t]);selectedTerminalId.set(t.id);}
  }
  function refreshGit() {
    if (remoteProject()) return;
    const cwd = projectPath() ?? workspaces()[0]?.path;
    const next = call<GitStatusInfo>("git/status", { cwd });
    git.set({ cwd, status: next ?? emptyGit });
  }

  async function inspectHost(cmd:"balance"|"hooks",zh:boolean){
    const sid=chat.activeSessionId(), pid=runtime().dshPid;
    showNotice('/'+cmd,zh?"查询中…":"Checking…");
    const token=bridge.notice()?.id;
    const current=()=>bridge.notice()?.id===token && chat.activeSessionId()===sid && runtime().dshPid===pid;
    try {
      if(cmd==="hooks"){
        const help=zh?"在 cordis.yml 挂载 dsh-hooks-claude 或 dsh-hooks-codex。":"Mount dsh-hooks-claude or dsh-hooks-codex in cordis.yml.";
        const plugins=await bridge.requestAsync<RpcResult<"plugins/list">>("plugins/list").catch(()=>null);
        const rows=plugins?.filter(p=>/(?:^|\/)dsh-hooks-(claude|codex)$/.test(p.moduleName));
        const status=rows?.map(p=>p.moduleName+" · "+(p.enabled?(zh?"已启用":"enabled"):(zh?"已禁用":"disabled"))+(p.fiberPhase?" · "+p.fiberPhase:"")).join("\n");
        if(current())showNotice("/hooks",(status || (rows?(zh?"未挂载":"Not mounted"):(zh?"无法读取插件状态":"Plugin status unavailable")))+"\n"+help);
        return;
      }
      const result=await bridge.requestAsync<RpcResult<"account/getBalance">>("account/getBalance",{locale:settings().lang,timezoneOffsetSeconds:-new Date().getTimezoneOffset()*60});
      if(!current())return;
      if(!result)return showNotice("/balance",zh?"请先登录 DeepSeek":"Sign in to DeepSeek first","warning");
      if(result.status!=="ready")throw Error();
      const amounts=[...result.value.map(w=>w.currency+" "+w.balance),...result.bonusWallets.map(w=>(zh?"赠金 ":"Bonus ")+w.currency+" "+w.balance)];
      showNotice("/balance",amounts.join("\n") || (zh?"没有钱包记录":"No wallet records"));
    }catch{if(current())showNotice('/'+cmd,zh?"查询失败，请检查主机连接":"Query failed. Check the Host connection.","error");}
  }

  function executeSlashCommand(line:string,route?:Route):boolean {
    const [,name,arg=""]=line.trim().match(/^\/?(\S+)(?:\s+([\s\S]+))?$/) ?? [];
    if(!name)return false;
    const command=resolveSlashCommand(name,slashContributions());
    if (command?.terminalOnly && !terminal) {
      showNotice(
        "/" + name,
        settings().lang === "zh-CN" ? "请在终端中使用此命令" : "Use this command in the terminal",
        "warning",
      );
      return false;
    }
    const cmd=command?.name ?? name.toLowerCase();
    const sessionId=chat.activeSessionId();
    const dialog=(kind:OverlayKind)=>{overlay.set(kind);return true;};
    const zh=settings().lang==="zh-CN";
    const needSession=(target:string)=>{showNotice(`/${target}`,zh?"请先开始会话":"Start a conversation first","warning");return false;};
    const change=(action:string,params:Record<string,unknown>={})=>{
      if(!sessionId)return needSession(cmd);
      if(call(action,{sessionId,...params})===null)return false;
      chat.refreshActiveTranscript();return true;
    };
    const handled=extensions.dispatch(cmd,chat.transcript().backend,dialog,needSession,route,arg);
    if(handled!==undefined)return handled;
    const terminalCommand = terminalCommands.find((entry) => entry.name === cmd);
    if (terminalCommand) return dialog(terminalCommand.name);
    switch(cmd){
      case "workspace-import":
        if (
          (!platform.desktop && !terminal) ||
          !isLocalPickerDevice({ deviceScope, pairedComputers })
        ) {
          showNotice(
            "/workspace-import",
            zh ? "请在本机导入工作区。" : "Import workspaces on the local computer.",
            "warning",
          );
          return false;
        }
        return dialog(cmd);
      case "balance":case "hooks":void inspectHost(cmd,zh);return true;
      case "feedback":{
        if(!arg.trim()){showNotice("/feedback",zh?"用法：/feedback <反馈内容>":"Usage: /feedback <message>","warning");return false;}
        if(!sessionId)return needSession(cmd);
        if(!call<RpcResult<"sessions/recordFeedback">>("sessions/recordFeedback",{sessionId,text:arg.trim()})?.recorded)return false;
        showNotice("/feedback",zh?"已记录会话反馈":"Session feedback recorded");return true;
      }
      case "add-dir":{
        const path = projectPath() || workspaces()[0]?.path;
        const ws = workspaces().find((row) => row.path === path);
        const cwd = isSshPath(path) ? (ws && sshLocation(ws)?.root) || "—" : path || "—";
        showNotice("/add-dir",cwd+"\n"+(zh?"模型使用相对于当前目录的路径。跨目录访问受文件系统策略限制，本命令不授予权限。":"Model paths are relative to this directory. Filesystem policy limits cross-directory access. This command grants no permissions."));return true;
      }
      case "continue": case "panel":
        if (route) return route(cmd, arg) !== false;
        if (cmd === "panel") return dialog("panel");
        if (!chat.sessions().length) return false;
        chat.selectSession(chat.sessions()[0].id);
        return true;
      case "bg":
        return !!route && route("bg", "") !== false;
      case "new":
        chat.newDraftHere();
        route?.("chat", "");
        return true;
      case "lang": {
        const mode = arg.trim().toLowerCase();
        if (!mode) return dialog("lang");
        if (mode === "status") { showNotice("/lang", zh ? "简体中文" : "English"); return true; }
        if (mode === "en" || mode === "zh" || mode === "zh-cn") return !!updateSettings({lang:mode === "en" ? "en" : "zh-CN"});
        showNotice("/lang", "/lang [zh|zh-CN|en|status]", "warning"); return false;
      }
      case "thinking":
        return !!updateSettings({ thinkingFold: !settings().thinkingFold });
      case "vim":
        return !!updateSettings({ vimMode: !settings().vimMode });
      case "model":
      case "effort":
      case "preset":
      case "permission":
      case "permissions":
      case "mode":
      case "approvals": {
        const kind = cmd === "model" || cmd === "effort" || cmd === "preset" ? cmd : "permission";
        if (!arg) return dialog(kind);
        if (kind === "model" || kind === "effort") {
          const entry = kind === "model" ? findModel(arg) : currentModel();
          return (
            !!entry && selectModel(entry.provider, entry.id, kind === "effort" ? arg : undefined)
          );
        }
        if (!sessionId) {
          if (kind === "preset") {
            chat.chooseSetup({ preset: arg });
            updateSettings({ defaultPreset: arg });
          } else {
            chat.chooseSetup({ permission: arg });
            updateSettings({ defaultPermission: arg });
          }
          return true;
        }
        if (kind === "preset") return change("sessions/setPreset", { preset: arg });
        return change("sessions/setPermission", { permission: arg });
      }
      case "plan": {
        if (sessionId) return change("sessions/setPlanMode", {active: arg === "on" || (arg !== "off" && !chat.transcript().planMode)});
        if (arg !== "on" && arg !== "off") return dialog("plan");
        chat.chooseSetup({planMode: arg === "on" || undefined});
        return true;
      }
      case "doctor":runDoctor();return dialog("doctor");
      case "migrate": {
        const source = arg.trim().toLowerCase();
        const rows = call<MigrationPreview[]>("migrate/preview");
        if (!rows) return false;
        const matches = source ? rows.filter(row => row.source === source) : rows;
        if (source && !matches.length) {
          showNotice("/migrate", `/migrate [${rows.map(row => row.source).join("|")}]`, "warning"); return false;
        }
        migrations.set(matches);
        return dialog("migrate");
      }
      case "exit":if(!route)return false;route("exit","");return true;
      case "theme":{
        const mode=arg.trim().toLowerCase();
        if(mode==="light"||mode==="dark"||mode==="system")return !!updateSettings({colorScheme:mode});
        if(!mode)return !!updateSettings({colorScheme:settings().colorScheme==="dark"?"light":"dark"});
        showNotice("/theme",zh?"用法：/theme [light|dark|system]":"Usage: /theme [light|dark|system]","warning");return false;
      }
      case "logout":{
        const res=call("account/signOut",{locale:settings().lang,timezoneOffsetSeconds:-new Date().getTimezoneOffset()*60});
        if(!res)return false;
        readCatalog(true);showNotice("/logout",zh?"已退出登录":"Signed out");return true;
      }
      case "init":{
        const cwd = projectPath() ?? workspaces()[0]?.path;
        const content = "# Project Instructions\n\n";
        if (isSshPath(cwd)) {
          if (platform.desktop && route) {
            route(cmd, content);
            return true;
          }
          showNotice(
            "/init",
            zh ? "请在桌面端连接此工作区。" : "Connect to this workspace on desktop.",
            "warning",
          );
          return false;
        }
        const list=call<[string,string,boolean][]>("agents/instructionsList",{cwd});
        if (!list) return false;
        if (list.some((entry) => entry[0] === "AGENTS.md" && entry[2])) {
          showNotice("/init", zh ? "工作区已存在 AGENTS.md" : "AGENTS.md already exists");
          return true;
        }
        if (
          !call("agents/instructionsWrite", { cwd, file: "AGENTS.md", content, createOnly: true })
        )
          return false;
        showNotice("/init", zh ? "已创建 AGENTS.md" : "Created AGENTS.md");
        return true;
      }
      case "clear": case "compact":return change(`sessions/${cmd}`);
      case "rename":if(!arg.trim()){showNotice("/rename",zh?"用法：/rename <标题>":"Usage: /rename <title>","warning");return false;}if(!sessionId)return needSession("rename");if(change("sessions/rename",{title:arg})){chat.reloadSessions();return true;}return false;
      case "tree": {
        if (!sessionId) return needSession(cmd);
        const tree = call<SessionTreeNode[]>("sessions/tree", { sessionId });
        if (!tree) return false;
        sessionTree.set(tree);
        break;
      }
      case "fork": {
        if (!sessionId) return needSession("fork");
        void chat.branchSession(sessionId);
        return true;
      }
      case "share":case "export":{
        if(cmd==="share" && arg){
          if(arg!=="config"){showNotice("/share","/share [config]","warning");return false;}
          const code=call("share/exportCode");if(!code)return false;
          sharePayload.set(JSON.stringify(code));return dialog("share");
        }
        if(!sessionId)return needSession(cmd);
        const data=call<{markdown?:string}>(cmd==="share"?"share/exportReplay":"sessions/export",{sessionId,ttlDays:30});
        if(!data)return false;sharePayload.set(data.markdown ?? JSON.stringify(data,null,2));return dialog("share");
      }
      case "goal": {
        const {id, revision, phase} = chat.transcript().goal;
        const ref = id && revision != null && phase !== "complete" ? {id, revision} : undefined;
        if (arg && !change("goal/set", { ...(ref ? {ref} : {}), ...(
          arg === "pause" ? {action:"pause"} : arg === "resume" ? {action:"resume"} : arg === "clear" ? {action:"clear"}
            : {action:ref ? "edit" : "create", objective:arg}) })) return false;
        break;
      }
      case "update":
        if (!route) return false;
        route(cmd, arg);
        return true;
      case "reload":if(!call("settings/reload"))return false;refreshBootstrap();return true;
      case "restart":if(!stopRuntime())return false;ensureRuntime();return true;
      case "skills":
      case "workspace":
      case "help":
      case "tips":
        return dialog(cmd);
      default:{
        if(skills().some(s=>s.name.toLowerCase()===cmd))return !!chat.submit(line);
        if(hostCommands().some(c=>c.name.toLowerCase()===cmd)){
          if(!sessionId)return needSession(cmd);
          const result=call<RpcResult<"sessions/executeCommand">>("sessions/executeCommand",{sessionId,line});
          if(!result)return false;
          if(result.text)showNotice(`/${cmd}`,result.text,"success");
          chat.refreshActiveTranscript();
          return true;
        }
      }
    }
    if(!route){showNotice(`/${cmd}`,settings().lang==="zh-CN"?"命令不可用":"Command unavailable","warning");return false;}
    return route(cmd, arg) !== false;
  }
  function sendPrompt(raw?:string,mode?:Delivery,route?:Route){
    const text=(raw??chat.draft()).trim();
    if (
      chat.quotedText() &&
      /^\/(feedback|workspace-import|share)(?:\s|$)/i.test(text)
    ) {
      showNotice("DSH",settings().lang==="zh-CN"?"请取消引用后再运行此命令。":"Clear the quote before running this command.","warning");return false;
    }
    if(chat.quotedText() || !text.startsWith("/"))return chat.submit(text,mode);
    if(text==="/")return false;
    const name=text.slice(1).split(/\s+/,1)[0];
    const command=resolveSlashCommand(name,slashContributions());
    if(command?.source==="skill")return chat.submit(text,mode);
    if(!command && extensions.commandVisible(name))return chat.submit(text,mode);
    const run = () => executeSlashCommand(text, route);
    const draft = chat.draft().trim();
    return draft === text || (route && /^\/\S*$/.test(draft)) ? chat.runDraftCommand(run) : run();
  }
  return {...chat,activateDevice,deviceScope,extensions,engineReady,management,backend,call,callAsync:bridge.callAsync,request:bridge.request,requestAsync:bridge.requestAsync,startupFailure,readCatalog,showNotice,notice:bridge.notice,runtime,settings,starting,progress,overlay,doctorReport,
    skipLaunchpad: snapshot.skipLaunchpad === true,
    restoreCachedDevice,
    conversation,
    selectModel,
    selectBillingGroup,
    billingGroup,
    modelSelected,
    sessionTree,
    migrations,
    selectedTerminalId,
    sharePayload,
    gitStatus,
    terminals,
    verboseTranscript,
    workspaces,
    folders,
    channels,
    models,
    skills,
    hostCommands,
    slashContributions,
    presets,
    permissions,
    choiceName,
    remoteHosts,
    sessionProvider: (id = chat.activeSessionId()) =>
      id
        ? (sessionProviders()[id] ??
          (id === chat.activeSessionId() ? currentModel()?.provider : undefined))
        : chat.draftSetup().model?.provider,
    modelKey,
    currentModel,
    defaultModel,
    setDefaultModel,
    catalogErrors,
    catalogPending,
    shells,
    preferredShell,
    selectShell,
    pairedComputers,
    refreshBootstrap,
    updateSettings,
    startRuntime,
    ensureRuntime,
    stopRuntime,
    runDoctor,
    ensureTerminal,
    refreshGit,
    executeSlashCommand,
    sendPrompt,
  };
}
export type DshStore=ReturnType<typeof createDshStore>;
