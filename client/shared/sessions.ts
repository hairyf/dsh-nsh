import { formatComment, type DraftComment } from "./draft-comments";
import { queuedFiles } from "./queued-files";
import { withoutAppNotes } from "./prompt-text";
import { signal } from "nsh";
import { createPreviewCache, previewItems, previewLimit, previewValue } from "./conversation-cache";
import type {
  AppSettings,
  BranchOutcome,
  QueuedMessage,
  SessionSummary,
  TranscriptState,
  RuntimeStatus,
  WorkspaceRecord,
} from "./domain-types";
import type { connectBridge } from "./bridge";
import type { extensionEvents } from "../inject/extension-events";
import { isSshPath } from "./ssh-workspace";
import { imageUploads, MESSAGE_LIMIT, pathToken, validateAttachments, type DraftImage, type ImageReceipt } from "./prompt-images.ts";

export type Delivery = "steer" | "queue" | "interrupt";
type Destination = {cwd?: string; workspaceId?: string};
type ModelPick = { provider: string; model: string; reasoningEffort?: string };
export type BillingPick = { provider: string; model: string; group: string };
type Setup = {
  preset?: string;
  permission?: string;
  planMode?: boolean;
  model?: ModelPick;
  billing?: BillingPick;
};
type NewSession = Destination & {
  title?: string;
  model?: string;
  preset?: string;
  permission?: string;
};

function inProgress(state: SessionSummary["state"]) {
  return state === "running" || state === "waiting-approval" || state === "waiting-question";
}

function transcriptStatus(value: TranscriptState): SessionSummary["state"] {
  if (value.approvals?.length) return "waiting-approval";
  if (value.questions?.length) return "waiting-question";
  if (value.running) return "running";
  return value.turnError ? "error" : "idle";
}

// A draft is not a local session. No id, counters or estimated usage until the host replies.
function blank(settings: AppSettings, cwd?: string): TranscriptState {
  return {
    sessionId: "", title: "", backend:"dsh", cwd: cwd ?? null,
    permission:settings.defaultPermission, preset:settings.defaultPreset, model:settings.defaultModel,
    effort:settings.defaultEffort, planMode:false, running:false, workingActivity:"", cursor:0,
    items:[], turns:[], queue:[], questions:[], approvals:[], changes:[], artifacts:[], jobs:[], subagents:[],
    todos:[], team:{enabled:false,tasks:[],members:[],messages:[]},
    trajectory:{steps:[],hotspots:[]}, goal:{id:null,revision:null,active:false,paused:false,objective:"",phase:"",updatedAt:0},
    timeline:{activePlanId:null, planTitle:"", paused:false,progressPercent:0,tasks:[],reports:[]},
    context:{systemTokens:0, promptTokens:0, assistantTokens:0,thinkingTokens:0,toolTokens:0,totalTokens:0,maxTokens:0,percent:0},
    metrics:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheHitRate:0,requestCacheHitRate:0,tpsCurrent:0,tpsAvg:0,tpsP95:0,tpsSamples:[],costUsd:null,costCny:null,subagentCostUsd:null,subagentCostCny:null,turnCount:0},
  };
}

export { blank as blankTranscript };

function conversationPreview(state: TranscriptState) {
  const items = previewItems(state.items);
  const first = items[0]?.seq;
  const files = state.artifacts?.slice(-previewLimit) ?? [];
  return {
    hasMessages: items.length > 0 || !state.items.length,
    items,
    turns: state.turns?.slice(-previewLimit) ?? [],
    model: state.model,
    effort: state.effort,
    planMode: state.planMode,
    todos: previewValue(state.todos ?? [], []),
    goal: previewValue(state.goal, undefined),
    timeline: state.timeline && previewValue({ ...state.timeline, reports: [] }, undefined),
    artifacts: previewValue(
      files.filter((file) => first != null && (file.endSeq == null || file.endSeq >= first)),
      [],
    ),
    turnError: previewValue(state.turnError, undefined),
    workingActivity: previewValue(state.workingActivity, ""),
    running: state.running && !state.approvals?.length && !state.questions?.length,
    jobs: previewValue(
      state.jobs?.slice(-previewLimit).map((job) => ({ ...job, outputTail: "" })) ?? [],
      [],
    ),
  };
}

export function createSessions(
  bridge: ReturnType<typeof connectBridge>,
  settings:()=>AppSettings,
  runtime:()=>RuntimeStatus,
  defaultSetup?:()=>Setup|undefined,
  workspaces: () => WorkspaceRecord[] = () => bridge.snapshot.workspaces,
  onModelCreated?: (id: string, model: NonNullable<Setup["model"]>) => void,
  modelAvailable?: (provider: string, model: string) => boolean,
  reportSessionError?: (title: string, detail: string) => void,
  gateway = () => false,
  events?: Pick<
    ReturnType<typeof extensionEvents>,
    "preparing" | "hasHooks" | "beforeSend" | "sent"
  >,
  applyBilling?: (sessionId: string, pick: BillingPick) => Promise<void>,
) {
  const {call,request,showNotice,snapshot} = bridge;
  const sessions = signal(snapshot.sessions);
  const activeSessionId = signal<string|null>(null);
  const transcript = signal(blank(settings(), workspaces()[0]?.path));
  const previews = createPreviewCache<ReturnType<typeof conversationPreview>>();
  // Keep cached activity and failures out of command handling and notifications.
  const previewState = signal<TranscriptState | null>(null);
  const conversation = () => previewState() ?? transcript();
  const hasTranscript = signal(false);
  const draft = signal("");
  const draftImages = signal<readonly DraftImage[]>([]);
  const draftComments = signal<readonly DraftComment[]>([]);
  function addDraftComment(item: DraftComment) {
    const comment = item.comment.trim();
    if (!comment) return;
    const next = { ...item, comment };
    const body = formatComment(next);
    if (!draftComments().some(entry => formatComment(entry) === body)) draftComments.set([...draftComments(), next]);
  }
  function removeDraftComment(item: DraftComment) {
    draftComments.update(list => list.filter(entry => entry !== item));
  }
  const uploads = imageUploads();
  // Pending images and generic documents only have single-use receipts.
  // Retain recent attachments in this device's memory for draft restoration.
  const sentFiles = new Map<string, DraftImage[]>();
  function rememberFiles(sessionId: string, requestId: string, images: readonly DraftImage[]) {
    if (!images.length) return;
    sentFiles.set(JSON.stringify([sessionId, requestId]), [...images]);
    let remaining = MESSAGE_LIMIT;
    let count = 0;
    for (const [id, batch] of [...sentFiles].reverse()) {
      for (const file of batch) remaining -= file.size;
      if (remaining < 0 || ++count > 100) sentFiles.delete(id);
    }
  }
  function recentFiles(requestId: string | null) {
    return sentFiles.get(JSON.stringify([activeSessionId(), requestId])) ?? [];
  }
  const focusRequest = signal(0);
  const quotedText = signal<string | null>(null);
  const defaultDelivery = () => settings().generationDelivery ?? "steer";
  const sendMode = signal<Delivery>(defaultDelivery());
  const sending = signal(false);
  const openingDraft = signal<Setup | null>(null);
  function finishSending() {
    openingDraft.set(null);
    sending.set(false);
  }
  type PrepareWorkspace = () => Promise<boolean> | undefined;
  const prepareWorkspace = signal<PrepareWorkspace | undefined>(undefined);
  function bindWorkspaceConnection(prepare: PrepareWorkspace) {
    prepareWorkspace.set(prepare);
    return () => {
      if (prepareWorkspace() === prepare) prepareWorkspace.set(undefined);
    };
  }
  const syncing = signal(false);
  const reconnectingSession = signal(false);
  const syncError = signal("");
  const inputHistory = signal<string[]>([]);
  const drafts = new Map<string,{text:string;quote:string|null;comments?:readonly DraftComment[];images?:readonly DraftImage[]}>();
  const retries = new Map<string, { text: string; requestId: string; wait: Submission }>();
  const choices = new Map<string,Setup>();
  // A new session has no ID until after create. Retain a failed choice on that
  // session so a retry cannot quietly bill the first prompt at a different rate.
  const pendingBilling = new Map<string, BillingPick>();
  const draftSetup = signal<Setup>({});
  function chooseSetup(pick: Setup) {
    const next = { ...choices.get(key()), ...pick };
    if (
      next.billing &&
      (next.billing.provider !== next.model?.provider || next.billing.model !== next.model.model)
    )
      delete next.billing;
    if(next.model===undefined)delete next.model;
    choices.set(key(),next);
    draftSetup.set(next);
  }
  let destination:Destination = {};
  // A template gets its own draft so its initial text never replaces a workspace's unsent input.
  let template: {text:string; previous?:Destination} | undefined;
  let generation = 0;
  function submission(text: string, mode: Delivery) {
    return {
      generation,
      originalText: text,
      originalMode: mode,
      text,
      mode,
      field: draft(),
      comments: draftComments(),
      quote: quotedText(),
      images: draftImages(),
      setup: activeSessionId() ? null : draftSetup(),
    };
  }
  type Submission = ReturnType<typeof submission>;
  function unchanged(wait: Submission) {
    return wait.generation === generation && wait.field === draft() && wait.quote === quotedText() &&
      wait.images === draftImages() && wait.comments === draftComments();
  }
  function remoteWorkspace() {
    return isSshPath(destination.cwd) || isSshPath(transcript().cwd) ||
      !!destination.workspaceId && workspaces().some(w => w.id === destination.workspaceId && isSshPath(w.path));
  }
  // Local and paired hosts use the same RPCs as SSH. Only synchronous adapters
  // without a native async dispatcher need the immediate return path.
  const asyncSession = () => !!bridge.backend?.dispatchAsync || remoteWorkspace();
  let pending: Submission | undefined;
  let reading: Promise<TranscriptState> | undefined;
  const inFlight = new Map<string, Submission>();
  let deadline = 0;
  let nextRead = 0;
  let lastTurnError: string | null | undefined;
  let owner = "";
  const key = (id = activeSessionId()) => JSON.stringify([owner, id, id ? null : destination.workspaceId ?? destination.cwd ?? "", template?.text]);
  function switchOwner(next: string) {
    if (owner === next) return false;
    inFlight.clear();
    sentFiles.clear();
    previews.clear();
    if (!owner) { owner = next; return false; }
    sessions.set([]);
    inputHistory.set([]);
    switchTo(null, {}, false, next);
    return true;
  }
  const draftGeneration = () => generation;
  const recalls = signal(new Map<string, number>());
  const recalling = () => recalls().has(key());
  function validateDraftImages(next: readonly DraftImage[]) {
    validateAttachments(next);
    // Bound retained clipboard data even when moving between many chats.
    let bytes = next.reduce((sum, image) => sum + image.size, 0);
    for (const saved of drafts.values())
      for (const image of saved.images ?? []) bytes += image.size;
    for (const reserved of recalls().values()) bytes += reserved;
    if (bytes > 32 * 1024 * 1024) throw new Error("image/memory");
  }
  function attachImages(images: DraftImage[]) {
    if (!images.length || sending() || recalling()) return;
    const next = [...draftImages(), ...images];
    validateDraftImages(next);
    draftImages.set(next);
  }
  function removeImage(index: number) {
    const images = draftImages();
    if (!images[index]) return;
    uploads.forget(retries.get(key())?.wait.images ?? [images[index]]);
    retries.delete(key());
    draftImages.set(images.filter((_, i) => i !== index));
    if (pending) {
      pending = undefined;
      finishSending();
    }
  }
  function resetSync() {
    generation++;
    sendMode.set(defaultDelivery());
    reading = undefined;
    lastTurnError=undefined;
    pending = undefined;
    finishSending();
    syncing.set(false);
    reconnectingSession.set(false);
    syncError.set("");
    deadline = 0;
    nextRead = 0;
  }
  function invalidate(keepTranscript = false) {
    inFlight.clear();
    resetSync();
    if (keepTranscript) {
      if (activeSessionId()) {
        syncing.set(true);
        reconnectingSession.set(true);
      }
      return;
    }
    sentFiles.clear();
    previews.clear();
    previewState.set(null);
    hasTranscript.set(false);
  }
  const previewKey = (row: SessionSummary) => [owner, row.backend, row.id, row.createdAt];
  function switchTo(id:string|null, target:Destination, carry=false, nextOwner=owner, initialText?:string) {
    // Save a confirmed snapshot only on departure, never on every streaming tick.
    const previous = transcript();
    if (hasTranscript() && !syncing() && !syncError() && owner === nextOwner) {
      const row = sessions().find((s) => s.id === previous.sessionId);
      if (row && previous.items) {
        previews.save(previewKey(row), conversationPreview(previous));
      }
    }
    resetSync();
    if (!carry) drafts.set(key(), {text:draft(),quote:quotedText(),images:draftImages(),comments:draftComments()});
    else drafts.delete(key());
    template = initialText ? {
      text:initialText,
      previous:template ? template.previous : activeSessionId() ? undefined : destination,
    } : undefined;
    const changingDevice = owner !== nextOwner;
    owner = nextOwner;
    activeSessionId.set(id);
    if(id && sessions().some(row=>row.id===id && row.unread)){
      sessions.update(rows=>rows.map(row=>row.id===id?{...row,unread:false}:row));
    }
    destination=target;
    draftSetup.set(choices.get(key()) ?? {});
    if (!carry) {
      const saved=drafts.get(key());
      drafts.delete(key());
      draftComments.set(saved?.comments ?? []);
      draftImages.set(saved?.images ?? []);
      draft.set(saved?.text || initialText || "");
      quotedText.set(saved?.quote ?? null);
    }
    const empty = blank(
      settings(),
      target.cwd ?? (target.workspaceId || changingDevice ? undefined : workspaces()[0]?.path),
    );
    const item=sessions().find(s=>s.id===id);
    const preview = item && previews.read(previewKey(item));
    hasTranscript.set(!!preview?.hasMessages);
    if (item) {
      transcript.set({
        ...empty,
        items: preview?.items ?? [],
        turns: preview?.turns ?? [],
        sessionId: item.id,
        title: item.title,
        backend: item.backend,
        model: item.model ?? preview?.model ?? empty.model,
        effort: item.effort ?? preview?.effort ?? empty.effort,
        permission: item.permission,
        preset: item.preset,
      });
    } else transcript.set(empty);
    previewState.set(
      preview
        ? {
            ...transcript(),
            planMode: preview.planMode,
            todos: preview.todos,
            goal: preview.goal ?? empty.goal,
            timeline: preview.timeline ?? empty.timeline,
            artifacts: preview.artifacts,
            turnError: preview.turnError,
            running: preview.running && item.state === "running",
            workingActivity: preview.workingActivity,
            jobs: preview.jobs,
          }
        : null,
    );
    if(id) {
      if (asyncSession()) syncing.set(true);
      if (inFlight.has(key())) sending.set(true);
      refreshActiveTranscript();
    }
  }
  function syncDraftWorkspace() {
    const cwd = workspaces()[0]?.path;
    if (!cwd || activeSessionId() || destination.workspaceId || transcript().cwd) return;
    transcript.update((current) => ({ ...current, cwd }));
  }
  function newDraft(cwd?:string,workspaceId?:string){
    // The initial blank chat may have an implicit workspace, while the sidebar supplies its ID.
    const workspace = workspaceId ? workspaces().find((w) => w.id === workspaceId) : undefined;
    if (workspace && isSshPath(workspace.path)) cwd = workspace.path;
    const previous = template?.previous;
    const returning = previous && cwd === destination.cwd && (!workspaceId || workspaceId === destination.workspaceId);
    switchTo(null,returning ? previous : {cwd,workspaceId});
  }
  function newDraftHere(cwd = transcript().cwd) {
    const sid = activeSessionId();
    const id =
      (sid && sessions().find((s) => s.id === sid)?.workspaceId) ?? destination.workspaceId;
    const workspace = workspaces().find((w) => (id ? w.id === id : w.path === cwd));
    if (workspace && isSshPath(workspace.path)) newDraft(workspace.path, workspace.id);
    else newDraft(cwd ?? undefined);
  }
  function startTemplate(prompt:string,workspaceId?:string) {
    const id = destination.workspaceId ?? workspaceId;
    const workspace = id ? workspaces().find((w) => w.id === id) : undefined;
    const cwd =
      workspace && isSshPath(workspace.path) ? workspace.path : (transcript().cwd ?? undefined);
    switchTo(null, { cwd, workspaceId: id }, false, owner, prompt);
  }
  function selectSession(id:string){
    if(!id) return;
    if (id === activeSessionId()) {
      refreshActiveTranscript();
      return;
    }
    const s=sessions().find(s=>s.id===id);
    switchTo(id,{cwd:s?.cwd ?? undefined,workspaceId:s?.workspaceId ?? undefined});
  }
  const completionListeners=new Set<(row:SessionSummary)=>void>();
  function onSessionDone(listener:(row:SessionSummary)=>void){
    completionListeners.add(listener);
    return ()=>{completionListeners.delete(listener);};
  }
  function mergeUnread(row:SessionSummary, previous?:SessionSummary, live=true):SessionSummary {
    const finished=live && !!previous && inProgress(previous.state) && row.state==="idle" && !row.archived;
    if(finished && !row.parentSessionId && !previous?.parentSessionId &&
       !(row.id===activeSessionId() && transcript().turnError)){
      for(const listener of completionListeners)listener(row);
    }
    const unread=row.id!==activeSessionId() && !row.archived && row.state==="idle" &&
      (previous ? finished || previous.unread : row.unread);
    return unread===row.unread ? row : {...row,unread};
  }
  function replaceSessions(rows:SessionSummary[],live=true){
    const previous=new Map(sessions().map(row=>[row.id,row]));
    const followed = transcript();
    const state = transcriptStatus(followed);
    sessions.set(rows.map(row => {
      // A list refresh can carry less detail than the followed turn.
      const prior = previous.get(row.id);
      if (row.id === followed.sessionId && (state === "waiting-question" || state === "waiting-approval" || (state === "error" && row.state === "idle"))) {
        row = { ...row, state };
      } else if (prior?.state === "error" && row.state === "idle" && row.updatedAt <= prior.updatedAt) {
        row = { ...row, state: "error" };
      }
      return mergeUnread(row, prior, live);
    }));
  }
  let nextBackgroundRead = 0,
    readingBackground = false;
  async function refreshBackground() {
    if (readingBackground || Date.now() < nextBackgroundRead || !runtime().connected) return;
    if (gateway() && syncing()) return;
    nextBackgroundRead = Date.now() + (gateway() ? 5000 : 1500);
    const running = sessions().filter(
      (row) => inProgress(row.state) && row.id !== activeSessionId() && !row.archived,
    );
    if (!running.length) return;
    readingBackground = true;
    try {
      const rows=await bridge.requestAsync<SessionSummary[]>("sessions/list");
      if(!runtime().connected)return;
      // Keep concurrent renames, pin changes and new turns; never restore removed rows.
      const watched=new Set(running);
      const latest=new Map(rows.map(row=>[row.id,row]));
      let changed=false;
      const updated=sessions().map(row=>{
        if(!watched.has(row) || row.id===activeSessionId())return row;
        const next=latest.get(row.id);
        if(!next)return row;
        if(next.state===row.state){
          if(JSON.stringify(next.projectionValues)===JSON.stringify(row.projectionValues))return row;
          changed=true;
          return {...row,projectionValues:next.projectionValues};
        }
        changed=true;
        return mergeUnread({...row,state:next.state,updatedAt:next.updatedAt,title:next.title,projectionValues:next.projectionValues},row);
      });
      if(changed)sessions.set(updated);
    } catch {
      // A transient list failure is not a completed turn. Retry on the next tick.
      nextBackgroundRead=Date.now()+4000;
    } finally { readingBackground=false; }
  }
  // A reply belongs to the active device and conversation that initiated it.
  // Retire stale errors too, so they cannot open a notice over another chat.
  async function sessionCall<T>(action: string, params: Record<string, unknown> = {}) {
    const started = generation;
    try {
      const result = await bridge.requestAsync<T>(action, params);
      return started === generation ? result : null;
    } catch (error) {
      if (started === generation && runtime().connected)
        showNotice(action, error instanceof Error ? error.message : String(error), "error");
      return null;
    }
  }
  let listRevision = 0;
  async function reloadSessions() {
    const revision = ++listRevision;
    const rows = await sessionCall<SessionSummary[]>("sessions/list");
    if (!rows || revision !== listRevision) return null;
    replaceSessions(rows);
    return rows;
  }
  const commands = new Set<string>();
  async function sessionCommand<T>(action: string, params: Record<string, unknown>) {
    const id = JSON.stringify([generation, action, params.sessionId, params.id, params.eventId]);
    if (commands.has(id)) return null;
    commands.add(id);
    try {
      const result = await sessionCall<T>(action, params);
      if (result && action !== "sessions/fork" && params.sessionId === activeSessionId()) {
        reading = undefined;
        refreshActiveTranscript();
      }
      return result;
    } finally {
      commands.delete(id);
    }
  }
  async function branchSession(sessionId: string, seq?: number) {
    const zh = settings().lang === "zh-CN";
    if (
      seq != null &&
      (activeSessionId() !== sessionId || transcript().running || syncing() || sending())
    ) {
      showNotice(
        "DSH",
        zh ? "请等当前轮次和同步结束再试。" : "Wait for the turn and sync to finish.",
        "warning",
      );
      return null;
    }
    const branch = await sessionCommand<BranchOutcome>("sessions/fork", { sessionId, seq });
    if(!branch?.id) return null;
    const started = generation;
    const rows = await reloadSessions();
    if (generation !== started) return null;
    if(!rows?.some(row=>row.id===branch.id)) {
      showNotice("DSH",zh?`已创建分支 ${branch.id}，请刷新会话列表。`:`Branch ${branch.id} was created. Refresh the session list.`,"warning");
      return null;
    }
    selectSession(branch.id);
    if(branch.queueStateUnknown || branch.leftQueued>0) {
      showNotice("DSH",zh?"分支可能保留了排队消息，请在发送前检查队列。":"The branch may retain queued messages. Check its queue before sending.","warning");
    }
    return branch;
  }
  function sessionParams(opts:NewSession){
    if(!runtime().connected) return null;
    const fallback=defaultSetup?.();
    const picked=choices.get(key());
    // The summary's permission alone does not configure DSH. The host must
    // acknowledge the selected permission before the first prompt is delivered.
    const permission = opts.permission ?? picked?.permission ?? settings().defaultPermission;
    const { billing, ...setup } = { ...fallback, ...picked, permission };
    if (setup.model && modelAvailable && !modelAvailable(setup.model.provider, setup.model.model)) {
      showNotice(
        "DSH",
        settings().lang === "zh-CN"
          ? "所选模型不可用，请重新选择模型。"
          : "Selected model unavailable. Choose another model.",
        "warning",
      );
      return null;
    }
    return { request: { ...destination, ...opts, permission, setup }, billing };
  }
  function openCreated(
    s: SessionSummary | null,
    params: NonNullable<ReturnType<typeof sessionParams>>,
    carry: boolean,
  ) {
    const { setup } = params.request;
    if(!s?.id) return null;
    if(setup.model)onModelCreated?.(s.id,setup.model);
    choices.delete(key());
    sessions.update(rows=>[s,...rows.filter(row=>row.id!==s.id)]);
    switchTo(s.id,{cwd:s.cwd ?? undefined,workspaceId:s.workspaceId ?? undefined},carry);
    if (params.billing) pendingBilling.set(key(), params.billing);
    return s;
  }
  function createSession(opts:NewSession={},carry=false){
    const params = sessionParams(opts);
    if (!params) return null;
    return openCreated(call<SessionSummary>("sessions/create", params.request), params, carry);
  }
  function runDraftCommand(run: () => boolean) {
    // Navigation can park the invoking draft and restore another one with identical text.
    const source = key();
    const text = draft();
    if (!run()) return false;
    if (key() === source) {
      if (draft() === text && !sending()) draft.set("");
    } else {
      const saved = drafts.get(source);
      if (saved?.text === text) saved.text = "";
    }
    return true;
  }
  function clearSent(draftKey: string, wait: Submission) {
    if (draftKey === key()) {
      if (wait.images.length && wait.images === draftImages()) draftImages.set([]);
      if (wait.comments.length && wait.comments === draftComments()) draftComments.set([]);
      if (wait.field === draft()) draft.set("");
      if (wait.quote === quotedText()) quotedText.set(null);
      return;
    }
    const saved = drafts.get(draftKey);
    if (!saved) return;
    if (saved.images === wait.images) saved.images = [];
    if (saved.comments === wait.comments) saved.comments = [];
    if (saved.text === wait.field) saved.text = "";
    if (saved.quote === wait.quote) saved.quote = null;
  }
  function confirmDelivery(
    draftKey: string,
    sessionId: string,
    requestId: string,
    wait: Submission,
  ) {
    if (retries.get(draftKey)?.requestId !== requestId) return;
    retries.delete(draftKey);
    uploads.forget(wait.images);
    clearSent(draftKey, wait);
    events?.sent({
      sessionId,
      requestId,
      text: wait.text,
      mode: wait.mode,
      attachmentCount: wait.images.length,
    });
    if (key() !== draftKey) return;
    rememberFiles(
      sessionId,
      requestId,
      wait.images.filter((file) => !file.directory),
    );
    if (wait.text)
      inputHistory.update((list) =>
        [wait.text, ...list.filter((v) => v !== wait.text)].slice(0, 200),
      );
  }
  function deliver(wait: Submission) {
    const { text, mode, quote, images, comments } = wait;
    const sessionId=activeSessionId();
    if(!sessionId) return null;
    const remote = asyncSession();
    const draftKey = key(sessionId);
    const valid = () => (remote ? inFlight.get(draftKey) === wait : wait.generation === generation);
    const current = transcript();
    const question = current.questions.length === 1 ? current.questions[0] : undefined;
    if (
      !comments.length &&
      !images.length &&
      !quote &&
      mode === "steer" &&
      !current.approvals.length &&
      question?.questions.length === 1 &&
      !question.questions[0].hideCustomInput &&
      !question.questions[0].secret &&
      !question.intent &&
      !question.questions[0].intent
    ) {
      const params = {
        sessionId,
        clientId: question.clientId,
        eventId: question.eventId,
        answers: [{ id: question.questions[0].id, selected: [], custom: text }],
      };
      type Answer = { ok: boolean; eventId: string };
      const answered = (ok: Answer | null) => {
        if(!valid() || !ok?.ok || ok.eventId!==question.eventId)return null;
        clearSent(draftKey, wait);
        if (draftKey === key()) nextRead = 0;
        if (!remote) refreshActiveTranscript();
        return ok;
      };
      if (remote) return bridge.requestAsync<Answer>("questions/respond", params).then(answered);
      return answered(call<Answer>("questions/respond", params));
    }
    if(current.questions.length && mode==="steer") {
      showNotice("DSH",settings().lang==="zh-CN"?"请在问卷中完成回答。":"Use the question form to respond.","warning");
      return null;
    }
    const prompt=quote ? `> ${quote.replace(/\n/g,"\n> ")}\n\n${text}` : text;
    const folders = images.flatMap(file => file.directory ? [pathToken(file.directory)] : []);
    const body = [...comments.map(formatComment), prompt, ...folders].filter(Boolean).join("\n\n");
    const retry = retries.get(draftKey);
    const same =
      retry?.text === body &&
      retry.wait.mode === mode &&
      (retry.wait.images === images || (!retry.wait.images.length && !images.length));
    const requestId = same ? retry.requestId : call<string>("sessions/requestId");
    if (!requestId) return null;
    if (retry && !same) {
      uploads.forget(retry.wait.images);
      retries.delete(draftKey);
    }
    const uploadArgs = (image: DraftImage) =>
      [
        image.kind === "file" ? "sessions/uploadFile" : "sessions/uploadImage",
        {
          sessionId,
          name: image.name,
          mediaType: image.mediaType,
          data: image.data,
        },
      ] as const;
    const uploadFailed = () => {
      if (!unchanged(wait)) return null;
      showNotice("DSH",settings().lang==="zh-CN"?"附件上传失败，未发送。请检查格式、大小及连接后重试。":"Attachment upload failed. Nothing was sent. Check the format, size and connection before retrying.","error");
      return null;
    };
    const failed = (e: unknown) => {
      if (!valid()) return null;
      const reason=e instanceof Error?e.message:String(e);
      if (!reason.startsWith("session/outcome-unknown:") && reason !== "session/prompt-in-flight") {
        retries.delete(draftKey);
        uploads.forget(images);
      }
      if (draftKey === key()) {
        if (reason.includes("session/follow disconnected:")) {
          syncing.set(true);
          reconnectingSession.set(true);
        } else if (runtime().connected) showNotice("DSH", reason, "error");
      }
      return null;
    };
    const delivered = (value: TranscriptState) => {
      if (!valid()) return null;
      if (value?.sessionId !== sessionId) return failed("session/snapshot-mismatch");
      confirmDelivery(draftKey, sessionId, requestId, wait);
      if (wait.generation !== generation) return null;
      // A poll started while sending may still carry the previous snapshot.
      reading = undefined;
      transcript.set(value);
      sessions.update(rows=>rows.map(s=>s.id===sessionId?{...s,preview:text || comments[0]?.comment || "",state:transcriptStatus(value),updatedAt:Date.now()}:s));
      nextRead=0;
      return value;
    };
    const sendPrompt = (attachments: ImageReceipt[]) => {
      if (!unchanged(wait) || !runtime().connected) return null;
      // A lost transport can retire this callback before an acknowledgement.
      // Keep the id and receipts until a definitive reply or a matching echo.
      retries.set(draftKey, { text: body, requestId, wait });
      nextRead = 0;
      const params = {sessionId,mode,text:body,requestId,...(attachments.length ? {attachments} : {})};
      if (remote) return bridge.requestAsync<TranscriptState>("sessions/prompt", params).then(delivered, failed);
      try {return delivered(request<TranscriptState>("sessions/prompt", params));}
      catch(e){return failed(e);}
    };
    if (!images.length) return sendPrompt([]);
    if (remote) {
      return uploads.stageAsync(draftKey, images, image => {
        if (!unchanged(wait)) throw new Error("session/draft-changed");
        return bridge.requestAsync<ImageReceipt>(...uploadArgs(image));
      }).then(sendPrompt, uploadFailed);
    }
    let attachments: ImageReceipt[];
    try {attachments = uploads.stage(draftKey, images, image => request<ImageReceipt>(...uploadArgs(image)));}
    catch {return uploadFailed();}
    return sendPrompt(attachments);
  }
  function send(wait: Submission) {
    sending.set(true);
    const draftKey = key();
    const billing = pendingBilling.get(draftKey);
    const sessionId = activeSessionId();
    if (sessionId && billing && applyBilling) {
      void applyBilling(sessionId, billing).then(
        () => {
          if (pendingBilling.get(draftKey) === billing) pendingBilling.delete(draftKey);
          if (generation !== wait.generation) return;
          if (unchanged(wait) && runtime().connected) send(wait);
          else finishSending();
        },
        (error) => {
          if (generation !== wait.generation) return;
          finishSending();
          showNotice("DSH", String(error), "error");
        },
      );
      return true;
    }
    if (asyncSession()) {
      // Ignore a background poll started before this prompt.
      reading = undefined;
      inFlight.set(draftKey, wait);
      void Promise.resolve(deliver(wait))
        .catch((error) => {
          if (inFlight.get(draftKey) === wait && key() === draftKey)
            showNotice("DSH", String(error), "error");
        })
        .finally(() => {
          if (inFlight.get(draftKey) !== wait) return;
          inFlight.delete(draftKey);
          if (key() === draftKey) {
            finishSending();
            nextRead = 0;
          }
        });
      return true;
    }
    try {
      return deliver(wait);
    } finally {
      finishSending();
    }
  }
  function refreshActiveTranscript(): TranscriptState|null {
    const sessionId=activeSessionId();
    if(!sessionId) return null;
    if (gateway() && !runtime().connected) return null;
    const remote = asyncSession();
    const started = generation;
    const received = (value: TranscriptState) => {
      if(value.sessionId!==sessionId) throw new Error("session/snapshot-mismatch");
      const now = Date.now();
      const state = transcriptStatus(value);
      const current = sessions().find(row => row.id === sessionId);
      const ended = !inProgress(state) && (transcript().running || (current && inProgress(current.state)));
      const draftKey = key(sessionId);
      const retry = retries.get(draftKey);
      if (
        retry &&
        (value.items?.some((item) => item.role === "user" && item.requestId === retry.requestId) ||
          value.queue?.some((item) => item.inboxId && item.requestId === retry.requestId))
      ) {
        confirmDelivery(draftKey, sessionId, retry.requestId, retry.wait);
        // A follow echo is authoritative even if the HTTP receipt is delayed.
        if (inFlight.get(draftKey) === retry.wait) {
          inFlight.delete(draftKey);
          finishSending();
        }
      }
      transcript.set(value);
      previewState.set(null);
      hasTranscript.set(true);
      const expired=deadline!==0 && Date.now()>=deadline;
      syncing.set(false); deadline=0; syncError.set("");
      reconnectingSession.set(false);
      // Follow text at the runtime tick rate; keep slower polling for tool-only work.
      nextRead=now+(value.running ? (value.items.at(-1)?.streaming ? 100 : 200) : 2000);
      if (current && (ended || current.state !== state)) {
        sessions.update(rows=>rows.map(row=>row.id===sessionId ? mergeUnread({
          ...row,title:value.title || row.title,state,
        },row) : row));
      }
      if (ended && remote) {
        const before = sessions();
        void bridge.requestAsync<SessionSummary[]>("sessions/list").then(rows => {
          if (started === generation && sessions() === before) replaceSessions(rows);
        }, () => { /* Keep the completed transcript on a transient list failure. */ });
      } else if (ended) reloadSessions();
      if(value.turnError && lastTurnError!==value.turnError) reportSessionError?.(value.title,value.turnError);
      lastTurnError=value.turnError;
      const wait=pending;
      if(wait){
        pending=undefined;
        if(!expired && unchanged(wait) && runtime().connected) send(wait);
        else finishSending();
        if(expired)showNotice("DSH",settings().lang==="zh-CN"?"同步超时，请重新发送":"Sync timed out. Send again.","warning");
      }
      return value;
    };
    const failed = (error: unknown) => {
      const now = Date.now();
      let reason = error instanceof Error ? error.message : String(error);
      const lost =
        reason.startsWith("session/follow disconnected:") ||
        (gateway() && reason.startsWith("runtime/not-connected"));
      if (reason.includes("session/snapshot-pending") || lost) {
        if (!deadline) deadline = now + (gateway() ? 32000 : 10000);
        if (now < deadline) {
          if (lost && !syncError()) reconnectingSession.set(true);
          syncing.set(true);
          nextRead = now + 100;
          return null;
        }
        reason = settings().lang === "zh-CN" ? "对话同步超时" : "Conversation sync timed out";
      }
      const repeat=syncError()===reason;
      resetSync();
      if (inFlight.has(key())) sending.set(true);
      syncError.set(reason);
      nextRead = Date.now() + 2000;
      if(!repeat)reportSessionError?.("DSH",reason);
      return null;
    };
    if (remote) {
      if (reading || (sending() && !syncing() && !syncError() && !retries.has(key()))) return null;
      if (!hasTranscript()) syncing.set(true);
      const read = reading = bridge.requestAsync<TranscriptState>("sessions/get", {sessionId});
      void read.then(value => {
        if (reading === read) received(value);
      }).catch(error => {
        if (reading === read) failed(error);
      }).finally(() => {
        if (reading === read) reading = undefined;
      });
      return null;
    }
    try {return received(request<TranscriptState>("sessions/get",{sessionId}));}
    catch (error) {return failed(error);}
  }
  function tick(){
    void refreshBackground();
    if (!activeSessionId() || !runtime().connected) return;
    if (pending && !unchanged(pending)) {
      pending = undefined;
      finishSending();
    }
    if (Date.now() >= nextRead) refreshActiveTranscript();
  }
  async function recallQueued(row: QueuedMessage) {
    const sessionId = activeSessionId();
    const started = generation;
    const source = key();
    if (
      !sessionId ||
      sessionId !== transcript().sessionId ||
      !row.inboxId ||
      row.sourceKind !== "user" ||
      !runtime().connected ||
      syncing() ||
      syncError() ||
      sending() ||
      recalling() ||
      events?.preparing()
    )
      return false;
    const zh = settings().lang === "zh-CN";
    const body = withoutAppNotes(row.text);
    const { requestId, text, attachments } = row;
    const expected = { requestId, text, attachments };
    const current = () =>
      transcript().queue.some(
        (q) =>
          q.id === row.id &&
          q.inboxId === row.inboxId &&
          q.requestId === requestId &&
          q.text === text &&
          JSON.stringify(q.attachments) === JSON.stringify(attachments),
      );
    if (!current() || (!body.trim() && !attachments.length)) return false;
    recalls.set(new Map(recalls()).set(source, 0));
    let failure = zh ? "无法读取附件，请重试。" : "Could not load the attachments. Try again.";
    try {
      const files = await queuedFiles(row, sessionId, recentFiles(requestId), bridge.requestAsync);
      if (generation !== started || source !== key() || !current() || !runtime().connected)
        return false;
      failure = zh
        ? "草稿附件超过上限，请先移除部分附件。"
        : "Remove some draft attachments to make room.";
      validateDraftImages([...draftImages(), ...files]);
      recalls.set(
        new Map(recalls()).set(
          source,
          files.reduce((sum, file) => sum + file.size, 0),
        ),
      );
      failure = zh
        ? "未能确认撤回，请检查队列。"
        : "Could not confirm withdrawal. Check the queue.";
      const result = await bridge.requestAsync<QueuedMessage[]>("sessions/updateQueue", {
        sessionId,
        op: "remove",
        id: row.id,
        expected,
      });
      if (!Array.isArray(result)) throw Error("session/invalid-queue");
      // The RPC can outlive a navigation or a new keystroke. Merge into the
      // original device's latest draft only after the Host confirmed removal.
      const merge = (existing: string) => [existing, body].filter(Boolean).join("\n");
      if (source !== key()) {
        const saved = drafts.get(source) ?? { text: "", quote: null };
        saved.text = merge(saved.text);
        saved.images = [...(saved.images ?? []), ...files];
        drafts.set(source, saved);
        return true;
      }
      reading = undefined;
      transcript.update((state) => ({
        ...state,
        queue: state.queue.filter((q) => q.id !== row.id),
      }));
      draft.set(merge(draft()));
      if (files.length) draftImages.set([...draftImages(), ...files]);
      focusRequest.update((value) => value + 1);
      return true;
    } catch {
      if (source === key()) showNotice("DSH", failure, "warning");
      return false;
    } finally {
      const pending = new Map(recalls());
      pending.delete(source);
      recalls.set(pending);
      nextRead = 0;
    }
  }
  function canResumeQueue() {
    const chat = transcript();
    return (
      chat.sessionId === activeSessionId() &&
      chat.backend === "dsh" &&
      !chat.running &&
      runtime().connected &&
      !sending() &&
      !recalling() &&
      !syncing() &&
      !syncError() &&
      !draft().trim() &&
      !quotedText() &&
      !draftImages().length &&
      !draftComments().length &&
      chat.queue.some((item) => item.inboxId && item.sourceKind === "user")
    );
  }
  function resumeQueue() {
    const sessionId = activeSessionId();
    if (!sessionId || !canResumeQueue()) return;
    void sessionCommand("sessions/updateQueue", { sessionId, op: "resume" });
  }
  function waitForFirstSnapshot(wait: Submission) {
    pending = { ...wait, generation };
    openingDraft.set(wait.setup);
    sending.set(true);
  }
  async function createRemote(params: NonNullable<ReturnType<typeof sessionParams>>, wait: Submission) {
    try {
      const created = await bridge.requestAsync<SessionSummary>("sessions/create", params.request);
      if (generation !== wait.generation || !runtime().connected) return;
      if (!created?.id) throw new Error("session/create-failed");
      const shouldSend = unchanged(wait);
      openCreated(created, params, true);
      if (shouldSend) waitForFirstSnapshot(wait);
    } catch (error) {
      if (generation === wait.generation) showNotice("DSH", error instanceof Error ? error.message : String(error), "error");
    } finally {
      if (generation === wait.generation) sending.set(false);
    }
  }
  function currentDelivery(): Delivery {
    const chat = transcript();
    // A free-form question reply belongs to the open turn. The Host handles
    // queue order and recovery, including while approval is pending.
    if (!chat.running || chat.questions.length) return "steer";
    return sendMode();
  }
  function submit(text: string, mode: Delivery = currentDelivery(), includeImages = false) {
    if (events?.preparing() || recalling()) return null;
    const images = draftImages();
    const comments = draftComments();
    if(sending() || (!text && !images.length && !comments.length) || syncing() || syncError()) return null;
    // A tool action or a slash-command route can submit its own text. Only
    // the visible composer's Send operation may include the clipboard draft.
    if((images.length || comments.length) && (!includeImages || text.trimStart().startsWith("/"))) {
      showNotice("DSH", settings().lang==="zh-CN"?"运行命令前请先移除附件。":"Remove attachments before running a command.","warning");
      return null;
    }
    if(!runtime().connected) return null;
    const prepare = prepareWorkspace();
    const wait = submission(text, mode);
    // An ambiguous receipt must replay the same transformed payload with the
    // same request id. Form responses never enter the outgoing prompt hooks.
    const retry = retries.get(key())?.wait;
    if (
      events &&
      (events.hasHooks() || retry) &&
      !(mode === "steer" && transcript().questions.length)
    ) {
      if (
        retry &&
        retry.originalText === text &&
        retry.originalMode === mode &&
        retry.quote === wait.quote &&
        retry.comments === comments &&
        retry.images === images
      ) {
        wait.text = retry.text;
        wait.mode = retry.mode;
      } else {
        try {
          const message = events.beforeSend({
            sessionId: activeSessionId(),
            text,
            mode,
            attachmentCount: images.length,
          });
          if (
            !message ||
            !unchanged(wait) ||
            !runtime().connected ||
            (!message.text.trim() && !images.length && !comments.length)
          )
            return null;
          wait.text = message.text;
          wait.mode = message.mode;
        } catch {
          showNotice(
            "DSH",
            settings().lang === "zh-CN"
              ? "插件处理消息失败，草稿已保留。"
              : "An extension failed to prepare the message. Draft retained.",
            "error",
          );
          return null;
        }
      }
    }
    const connecting = prepare?.();
    if (connecting) {
      sending.set(true);
      void connecting
        .then((connected) => {
          if (generation !== wait.generation) return;
          sending.set(false);
          if (!connected || prepareWorkspace() !== prepare || !unchanged(wait)) return;
          if (runtime().connected && !syncing() && !syncError()) submitReady(wait);
        })
        .catch((error) => {
          if (generation !== wait.generation) return;
          sending.set(false);
          showNotice("DSH", String(error), "error");
        });
      return true;
    }
    return submitReady(wait);
  }
  function submitReady(wait: Submission) {
    const { images, comments, text, mode } = wait;
    if(!activeSessionId() || transcript().backend!=="dsh"){
      const title=text.slice(0,42) || comments[0]?.comment.slice(0,42) || images[0]?.name?.slice(0,42) || (settings().lang==="zh-CN"?"图片":"Image");
      if (asyncSession()) {
        const params = sessionParams({ title });
        if (!params) return null;
        sending.set(true);
        void createRemote(params, wait);
        return true;
      }
      const created=createSession({title},true);
      if(!created || syncError()) return null;
      if(syncing()) {
        waitForFirstSnapshot(wait);
        return created;
      }
    }
    return send(
      generation === wait.generation
        ? wait
        : {
            ...submission(text, mode),
            originalText: wait.originalText,
            originalMode: wait.originalMode,
          },
    );
  }
  return {
    hasTranscript,
    canResumeQueue,
    recalling,
    recallQueued,
    resumeQueue,
    conversation,
    sessions,
    switchOwner,
    onSessionDone,
    replaceSessions,
    activeSessionId,
    transcript,
    draft,
    quotedText,
    sendMode,
    sending,
    openingDraft: () => (sending() ? openingDraft() : null),
    bindWorkspaceConnection,
    canConnectWorkspace: () => !!prepareWorkspace(),
    syncing,
    reconnectingSession,
    syncError,
    inputHistory,
    draftComments,
    addDraftComment,
    removeDraftComment,
    draftImages,
    attachImages,
    removeImage,
    draftGeneration,
    runDraftCommand,
    recentFiles,
    focusRequest,
    selectSession,
    syncDraftWorkspace,
    newDraft,
    newDraftHere,
    startTemplate,
    createSession,
    branchSession,
    chooseSetup,
    setPendingBilling(pick?: BillingPick) {
      if (pick) pendingBilling.set(key(), pick);
      else pendingBilling.delete(key());
    },
    draftSetup,
    refreshActiveTranscript,
    reloadSessions,
    sessionCall,
    sessionCommand,
    submit,
    invalidate,
    tick,
  };
}
