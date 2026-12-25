import { signal } from "nsh";
import type { AppSettings, BranchOutcome, SessionSummary, TranscriptState, RuntimeStatus } from "./domain-types";
import type { connectBridge } from "./bridge";
import { imageUploads, validateAttachments, type DraftImage, type ImageReceipt } from "./prompt-images.ts";

export type Delivery = "steer" | "queue" | "interrupt";
type Destination = {cwd?: string; workspaceId?: string};
type Setup = {preset?:string; permission?:string; model?:{provider:string;model:string;reasoningEffort?:string}};
type NewSession = Destination & {title?:string; model?:string; preset?:string; permission?:string; backend?:"shell"|"dsh"};

// A draft is not a local session. No id, counters or estimated usage until the host replies.
function blank(settings: AppSettings, cwd?: string): TranscriptState {
  return {
    sessionId: "", title: "", backend:"dsh", cwd: cwd ?? null,
    permission:settings.defaultPermission, preset:settings.defaultPreset, model:settings.defaultModel,
    effort:settings.defaultEffort, planMode:false, running:false, workingActivity:"", cursor:0,
    items:[], turns:[], queue:[], questions:[], approvals:[], changes:[], artifacts:[], jobs:[], subagents:[],
    todos:[], btwThreads:[], team:{enabled:false,tasks:[],members:[],messages:[]},
    trajectory:{steps:[],hotspots:[]}, goal:{id:null,revision:null,active:false,paused:false,objective:"",phase:"",updatedAt:0},
    timeline:{activePlanId:null, planTitle:"", paused:false,progressPercent:0,tasks:[],reports:[]},
    context:{systemTokens:0, promptTokens:0, assistantTokens:0,thinkingTokens:0,toolTokens:0,totalTokens:0,maxTokens:0,percent:0},
    metrics:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheHitRate:0,requestCacheHitRate:0,tpsCurrent:0,tpsAvg:0,tpsP95:0,tpsSamples:[],costUsd:null,costCny:null,subagentCostUsd:null,subagentCostCny:null,turnCount:0},
  };
}

export function createSessions(bridge: ReturnType<typeof connectBridge>, settings:()=>AppSettings, runtime:()=>RuntimeStatus) {
  const {call,request,showNotice,snapshot} = bridge;
  const sessions = signal(snapshot.sessions);
  const activeSessionId = signal<string|null>(null);
  const transcript = signal(blank(settings(), snapshot.workspaces[0]?.path));
  const draft = signal("");
  const draftImages = signal<readonly DraftImage[]>([]);
  const uploads = imageUploads();
  const quotedText = signal<string|null>(null);
  const sendMode = signal<Delivery>("steer");
  const sending = signal(false);
  const syncing = signal(false);
  const syncError = signal("");
  const inputHistory = signal<string[]>([]);
  const drafts = new Map<string,{text:string;quote:string|null;images?:readonly DraftImage[]}>();
  const retries = new Map<string,{text:string;mode:Delivery;requestId:string;images:readonly DraftImage[]}>();
  const choices = new Map<string,Setup>();
  const draftSetup = signal<Setup>({});
  function chooseSetup(pick:Setup){
    const next={...choices.get(key()),...pick};
    choices.set(key(),next);
    draftSetup.set(next);
  }
  let destination:Destination = {};
  let generation = 0;
  let pending: {generation:number; text:string; field:string; quote:string|null; mode:Delivery; images:readonly DraftImage[]} | undefined;
  let deadline = 0;
  let nextRead = 0;
  let lastTurnError: string | null | undefined;
  const key = () => activeSessionId() ?? `draft:${destination.workspaceId ?? destination.cwd ?? ""}`;
  const draftGeneration = () => generation;
  function attachImages(images: DraftImage[]) {
    if (!images.length || sending()) return;
    const next = [...draftImages(), ...images];
    validateAttachments(next);
    // Bound retained clipboard data even when moving between many chats.
    let bytes = next.reduce((sum, image) => sum + image.size, 0);
    for (const saved of drafts.values()) for (const image of saved.images ?? []) bytes += image.size;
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
  function invalidate() {
    generation++;
    lastTurnError=undefined;
    pending = undefined;
    sending.set(false);
    syncing.set(false);
    syncError.set("");
    deadline = 0;
  }
  function switchTo(id:string|null, target:Destination, carry=false) {
    invalidate();
    if (!carry) drafts.set(key(), {text:draft(),quote:quotedText(),images:draftImages()});
    else drafts.delete(key());
    activeSessionId.set(id);
    destination=target;
    draftSetup.set(choices.get(key()) ?? {});
    if (!carry) {
      const saved=drafts.get(key());
      drafts.delete(key());
      draftImages.set(saved?.images ?? []);
      draft.set(saved?.text ?? "");
      quotedText.set(saved?.quote ?? null);
    }
    const empty=blank(settings(),target.cwd);
    const item=sessions().find(s=>s.id===id);
    transcript.set(item ? {...empty,sessionId:item.id,title:item.title,backend:item.backend,model:item.model ?? empty.model,permission:item.permission,preset:item.preset} : empty);
    if(id) refreshActiveTranscript();
  }
  function newDraft(cwd?:string,workspaceId?:string){ switchTo(null,{cwd,workspaceId}); }
  function selectSession(id:string){
    if(!id) return;
    const s=sessions().find(s=>s.id===id);
    switchTo(id,{cwd:s?.cwd ?? undefined,workspaceId:s?.workspaceId ?? undefined});
  }
  function reloadSessions(){
    const rows=call<SessionSummary[]>("sessions/list");
    if(rows) sessions.set(rows);
    return rows;
  }
  function branchSession(sessionId:string, seq?:number, rewind:boolean | "turn"=false) {
    const zh=settings().lang==="zh-CN";
    if(seq!=null && (activeSessionId()!==sessionId || transcript().running || syncing() || sending())) {
      showNotice("DSH",zh?"请等当前轮次和同步结束再试。":"Wait for the turn and sync to finish.","warning");
      return null;
    }
    const branch=call<BranchOutcome>(rewind?"sessions/rewind":"sessions/fork",{sessionId,seq,scope:rewind==="turn"?"turn":undefined});
    if(!branch?.id) return null;
    if(rewind && branch.restoredPrompt!=null) drafts.set(branch.id,{text:branch.restoredPrompt,quote:null});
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
    const backend=opts.backend ?? "dsh";
    if(backend==="dsh" && !runtime().connected) return null;
    const setup=backend==="dsh" ? choices.get(key()) : undefined;
    const s=call<SessionSummary>("sessions/create",{...destination,...opts,backend,setup});
    if(!s?.id) return null;
    if(setup)choices.delete(key());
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
    if(!images.length && !quote && mode==="steer" && !current.approvals.length && question?.questions.length===1 &&
        !question.questions[0].hideCustomInput && !question.questions[0].secret && !question.intent && !question.questions[0].intent){
      const ok=call<{ok:boolean;eventId:string}>("questions/respond",{sessionId,clientId:question.clientId,eventId:question.eventId,
        answers:[{id:question.questions[0].id,selected:[],custom:text}]});
      if(!ok?.ok || ok.eventId!==question.eventId)return null;
      draft.set("");drafts.delete(key());refreshActiveTranscript();return ok;
    }
    if(current.questions.length && mode==="steer") {
      showNotice("DSH",settings().lang==="zh-CN"?"请在问卷中完成回答。":"Use the question form to respond.","warning");
      return null;
    }
    const body=quote ? `> ${quote.replace(/\n/g,"\n> ")}\n\n${text}` : text;
    const retry=retries.get(sessionId);
    const same = retry?.text===body && retry.mode===mode && (retry.images===images || !retry.images.length && !images.length);
    const requestId=same ? retry.requestId : call<string>("sessions/requestId");
    if(!requestId)return null;
    if(retry && !same) { uploads.forget(retry.images); retries.delete(sessionId); }
    let attachments: ImageReceipt[];
    try {
      attachments = uploads.stage(sessionId, images, image => request<ImageReceipt>(image.kind === "file" ? "sessions/uploadFile" : "sessions/uploadImage", {
        sessionId, name: image.name, mediaType: image.mediaType, data: image.data,
      }));
    } catch {
      showNotice("DSH",settings().lang==="zh-CN"?"附件上传失败，未发送。请检查格式、大小及连接后重试。":"Attachment upload failed. Nothing was sent. Check the format, size and connection before retrying.","error");
      return null;
    }
    retries.delete(sessionId);
    let value:TranscriptState;
    try {value=request<TranscriptState>("sessions/prompt",{sessionId,mode,text:body,requestId,...(attachments.length ? {attachments} : {})});}
    catch(e){
      const reason=e instanceof Error?e.message:String(e);
      if(reason.startsWith("session/outcome-unknown:"))retries.set(sessionId,{text:body,mode,requestId,images});
      else uploads.forget(images);
      showNotice("DSH",reason,"error");return null;
    }
    if(value){
      uploads.forget(images);
      if(images.length) draftImages.set([]);
      draft.set(""); quotedText.set(null); drafts.delete(key());
      transcript.set(value);
      if(text) inputHistory.update(list=>[text,...list.filter(v=>v!==text)].slice(0,200));
      sessions.update(rows=>rows.map(s=>s.id===sessionId?{...s,preview:text,state:value.running?"running":"idle",updatedAt:Date.now()}:s));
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
      const ended=transcript().running && !value.running;
      transcript.set(value);
      const expired=deadline!==0 && Date.now()>=deadline;
      syncing.set(false); deadline=0; syncError.set("");
      nextRead=now+(value.running?200:2000);
      if(ended) reloadSessions();
      if(value.turnError && lastTurnError!==value.turnError) showNotice(value.title,value.turnError,"error");
      lastTurnError=value.turnError;
      const wait=pending;
      if(wait){
        pending=undefined;
        if(!expired && wait.generation===generation && runtime().connected && wait.field===draft() && wait.quote===quotedText() && wait.images===draftImages()) deliver(wait.text,wait.mode,wait.quote);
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
      invalidate(); syncError.set(reason); nextRead=Date.now()+2000;
      if(!repeat)showNotice("DSH",reason,"error");
      return null;
    }
  }
  function tick(){
    if(!activeSessionId()) return;
    if(pending && (pending.field!==draft() || pending.quote!==quotedText() || pending.images!==draftImages())) {pending=undefined; sending.set(false);}
    if(Date.now()>=nextRead && (syncing() || transcript().running || runtime().connected)) refreshActiveTranscript();
  }
  function submit(text:string,mode:Delivery=sendMode(),includeImages=false) {
    const images = draftImages();
    if(sending() || (!text && !images.length) || syncing() || syncError()) return null;
    // A tool action or a slash-command route can submit its own text. Only
    // the visible composer's Send operation may include the clipboard draft.
    if(images.length && (!includeImages || /^[!/]/.test(text.trimStart()))) {
      showNotice("DSH", settings().lang==="zh-CN"?"运行命令前请先移除附件。":"Remove attachments before running a command.","warning");
      return null;
    }
    const backend=!quotedText() && text.startsWith("!")?"shell":"dsh";
    if(backend==="dsh"&&!runtime().connected) return null;
    if(!activeSessionId() || transcript().backend!==backend){
      const created=createSession({backend,title:text.slice(0,42) || images[0]?.name?.slice(0,42) || (settings().lang==="zh-CN"?"图片":"Image")},true);
      if(!created || syncError()) return null;
      if(syncing()) {
        if(mode==="interrupt") return null;
        pending={generation,text,field:draft(),quote:quotedText(),mode,images};
        sending.set(true);
        return created;
      }
    }
    sending.set(true);
    try {return deliver(text,mode,quotedText());} finally {sending.set(false);}
  }
  return {sessions,activeSessionId,transcript,draft,quotedText,sendMode,sending,syncing,syncError,inputHistory,
    draftImages,attachImages,removeImage,draftGeneration,
    selectSession,newDraft,createSession,branchSession,chooseSetup,draftSetup,refreshActiveTranscript,reloadSessions,submit,invalidate,tick};
}
