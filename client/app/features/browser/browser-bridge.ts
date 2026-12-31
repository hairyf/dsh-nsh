import { computed, effect, signal, untracked, Storage, WebView, type WebViewRef } from 'nsh';
import type { DshStore } from '../../../shared/app-store';
import { drive, webUrl, type BrowserTask } from './browser-driver';

// Only the visible pane may claim a DSH child command. Page messages never enter this path.
export function browserBridge(
  store: DshStore,
  view: {
    stopSession?: () => Promise<void>;
    progress: () => { childId: string; text: string; thinking: boolean; pending: string } | null;
    onLuminance: (grid: unknown) => void;
    active: () => boolean;
    page: () => WebViewRef | undefined;
    busy: () => boolean;
    url: () => string;
    title: () => string;
    navigate: (url: string) => void;
  },
) {
  const question = signal("");
  const status = signal("");
  let thinking = false,
    wake: (() => void) | undefined;
  const redraw = () =>
    view
      .page()
      ?.injectJavaScript(
        `window.__dshPage?.('activity',${JSON.stringify({ intention: status(), thinking })})`,
      );
  const show = (text: string, waiting = false) => {
    if (status() === text && thinking === waiting) return;
    thinking = waiting;
    status.set(text);
    redraw();
  };
  const trusted = new Set<string>();
  const storageKey = 'browser.agent.trusted-origins';
  void Storage.getItem(storageKey).then(data => {
    const items = JSON.parse(data || '[]');
    if (Array.isArray(items)) for (const item of items) if (typeof item === 'string') trusted.add(item);
  }).catch(() => {});
  let answer: ((choice: 'once' | 'always' | 'cancel') => void) | undefined;
  const once = new Set<string>();
  const native = WebView.inputAvailable().catch(() => false);
  const post = <T>(op: string, body: Record<string, unknown>) => store.requestAsync<T>('dsh/http', {
    method: 'POST', path: '/api/browser-agent/' + op, body,
  });
  const stopping = signal('');
  let epoch=0;
  async function stop() {
    const sessionId=store.activeSessionId(), childId=view.progress()?.childId;
    if (!sessionId || !childId || !view.active() || stopping()) return;
    ++epoch;
    stopping.set(childId);
    answer?.('cancel');
    show('');
    // Start both requests before either can settle and retire the child progress.
    const [child,root]=await Promise.allSettled([
      post<{accepted:boolean}>('stop',{sessionId,childId}),
      view.stopSession
        ? view.stopSession().then(() => ({ ok: true }))
        : store.requestAsync<{ ok: boolean }>("sessions/cancel", { sessionId }),
    ]);
    if (store.activeSessionId() !== sessionId) return;
    const zh = store.settings().lang === "zh-CN";
    const failures: string[] = [];
    if (root.status !== "fulfilled" || !root.value?.ok)
      failures.push(zh ? "主会话" : "Main conversation");
    else if (!view.stopSession) store.refreshActiveTranscript();
    if(view.progress()?.childId===childId && (child.status==='rejected'||!child.value?.accepted)){
      stopping.set('');
      failures.push(zh?'浏览器子代理':'Browser agent');
    }
    if(failures.length)store.showNotice(zh?'未能确认停止':'Stop not confirmed',failures.join(' · '),'error');
  }
  const connectedSession = computed(() => view.active() && store.runtime().connected ? store.activeSessionId() : null);
  effect(()=>{
    const progress=connectedSession() ? view.progress() : null;
    untracked(()=>{
      if(stopping() && progress?.childId===stopping())return;
      if(stopping())stopping.set('');
      show(progress?.text ?? '',progress?.thinking);
      if(progress?.pending)wake?.();
    });
  });
  effect(() => {
    const sessionId = connectedSession();
    if (!sessionId) return;
    let ended = false, timer: ReturnType<typeof setTimeout> | undefined;
    const current = () => !ended && view.active() && store.activeSessionId() === sessionId;
    const tick = async () => {
      if (!current()) return;
      timer=undefined;
      let delay = 450;
      try {
        const version=epoch;
        if (stopping() || view.busy() || store.overlay()) { delay=100; return; }
        const { task } = await post<{task: BrowserTask | null}>('next', { sessionId });
        if (!task || task.sessionId !== sessionId) return;
        const id = task.id;
        const url = view.url();
        const valid = () => version===epoch && !stopping() && current() && !view.busy() && !store.overlay() && view.url() === url && task.expiresAt > Date.now();
        let reply: Record<string, unknown>;
        try {
          if (!valid()) throw Error('Inactive browser');
          const origin = webUrl(task.action === 'navigate' ? String(task.args.url) : url)?.origin;
          if (!origin && task.action==='snapshot' && !url) {
            show(task.intention || '');
            await post('complete',{sessionId,id,ok:true,result:{url:'about:blank',title:'Preview',snapshot:{elements:[],text:''}}});
            delay = 0;
            return;
          }
          if (!origin) throw Error('No HTTP(S) page');
          if (!trusted.has(origin) && !once.has(origin)) {
            const choice = await new Promise<string>(resolve => {
              const expiry = setTimeout(() => answer?.('cancel'), Math.max(0,task.expiresAt-Date.now()));
              answer = decision => { clearTimeout(expiry); answer = undefined; question.set(''); resolve(decision); };
              question.set(origin);
            });
            if (choice === 'cancel' || !valid()) throw Error('Browser access declined or expired');
            if (choice === 'always') {
              trusted.add(origin);
              void Storage.setItem(storageKey, JSON.stringify([...trusted])).catch(() => {});
            } else once.add(origin);
          }
          // Keep the same HUD alive through automatic observations, including captures.
          show(task.intention || '');
          const result = await drive(task,{ store, onLuminance:view.onLuminance, page:view.page(), current:valid, native:await native, url, title:view.title(), navigate:view.navigate });
          // A native key is queued, not delivered synchronously. Give navigation
          // a chance to start before the next snapshot can see the old document.
          const enter = task.args.method==='press' && Array.isArray(task.args.args) && task.args.args[0]==='Enter';
          if (enter || task.args.method==='click' || task.action==='navigate') {
            await new Promise(resolve=>setTimeout(resolve,100));
            if (!current() || version!==epoch) throw Error('Browser operation interrupted');
          }
          reply = {ok:true,result};
        } catch (e) { reply = {ok:false,error:String(e).slice(0,300)}; }
        await post('complete',{ sessionId,id,...reply });
        delay = 0;
      } catch { delay = 5000; }
      finally {
        if (!ended) timer = setTimeout(tick,delay);
      }
    };
    wake=()=>{ if(timer!==undefined){clearTimeout(timer);timer=setTimeout(tick,0);} };
    timer = setTimeout(tick,0);
    return () => { ended=true; wake=undefined; clearTimeout(timer); answer?.('cancel'); once.clear(); };
  });
  return { stop, stopping, question, status, redraw, decide:(choice:'once'|'always'|'cancel') => answer?.(choice) };
}
