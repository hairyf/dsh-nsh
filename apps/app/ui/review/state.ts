import { cleanup, computed, signal } from "nsh";
import type { DshStore } from "../../../../shared/app-store";
import type { DiffFileView } from "../../../../shared/domain-types";
import type { ReviewComment, ReviewFile, ReviewSnapshot, Scope, Translate } from "./types";

function fromTranscript(file: DiffFileView): ReviewFile {
  const patch: string[] = [];
  for (const line of file.lines) {
    if (line.kind === "hunk") {
      patch.push(/^@@ -\d+/.test(line.text) ? line.text : "@@ -1 +1 @@");
    } else {
      if (!patch.length) patch.push(`@@ -${line.oldLine ?? 1} +${line.newLine ?? 1} @@`);
      patch.push((line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ") + line.text);
    }
  }
  return {path:file.path, status:file.status, added:file.additions, removed:file.deletions,
    staged:false, unstaged:false, binary:false, truncated:false, patch:patch.join("\n")};
}

export function totals(files: ReviewFile[]) {
  return files.reduce((sum,f) => ({added:sum.added+f.added,removed:sum.removed+f.removed}),{added:0,removed:0});
}

const noteCache = new WeakMap<DshStore, Map<string,Map<string,ReviewComment[]>>>();

export function createReview(store: DshStore, t: Translate) {
  const cwd = store.transcript().cwd;
  const sessionId = store.activeSessionId();
  const target = {cwd,sessionId};
  const scope = signal<Scope>(cwd ? "all" : "session");
  const split = signal(false), ignore = signal(false);
  const snapshot = signal<ReviewSnapshot|null>(null);
  const busy = signal(false), error = signal(""), notice = signal("");
  const expanded = signal(new Set<string>());
  const owner = JSON.stringify([sessionId,cwd]);
  const cache = noteCache.get(store) ?? new Map<string,Map<string,ReviewComment[]>>();
  noteCache.set(store,cache);
  const comments = signal(cache.get(owner) ?? new Map<string,ReviewComment[]>());
  const commentKey = (path:string) => `${scope()}:${path}`;
  const notes = (path:string) => comments().get(commentKey(path)) ?? [];
  const annotate = (path:string, items:ReviewComment[]) => {
    const next = new Map(comments());
    if (items.length) next.set(commentKey(path),items);
    else next.delete(commentKey(path));
    cache.delete(owner);
    if(next.size)cache.set(owner,next);
    if(cache.size>30)cache.delete(cache.keys().next().value!);
    comments.set(next);
  };
  const files = computed(() => snapshot()?.files ?? []);
  const counts = computed(() => totals(files()));
  const isSession = () => scope() === "session";
  const title = (s: Scope) => ({all:t("未提交","Uncommitted"),staged:t("已暂存","Staged"),unstaged:t("未暂存","Unstaged"),session:t("本次会话","This session")})[s];
  const toggle = (path:string, open = !expanded().has(path)) => {
    const next = new Set(expanded());
    if (open) next.add(path); else next.delete(path);
    expanded.set(next);
  };
  const expandAll = (open:boolean) => expanded.set(new Set(open ? files().map(f=>f.path) : []));
  let disposed = false, serial = 0;
  cleanup(()=>{ disposed = true; serial++; });
  const read = (which:Scope, ignoreWhitespace:boolean) => store.requestAsync<ReviewSnapshot>("git/review",{...target,scope:which,ignoreWhitespace});
  const history = (): ReviewSnapshot => ({root:cwd ?? "",branch:"",fingerprint:"",files:store.transcript().changes.map(fromTranscript)});
  async function load(which = scope(), whitespace = ignore(), reset = false) {
    const token = ++serial;
    busy.set(true); error.set("");
    if (which !== scope() || reset) { snapshot.set(null); expanded.set(new Set()); }
    scope.set(which); ignore.set(which !== "session" && whitespace);
    try {
      const result = which === "session" ? history() : await read(which,whitespace);
      if (disposed || token !== serial) return;
      const fresh = !snapshot();
      snapshot.set(result);
      const first = result.files.find(f=>!f.binary && f.patch && !f.truncated && !/lock$/.test(f.path)) ?? result.files[0];
      if (fresh) expanded.set(new Set(first ? [first.path] : []));
      else expanded.set(new Set(result.files.filter(f=>expanded().has(f.path)).map(f=>f.path)));
    } catch (e) {
      if (disposed || token !== serial) return;
      error.set(String(e));
      snapshot.set(null);
      if (which === "all" && store.transcript().changes.length) {
        scope.set("session"); ignore.set(false); snapshot.set(history());
        if (files().length) toggle(files()[0].path,true);
      }
    } finally { if (!disposed && token === serial) busy.set(false); }
  }
  const context = async (path:string,start:number,end:number) => {
    if (isSession()) throw new Error(t("会话快照不含完整上下文，请切换到未提交改动。","Switch to Uncommitted for complete context."));
    return (await store.requestAsync<{lines:string[]}>("git/reviewContext",{...target,scope:scope(),path,start,end})).lines;
  };
  async function stage(path:string, stage:boolean) {
    if (busy() || isSession()) return;
    busy.set(true); error.set(""); notice.set("");
    try {
      await store.requestAsync("git/reviewStage",{...target,path,stage});
      if (!disposed) await load();
    } catch (e) { if (!disposed) error.set(String(e)); }
    finally { if (!disposed) busy.set(false); }
  }
  const preparation = signal<{all:ReviewSnapshot; staged:ReviewSnapshot; include:boolean}|null>(null);
  async function prepare(include?:boolean) {
    if (busy() || isSession()) return;
    busy.set(true); error.set(""); notice.set("");
    try {
      const all = await read("all",false);
      const staged = await read("staged",false);
      if (disposed) return;
      if (all.fingerprint!==staged.fingerprint || all.fingerprint!==snapshot()?.fingerprint) {
        throw new Error(t("改动已更新，请刷新并重新审查。","Changes have updated. Refresh and review again."));
      }
      if (!all.files.length && !staged.files.length) throw new Error(t("没有可以提交的改动。","Nothing to commit."));
      preparation.set({all,staged,include:include ?? !staged.files.length});
    } catch(e) { if (!disposed) error.set(String(e)); }
    finally { if (!disposed) busy.set(false); }
  }
  async function commit(message:string, includeUnstaged:boolean) {
    const ready = preparation();
    if (!ready || busy()) return;
    busy.set(true);
    try {
      const result = await store.requestAsync<{hash:string}>("git/reviewCommit",{...target,message,includeUnstaged,expected:ready.all.fingerprint});
      if (disposed) return;
      preparation.set(null);
      notice.set(t("已提交 ","Committed ")+result.hash.slice(0,10));
      await load();
    } finally { if (!disposed) busy.set(false); }
  }
  const timer = setTimeout(()=>void load(),0);
  cleanup(()=>clearTimeout(timer));
  return {t,cwd,scope,title,split,ignore,files,counts,snapshot,isSession,busy,error,notice,expanded,toggle,expandAll,
    load,stage,context,prepare,preparation,commit,comments,notes,annotate};
}
export type ReviewState = ReturnType<typeof createReview>;
