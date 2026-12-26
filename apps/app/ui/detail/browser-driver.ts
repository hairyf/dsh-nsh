import type { WebViewRef } from "nsh";
import type { DshStore } from "../../../../shared/app-store";
import { addBrowserComment } from "../chat/draft-comments";

export type BrowserTask = { intention?: string; id: string; sessionId: string; action: string; args: Record<string, unknown>; expiresAt: number };
export function webUrl(raw: string) {
  const url = URL.parse(raw);
  return url && (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname && !url.username && !url.password ? url : null;
}
export function destination(input: string) {
  const text = input.trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return webUrl(text)?.href ?? '';
  const host = text.split(/[/?#]/)[0];
  if (!/\s/.test(host) && /^(?:localhost|\[[\da-f:]+\]|[^:@]+\.[^:@]+|[\w-]+:\d+)(?::\d+)?$/i.test(host)) {
    const local = /^(?:localhost|127\.|\[::1\]|[\w-]+:\d+)/i.test(host);
    return webUrl(`${local ? 'http' : 'https'}://${text}`)?.href ?? '';
  }
  return /^[a-z][\w+.-]*:/i.test(text) ? '' : `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}
export async function capture(store: DshStore, page: WebViewRef, valid: () => boolean, onLuminance?: (grid:unknown)=>void) {
  const rect = await page.measure();
  if (!rect || !valid() || !store.backend.captureWebviewPng) throw Error('Browser capture unavailable');
  const image = JSON.parse(store.backend.captureWebviewPng(JSON.stringify({ ...rect.pagePosition, ...rect.bounds.size })));
  if (!image.dataUrl?.startsWith('data:image/png;base64,')) throw Error(image.error || 'Invalid capture');
  if (valid()) onLuminance?.(image.luminanceGrid);
  return { base64: image.dataUrl.slice(22) as string, mimeType: 'image/png' };
}

export async function drive(task: BrowserTask, ctx: {
  store: DshStore; page?: WebViewRef; current: () => boolean; native: boolean;
  onLuminance?: (grid:unknown)=>void;
  url: string; title: string; navigate: (url: string) => void;
}) {
  const { action, args, expiresAt } = task;
  const { page, store, url, title } = ctx;
  const valid = () => ctx.current() && store.activeSessionId() === task.sessionId && expiresAt > Date.now();
  if (!valid()) throw Error('Inactive browser session');
  if (action === 'navigate') {
    const target = typeof args.url === 'string' && webUrl(args.url);
    if (!target) throw Error('Invalid HTTP(S) URL');
    ctx.navigate(target.href); return { requested: target.href };
  }
  if (!page || !webUrl(url)) throw Error('No active page');
  if (action === 'screenshot') return capture(store, page, valid, ctx.onLuminance);
  if (action === 'back') { page.goBack(); return { requested: action }; }
  if (action === 'forward') { page.goForward(); return { requested: action }; }
  if (action === 'reload') { page.reload(); return { requested: action }; }
  const input = action === 'type' ? args.text : Array.isArray(args.args) &&
    ((action === 'locator' && args.method === 'fill') || (action === 'keyboard' && ['type','insertText'].includes(String(args.method)))) ? args.args[0] : undefined;
  const typeKeys = action === 'keyboard' && args.method === 'type';
  const options = typeKeys && Array.isArray(args.args) ? args.args[1] : undefined;
  const interval = typeKeys ? (options?.delay === undefined ? 0 : options.delay) : 24;
  if (!Number.isFinite(interval) || interval < 0) throw Error('Invalid typing delay');
  if (typeof input === 'string' && input.length > 10000) throw Error('Input too large');
  if (action === 'keyboard' && input === '') return {value:null};
  const parts: string[] = [];
  if (typeof input === 'string' && input && args.method !== 'insertText') {
    // Part zero positions the HUD and focuses the field before any characters arrive.
    parts.push('');
    const chars = Array.from(typeKeys ? input.replace(/\r\n?/g,'\n') : input);
    const size = Math.ceil(chars.length / 40);
    for (let i=0; i<chars.length; i+=size) parts.push(chars.slice(i,i+size).join(''));
  }
  const part = parts.length > 1 ? { id:task.id, index:0, last:false, typeKeys } : undefined;
  // WebView.evaluate only supports synchronous page results. Await each short
  // step here, never enqueue keystrokes or a submit in the page itself.
  const finishInput = async () => {
    for (let index=1; index<parts.length; index++) {
      const delay = index === 1 ? 260 : interval;
      if (!valid() || expiresAt - Date.now() <= delay) throw Error('Input canceled');
      const until = Date.now()+delay;
      while (Date.now()<until) {
        await new Promise(resolve => setTimeout(resolve, Math.min(50,until-Date.now())));
        if (!valid()) throw Error('Input canceled');
      }
      if (!valid()) throw Error('Input canceled');
      const data = {id:task.id,index,last:index===parts.length-1,text:parts[index]};
      const step = `(() => { if(location.origin !== ${JSON.stringify(webUrl(url)!.origin)}) throw Error('Page changed'); return window.__dshPage('inputPart',${JSON.stringify(data)}); })()`;
      await page.evaluate(step, {timeout:Math.min(5000,expiresAt-Date.now())});
      if (!valid()) throw Error('Input canceled');
    }
  };
  if (['locator','mouse','keyboard','page'].includes(action)) {
    const params = args.args ?? [];
    if (typeof args.method !== 'string' || !Array.isArray(params) || params.length > 4) throw Error('Invalid browser operation');
    const nativeEnter = ctx.native && (action === 'keyboard' || action === 'locator') && args.method === 'press' && params[0] === 'Enter';
    const payload = JSON.stringify({ method:args.method, args:part ? [parts[0], ...params.slice(1)] : params, chain:args.chain, nativeEnter, part });
    if (payload.length > 32768) throw Error('Browser operation too large');
    // Only data crosses into the renderer. Never use the page response to request native input.
    const script = `(() => { if (location.origin !== ${JSON.stringify(webUrl(url)!.origin)}) throw Error('Page changed'); return window.__dshPage(${JSON.stringify(action)}, JSON.parse(${JSON.stringify(payload)})); })()`;
    const timeout = params.at(-1)?.timeout ?? 3000;
    if (!Number.isFinite(timeout) || timeout < 0) throw Error('Invalid timeout');
    const deadline = Math.min(expiresAt, Date.now() + Math.min(timeout, 5000));
    for (;;) {
      if (!valid()) throw Error('Inactive browser session');
      const { value } = await page.evaluate(script, { timeout:Math.min(5000, expiresAt-Date.now()) });
      if (!valid()) throw Error('Browser changed during action');
      const waiting = action === 'page' && (args.method === 'waitForLoadState' || args.method === 'waitForURL');
      if ((!waiting && action !== 'locator') || !(value as { retry?: boolean } | null)?.retry) {
        if (JSON.stringify(value ?? null).length > 65536) throw Error('Browser result too large');
        if (nativeEnter) {
          if (value !== true) throw Error('Enter target not focused');
          page.sendInput({type:'key',key:'Enter'});
          return {value:null};
        }
        if (part) await finishInput();
        return { value:value ?? null };
      }
      if (Date.now() >= deadline) throw Error('Locator timeout');
      await new Promise(resolve => setTimeout(resolve, 80));
    }
  }
  if (!['snapshot','highlight','comment','click','type','press','scroll'].includes(action)) throw Error('Unsupported action');
  const key = args.key;
  const native = ctx.native && (action !== 'press' || ['Enter','Tab','Escape','Backspace'].includes(String(key)));
  // Recheck the document in the renderer: a redirect may precede the host's navigation event.
  const script = `(() => { if (location.origin !== ${JSON.stringify(webUrl(url)!.origin)}) throw Error('Page changed'); return window.__dshPage(${JSON.stringify(action)},${JSON.stringify({ ...args, native, part, ...(part ? {text:parts[0]} : {}) })}); })()`;
  const { value } = await page.evaluate(script, { timeout: 5000 });
  if (!valid()) throw Error('Browser changed during action');
  if (part) {
    if (value !== true) throw Error('Input failed');
    await finishInput();
    return { url, action };
  }
  if (action === 'snapshot') return { url, title, snapshot: value };
  if (action === 'comment') {
    if (typeof value !== 'string' || typeof args.comment !== 'string' || !args.comment.trim()) throw Error('Missing comment');
    addBrowserComment(store,{ title, url, text: value.slice(0,2000), comment: args.comment.slice(0,4000) });
  } else if (native && action === 'click') {
    const { x, y } = value as { x: number; y: number };
    const rect = await page.measure();
    if (!valid() || !rect || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= rect.bounds.size.width || y >= rect.bounds.size.height) throw Error('Outside viewport');
    page.sendInput({ type:'click', x, y });
  } else if (native && action === 'type' && typeof args.text === 'string' && value === true) {
    page.sendInput({ type:'text', text: args.text });
  } else if (native && action === 'press' && value === true && (key === 'Enter' || key === 'Tab' || key === 'Escape' || key === 'Backspace')) {
    page.sendInput({ type:'key', key });
  }
  return { url, action };
}
