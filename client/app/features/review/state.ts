import { cleanup, computed, signal } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import type { DiffFileView } from "../../../shared/domain-types";
import { activeRemote, isSshPath, workspacePath } from "../ssh-workspace/active";
import { remoteDiff, remoteStatus } from "./remote";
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

export function createReview(store: DshStore, t: Translate) {
  const cwd = workspacePath(store);
  const ssh = isSshPath(cwd);
  const remote = ssh ? activeRemote(cwd) : undefined;
  const sessionId = store.activeSessionId();
  const target = {cwd,sessionId};
  const scoped = signal(!ssh);
  const scopes = computed<Scope[]>(() =>
    scoped() ? ["all", "staged", "unstaged", "session"] : ["all", "session"],
  );
  const scope = signal<Scope>(cwd ? "all" : "session");
  const split = signal(false), ignore = signal(false);
  const snapshot = signal<ReviewSnapshot|null>(null);
  const busy = signal(false), error = signal(""), notice = signal("");
  const expanded = signal(new Set<string>());
  const notes = (path: string, part = scope()) =>
    store
      .draftComments()
      .filter(
        (item): item is ReviewComment =>
          item.kind === "code" && !!item.side && item.path === path && item.scope === part,
      );
  const files = computed(() => snapshot()?.files ?? []);
  const counts = computed(() => totals(files()));
  const isSession = () => scope() === "session";
  const localGit = () => !ssh && !isSession();
  const showStats = (file: ReviewFile) =>
    !file.pending && !file.problem && !(ssh && file.truncated);
  const pending = computed(() => files().some((f) => f.pending));
  const showTotals = computed(() => {
    const result = snapshot();
    return (
      !ssh ||
      (!!result && result.isRepo !== false && !result.truncated && result.files.every(showStats))
    );
  });
  const title = (s: Scope) => ({all:t("未提交","Uncommitted"),staged:t("已暂存","Staged"),unstaged:t("未暂存","Unstaged"),session:t("本次会话","This session")})[s];
  const toggle = (path:string, open = !expanded().has(path)) => {
    const next = new Set(expanded());
    if (open) next.add(path); else next.delete(path);
    expanded.set(next);
  };
  const expandAll = (open:boolean) => expanded.set(new Set(open ? files().map(f=>f.path) : []));
  let disposed = false, serial = 0;
  cleanup(()=>{ disposed = true; serial++; });
  const canModify = () => !disposed && !busy() && localGit();
  const read = (which: Scope, ignoreWhitespace: boolean) => {
    if (!ssh)
      return store.requestAsync<ReviewSnapshot>("git/review", {
        ...target,
        scope: which,
        ignoreWhitespace,
      });
    if (!remote || activeRemote(cwd) !== remote)
      throw new Error(
        t("请重新连接工作区后再查看改动。", "Reconnect to the workspace to review changes."),
      );
    return remoteStatus(remote, which);
  };
  const history = (): ReviewSnapshot => ({root:cwd ?? "",branch:"",fingerprint:"",files:store.transcript().changes.map(fromTranscript)});
  async function load(which = scope(), whitespace = ignore(), reset = false) {
    if (disposed || !scopes().includes(which)) return;
    const token = ++serial;
    busy.set(true); error.set("");
    if (which !== scope() || reset) { snapshot.set(null); expanded.set(new Set()); }
    scope.set(which);
    ignore.set(localGit() && whitespace);
    try {
      const result = which === "session" ? history() : await read(which,whitespace);
      if (disposed || token !== serial) return;
      const fresh = !snapshot();
      if (ssh && which !== "session") scoped.set(!!result.scoped);
      snapshot.set(result);
      if (ssh)
        notice.set(
          result.truncated
            ? t("改动较多，仅显示部分文件。", "Only some of the changed files are shown.")
            : "",
        );
      const first =
        result.files.find(
          (f) => !f.binary && (f.patch || f.pending) && !f.truncated && !f.path.endsWith("lock"),
        ) ?? result.files[0];
      if (fresh) expanded.set(new Set(first ? [first.path] : []));
      else expanded.set(new Set(result.files.filter(f=>expanded().has(f.path)).map(f=>f.path)));
    } catch (e) {
      if (disposed || token !== serial) return;
      error.set(
        !ssh
          ? String(e)
          : !remote && e instanceof Error
            ? e.message
            : t(
                "无法读取 Git 改动，请检查工作区连接后重试。",
                "Could not load Git changes. Check the workspace connection and retry.",
              ),
      );
      snapshot.set(null);
      if (!ssh && which === "all" && store.transcript().changes.length) {
        scope.set("session"); ignore.set(false); snapshot.set(history());
        if (files().length) toggle(files()[0].path,true);
      }
    } finally { if (!disposed && token === serial) busy.set(false); }
  }
  // Load one patch at a time over the shared SSH channel, prioritizing
  // expanded files. A search also needs the contents of collapsed files.
  let reading = -1;
  function loadDiffs(searching: boolean) {
    if (!remote || disposed || busy() || isSession()) return;
    const list = files(),
      open = expanded();
    const file =
      list.find((f) => f.pending && open.has(f.path)) ?? (searching && list.find((f) => f.pending));
    if (!file || serial === reading || activeRemote(cwd) !== remote) return;
    const token = (reading = serial);
    void remoteDiff(remote, file, t).then((result) => {
      if (disposed || token !== serial || activeRemote(cwd) !== remote) return;
      reading = -1;
      snapshot.update(
        (current) =>
          current && { ...current, files: current.files.map((f) => (f === file ? result : f)) },
      );
    });
  }
  const context = async (path:string,start:number,end:number) => {
    if (isSession()) throw new Error(t("会话快照不含完整上下文，请切换到未提交改动。","Switch to Uncommitted for complete context."));
    if (disposed || ssh)
      throw new Error(t("无法展开这段代码的上下文。", "No additional context is available."));
    return (await store.requestAsync<{lines:string[]}>("git/reviewContext",{...target,scope:scope(),path,start,end})).lines;
  };
  async function stage(path:string, stage:boolean) {
    if (!canModify()) return;
    busy.set(true); error.set(""); notice.set("");
    try {
      await store.requestAsync("git/reviewStage",{...target,path,stage});
      if (!disposed) await load();
    } catch (e) { if (!disposed) error.set(String(e)); }
    finally { if (!disposed) busy.set(false); }
  }
  const preparation = signal<{all:ReviewSnapshot; staged:ReviewSnapshot; include:boolean}|null>(null);
  async function prepare(include?:boolean) {
    if (!canModify()) return;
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
    if (!ready || !canModify()) return;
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
  return {
    t,
    cwd,
    scope,
    scopes,
    title,
    split,
    ignore,
    files,
    counts,
    snapshot,
    isSession,
    busy,
    error,
    notice,
    expanded,
    toggle,
    expandAll,
    ssh,
    localGit,
    loadDiffs,
    pending,
    showStats,
    showTotals,
    load,
    stage,
    context,
    prepare,
    preparation,
    commit,
    notes,
  };
}
export type ReviewState = ReturnType<typeof createReview>;
