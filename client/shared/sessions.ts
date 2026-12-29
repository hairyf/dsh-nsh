import { formatComment, type DraftComment } from "./draft-comments";
import { conversationDrafts, type DraftStorage } from "./conversation-drafts";
import { signal } from "nsh";
import { createPreviewCache, previewItems, previewLimit, previewValue } from "./conversation-cache";
import type {
  AppSettings,
  BranchOutcome,
  SessionSummary,
  TranscriptState,
  RuntimeStatus,
  WorkspaceRecord,
} from "./domain-types";
import type { connectBridge } from "./bridge";
import { isSshPath } from "./ssh-workspace";
import { imageUploads, MESSAGE_LIMIT, pathToken, validateAttachments, type DraftImage, type ImageReceipt } from "./prompt-images.ts";

export type Delivery = "steer" | "queue" | "interrupt";
type Destination = {cwd?: string; workspaceId?: string};
type Setup = {preset?:string; permission?:string; model?:{provider:string;model:string;reasoningEffort?:string}};
type NewSession = Destination & {title?:string; model?:string; preset?:string; permission?:string};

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
  modelAvailable?: (provider: string) => boolean,
  reportSessionError?: (title: string, detail: string) => void,
  savedDrafts?: { storage: DraftStorage; owner: string },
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
  const drafts = conversationDrafts(
    savedDrafts?.storage,
    () => transcript().questions?.some((item) => item.questions.some((q) => q.secret)),
    (reason) => {
      const zh = settings().lang === "zh-CN";
      const detail =
        reason === "read"
          ? zh
            ? "无法读取草稿，请重新打开对话后再试。"
            : "Could not load the draft. Reopen the conversation to try again."
          : zh
            ? "无法保存草稿，请在退出前复制内容。"
            : "Could not save the draft. Copy it before exiting.";
      showNotice("DSH", detail, "warning");
    },
  );
  const { draft, draftComments, draftImages, quotedText } = drafts;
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
  const sendMode = signal<Delivery>("steer");
  const sending = signal(false);
  const syncing = signal(false);
  const syncError = signal("");
  const inputHistory = signal<string[]>([]);
  const retries = new Map<string,{text:string;mode:Delivery;requestId:string;images:readonly DraftImage[]}>();
  const choices = new Map<string,Setup>();
  const draftSetup = signal<Setup>({});
  function chooseSetup(pick:Setup){
    const next={...choices.get(key()),...pick};
    if(next.model===undefined)delete next.model;
    choices.set(key(),next);
    draftSetup.set(next);
  }
  let destination:Destination = {};
  // A template gets its own draft so its initial text never replaces a workspace's unsent input.
  let template: {text:string; previous?:Destination} | undefined;
  let generation = 0;
  let pending:
    | {
        generation: number;
        text: string;
        field: string;
        comments: readonly DraftComment[];
        quote: string | null;
        mode: Delivery;
        images: readonly DraftImage[];
      }
    | undefined;
  let deadline = 0;
  let nextRead = 0;
  let lastTurnError: string | null | undefined;
  let owner = savedDrafts?.owner ?? "";
  function workspaceKey(target: Destination) {
    if (target.workspaceId) return ["id", target.workspaceId];
    const rows = workspaces();
    const cwd = target.cwd ?? rows[0]?.path;
    const matches = rows.filter((row) => row.path === cwd);
    return matches.length === 1 ? ["id", matches[0].id] : ["path", cwd ?? ""];
  }
  // Freeze the target when opening the composer. A later registry refresh
  // must not redirect edits to a different workspace.
  let workspace = workspaceKey(destination);
  const key = (id = activeSessionId()) =>
    JSON.stringify([owner, id, id ? null : template ? [...workspace, template.text] : workspace]);
  drafts.open(key());
  function switchOwner(next: string) {
    if (owner === next) return false;
    sentFiles.clear();
    previews.clear();
    if (!owner) {
      owner = next;
      drafts.open(key());
      return false;
    }
    sessions.set([]);
    inputHistory.set([]);
    switchTo(null, {}, false, next);
    return true;
  }
  const draftGeneration = () => generation;
  function attachImages(images: DraftImage[]) {
    if (!images.length || sending()) return;
    const next = [...draftImages(), ...images];
    validateAttachments(next);
    // Bound retained clipboard data even when moving between many chats.
    const bytes = next.reduce((sum, image) => sum + image.size, drafts.otherImageBytes());
    if (bytes > 32 * 1024 * 1024) throw new Error("image/memory");
    draftImages.set(next);
  }
  function removeImage(index: number) {
    const images = draftImages();
    if (!images[index]) return;
    uploads.forget(retries.get(key())?.images ?? [images[index]]);
    retries.delete(key());
    draftImages.set(images.filter((_, i) => i !== index));
    if (pending) { pending = undefined; sending.set(false); }
  }
  function resetSync() {
    generation++;
    lastTurnError=undefined;
    pending = undefined;
    sending.set(false);
    syncing.set(false);
    syncError.set("");
    deadline = 0;
  }
  function invalidate() {
    sentFiles.clear();
    previews.clear();
    previewState.set(null);
    hasTranscript.set(false);
    resetSync();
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
    template = initialText ? {
      text:initialText,
      previous:template ? template.previous : activeSessionId() ? undefined : destination,
    } : undefined;
    owner=nextOwner;
    activeSessionId.set(id);
    if(id && sessions().some(row=>row.id===id && row.unread)){
      sessions.update(rows=>rows.map(row=>row.id===id?{...row,unread:false}:row));
    }
    destination=target;
    if (!id) workspace = workspaceKey(target);
    draftSetup.set(choices.get(key()) ?? {});
    drafts.open(key(), carry, initialText);
    const empty = blank(
      settings(),
      target.cwd ?? (target.workspaceId ? undefined : workspaces()[0]?.path),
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
    if(id) refreshActiveTranscript();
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
    else newDraft(cwd ?? undefined, workspace && workspace.path === cwd ? id : undefined);
  }
  function bindDefaultWorkspace() {
    if (activeSessionId() || transcript().cwd || destination.workspaceId || !workspaces().length)
      return;
    if (
      draft() ||
      quotedText() ||
      draftComments().length ||
      draftImages().length ||
      choices.has(key())
    )
      return;
    newDraft();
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
  let nextBackgroundRead=0, readingBackground=false;
  async function refreshBackground(){
    if(readingBackground || Date.now()<nextBackgroundRead || !runtime().connected)return;
    nextBackgroundRead=Date.now()+1500;
    const running=sessions().filter(row=>inProgress(row.state) && row.id!==activeSessionId() && !row.archived);
    if(!running.length)return;
    readingBackground=true;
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
  function reloadSessions(){
    const rows=call<SessionSummary[]>("sessions/list");
    if(rows) replaceSessions(rows);
    return rows;
  }
  function branchSession(sessionId:string, seq?:number) {
    const zh=settings().lang==="zh-CN";
    if(seq!=null && (activeSessionId()!==sessionId || transcript().running || syncing() || sending())) {
      showNotice("DSH",zh?"请等当前轮次和同步结束再试。":"Wait for the turn and sync to finish.","warning");
      return null;
    }
    const branch=call<BranchOutcome>("sessions/fork",{sessionId,seq});
    if(!branch?.id) return null;
    const rows=reloadSessions();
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
  function createSession(opts:NewSession={},carry=false){
    if(!runtime().connected) return null;
    const fallback=defaultSetup?.();
    const picked=choices.get(key());
    // The summary's permission alone does not configure DSH. The host must
    // acknowledge the selected permission before the first prompt is delivered.
    const permission=opts.permission ?? picked?.permission ?? settings().defaultPermission;
    const setup={...fallback,...picked,permission};
    if(setup.model && modelAvailable && !modelAvailable(setup.model.provider)){
      showNotice("DSH",settings().lang==="zh-CN"?"所选模型不可用，请重新选择模型。":"Selected model unavailable. Choose another model.","warning");
      return null;
    }
    const s=call<SessionSummary>("sessions/create",{...destination,...opts,permission,setup});
    if(!s?.id) return null;
    if(setup.model)onModelCreated?.(s.id,setup.model);
    if(picked)choices.delete(key());
    sessions.update(rows=>[s,...rows.filter(row=>row.id!==s.id)]);
    switchTo(s.id,{cwd:s.cwd ?? undefined,workspaceId:s.workspaceId ?? undefined},carry);
    return s;
  }
  function deliver(text:string,mode:Delivery,quote:string|null) {
    const sessionId=activeSessionId();
    if(!sessionId) return null;
    const current=transcript();
    const question=current.questions.length===1?current.questions[0]:undefined;
    const images = draftImages();
    const comments = draftComments();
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
      const ok = call<{ ok: boolean; eventId: string }>("questions/respond", {
        sessionId,
        clientId: question.clientId,
        eventId: question.eventId,
        answers: [{ id: question.questions[0].id, selected: [], custom: text }],
      });
      if (!ok?.ok || ok.eventId !== question.eventId) return null;
      drafts.clear();
      refreshActiveTranscript();
      return ok;
    }
    if(current.questions.length && mode==="steer") {
      showNotice("DSH",settings().lang==="zh-CN"?"请在问卷中完成回答。":"Use the question form to respond.","warning");
      return null;
    }
    const prompt=quote ? `> ${quote.replace(/\n/g,"\n> ")}\n\n${text}` : text;
    const folders = images.flatMap(file => file.directory ? [pathToken(file.directory)] : []);
    const body = [...comments.map(formatComment), prompt, ...folders].filter(Boolean).join("\n\n");
    const draftKey=key(sessionId);
    const retry=retries.get(draftKey);
    const same = retry?.text===body && retry.mode===mode && (retry.images===images || !retry.images.length && !images.length);
    const requestId=same ? retry.requestId : call<string>("sessions/requestId");
    if(!requestId)return null;
    if(retry && !same) { uploads.forget(retry.images); retries.delete(draftKey); }
    let attachments: ImageReceipt[];
    try {
      attachments = uploads.stage(draftKey, images, image => request<ImageReceipt>(image.kind === "file" ? "sessions/uploadFile" : "sessions/uploadImage", {
        sessionId, name: image.name, mediaType: image.mediaType, data: image.data,
      }));
    } catch {
      showNotice("DSH",settings().lang==="zh-CN"?"附件上传失败，未发送。请检查格式、大小及连接后重试。":"Attachment upload failed. Nothing was sent. Check the format, size and connection before retrying.","error");
      return null;
    }
    retries.delete(draftKey);
    let value:TranscriptState;
    try {value=request<TranscriptState>("sessions/prompt",{sessionId,mode,text:body,requestId,...(attachments.length ? {attachments} : {})});}
    catch(e){
      const reason=e instanceof Error?e.message:String(e);
      if(reason.startsWith("session/outcome-unknown:"))retries.set(draftKey,{text:body,mode,requestId,images});
      else uploads.forget(images);
      showNotice("DSH",reason,"error");return null;
    }
    if(value){
      rememberFiles(sessionId, requestId, images.filter(file => !file.directory));
      uploads.forget(images);
      drafts.clear();
      transcript.set(value);
      if(text) inputHistory.update(list=>[text,...list.filter(v=>v!==text)].slice(0,200));
      sessions.update(rows=>rows.map(s=>s.id===sessionId?{...s,preview:text || comments[0]?.comment || "",state:transcriptStatus(value),updatedAt:Date.now()}:s));
      nextRead=0;
    }
    return value;
  }
  function refreshActiveTranscript(): TranscriptState|null {
    const sessionId=activeSessionId();
    if(!sessionId) return null;
    const now=Date.now();
    try {
      const value=request<TranscriptState>("sessions/get",{sessionId});
      if(value.sessionId!==sessionId) throw new Error("session/snapshot-mismatch");
      const state = transcriptStatus(value);
      const current = sessions().find(row => row.id === sessionId);
      const ended = !inProgress(state) && (transcript().running || (current && inProgress(current.state)));
      transcript.set(value);
      previewState.set(null);
      hasTranscript.set(true);
      const expired=deadline!==0 && Date.now()>=deadline;
      syncing.set(false); deadline=0; syncError.set("");
      // Follow text at the runtime tick rate; keep slower polling for tool-only work.
      nextRead=now+(value.running ? (value.items.at(-1)?.streaming ? 100 : 200) : 2000);
      if (current && (ended || current.state !== state)) {
        sessions.update(rows=>rows.map(row=>row.id===sessionId ? mergeUnread({
          ...row,title:value.title || row.title,state,
        },row) : row));
      }
      if (ended) reloadSessions();
      if(value.turnError && lastTurnError!==value.turnError) reportSessionError?.(value.title,value.turnError);
      lastTurnError=value.turnError;
      const wait=pending;
      if(wait){
        pending=undefined;
        if(!expired && wait.generation===generation && runtime().connected && wait.field===draft() && wait.quote===quotedText() && wait.images===draftImages() && wait.comments===draftComments()) deliver(wait.text,wait.mode,wait.quote);
        if(expired)showNotice("DSH",settings().lang==="zh-CN"?"同步超时，请重新发送":"Sync timed out. Send again.","warning");
        sending.set(false);
      }
      return value;
    } catch(error){
      let reason=error instanceof Error ? error.message : String(error);
      if(reason.includes("session/snapshot-pending")){
        if(!deadline) deadline=now+10000;
        if(now<deadline){syncing.set(true); nextRead=now+100; return null;}
        reason=settings().lang==="zh-CN"?"对话同步超时":"Conversation sync timed out";
      }
      const repeat=syncError()===reason;
      resetSync();
      syncError.set(reason);
      nextRead = Date.now() + 2000;
      if(!repeat)reportSessionError?.("DSH",reason);
      return null;
    }
  }
  function tick(){
    void refreshBackground();
    if(!activeSessionId()) return;
    if(pending && (pending.field!==draft() || pending.quote!==quotedText() || pending.images!==draftImages() || pending.comments!==draftComments())) {pending=undefined; sending.set(false);}
    if(Date.now()>=nextRead && (syncing() || transcript().running || runtime().connected)) refreshActiveTranscript();
  }
  function canResumeQueue() {
    const chat = transcript();
    return (
      chat.sessionId === activeSessionId() &&
      chat.backend === "dsh" &&
      !chat.running &&
      runtime().connected &&
      !sending() &&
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
    if (call("sessions/updateQueue", { sessionId, op: "resume" })) refreshActiveTranscript();
  }
  function submit(text:string,mode:Delivery=sendMode(),includeImages=false) {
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
    if(!activeSessionId() || transcript().backend!=="dsh"){
      const created=createSession({title:text.slice(0,42) || comments[0]?.comment.slice(0,42) || images[0]?.name?.slice(0,42) || (settings().lang==="zh-CN"?"图片":"Image")},true);
      if(!created || syncError()) return null;
      if(syncing()) {
        if(mode==="interrupt") return null;
        pending={generation,text,field:draft(),quote:quotedText(),mode,images,comments};
        sending.set(true);
        return created;
      }
    }
    sending.set(true);
    try {return deliver(text,mode,quotedText());} finally {sending.set(false);}
  }
  return {
    hasTranscript,
    canResumeQueue,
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
    syncing,
    syncError,
    inputHistory,
    draftComments,
    addDraftComment,
    removeDraftComment,
    draftImages,
    attachImages,
    removeImage,
    draftGeneration,
    recentFiles,
    focusRequest,
    selectSession,
    newDraft,
    newDraftHere,
    startTemplate,
    bindDefaultWorkspace,
    runDraftCommand: drafts.command,
    createSession,
    branchSession,
    chooseSetup,
    draftSetup,
    refreshActiveTranscript,
    reloadSessions,
    submit,
    invalidate,
    tick,
  };
}
