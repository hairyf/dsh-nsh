import { expect, mock, test } from "bun:test";

mock.module("nsh", () => ({
  platform: { desktop: true },
  computed: (read: () => unknown) => read,
  signal<T>(value: T) {
    return Object.assign(() => value, {
      set(next: T) { value = next; },
      update(fn: (old: T) => T) { value = fn(value); },
    });
  },
}));
const { bindPicker } = await import("../../shared/runtime");
const { createKernelPicker } = await import("../../shared/picker");

test("/kernel retries an offline CLI without asking for sign-in", async () => {
  const { thirdKernelTuiPlugin } = await import("../../tui");
  const agy = {
    id: "agy",
    name: "Antigravity",
    installed: true,
    auth: "unknown",
    authError: "network",
    authDetail: "Network error while verifying sign-in",
    models: [],
  };
  const claude = { id: "claude", name: "Claude", installed: true, auth: "missing", models: [] };
  const calls: unknown[] = [];
  const picker = createKernelPicker(
    {
      async requestAsync<T>(_: string, args = {} as Record<string, unknown>) {
        calls.push(args);
        const kernels = [agy, claude];
        if (args.path === "/api/third-kernel/backends") return { kernels } as T;
        return { kernels: kernels.map((k) => ({ ...k, auth: "ok" })) } as T;
      },
      showNotice() {},
    },
    () => "session",
    () => false,
    () => {},
  );
  const { choices } = thirdKernelTuiPlugin.overlay;
  const store = {
    deviceScope: () => "A",
    draftGeneration: () => 0,
    sessionProvider: () => "third-kernel-agy",
    settings: () => ({ lang: "en" }),
  } as Parameters<typeof choices>[0];
  bindPicker(store, picker);
  await picker.load();
  const rows = choices(store, () => {});
  expect(rows.map((row) => row.label)).toContain("Antigravity · Network error");
  expect(rows.find((row) => row.label === "Restore previous model")?.run).toBeDefined();
  await rows.find((row) => row.label === "Antigravity · Re-detect")?.run?.();
  expect(calls.at(-1)).toEqual({
    path: "/api/third-kernel/detect",
    method: "POST",
    body: { authOnly: true, kernelIds: ["agy"] },
  });
  const updated = choices(store, () => {}).map((row) => row.label);
  expect(updated).toContain("Antigravity · Restore previous");
  expect(updated).toContain("Claude · Sign in");
});

test("kernel selection scopes model and effort to one session and restores with null", async () => {
  const calls: unknown[] = [];
  const kernel = { id: "codex", name: "Codex", installed: true, auth: "unknown", authViaProvider: true,
    models: [{ id: "m1", name: "M", reasoningEfforts: [{ id: "high", name: "High" }] }] };
  const picker = createKernelPicker({
    async requestAsync<T>(action: string, args = {} as Record<string, unknown>) {
      calls.push({ action, ...args });
      return (args.path === "/api/third-kernel/select" ? { ok: true, provider: "selected", model: "m" }
        : { kernels: [kernel, { ...kernel, id: "agy", name: "Agy" }] }) as T;
    },
    showNotice() {},
  }, () => "session", () => false, () => {});
  await picker.load();
  const close = mock(() => {});
  const rows = picker.rows(close);
  expect(rows.find(r => r.label.startsWith("Agy"))?.run).toBeUndefined();
  expect(rows.some(r => r.label.includes("High"))).toBe(false);
  rows.find(r => r.id === "models-codex")?.run?.();
  await picker.rows(close).find(r => r.label === "Codex · M · High")?.run?.();
  await rows.find(r => r.label === "Restore previous model")?.run?.();
  const post = { action: "dsh/http", method: "POST", path: "/api/third-kernel/select" };
  expect(calls).toEqual([
    { action: "dsh/http", method: "GET", path: "/api/third-kernel/backends" },
    { ...post, body: { sessionId: "session", kernelId: "codex", model: "m1", reasoningEffort: "high" } },
    { ...post, body: { sessionId: "session", kernelId: null } },
  ]);
  expect(close).toHaveBeenCalledTimes(2);
});
test('failed selection rechecks only its kernel and retry commits once', async () => {
  const original = {id:'codex',name:'Codex',auth:'ok',installed:true,models:[]} as const;
  const other = {...original,id:'agy'};
  const selected = mock(()=>{}), close = mock(()=>{});
  const requests: unknown[]=[];
  let fail=true;
  const picker=createKernelPicker({
    async requestAsync<T>(action:string,args={} as Record<string,unknown>) {
      requests.push(args.body);
      if(args.path==='/api/third-kernel/backends') return {kernels:[original,other]} as T;
      if(args.path==='/api/third-kernel/detect')return {kernels:[{...original,auth:fail?'missing':'ok'},{...other,auth:'missing'}]} as T;
      if(fail)throw Error('Refused');
      return {ok:true,provider:'third-kernel-codex',model:'m'} as T;
    },showNotice(){}
  },()=> 'A',()=>false,selected);
  await picker.load();
  await picker.select('A',{kernelId:'codex'},close);
  expect(requests.at(-1)).toEqual({authOnly:true,kernelIds:['codex']});
  expect(picker.kernels().map(k=>k.auth)).toEqual(['missing','ok']);
  expect(picker.error()).toBe('Refused');
  expect(close).not.toHaveBeenCalled();
  fail=false;
  await picker.load('auth','codex');
  await picker.select('A',{kernelId:'codex'},close);
  expect(selected).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(picker.error()).toBe('');
});

test("draft selection restores the original effort and rejects stale picker rows", async () => {
  const { chooseDraft } = await import("../../shared/draft");
  const original = { provider: "local", model: "prior", reasoningEffort: "high" };
  type Setup = ReturnType<Parameters<typeof chooseDraft>[0]["draftSetup"]>;
  let setup: Setup = { model: original };
  const store = {
    draftSetup: () => setup,
    chooseSetup: (next: Setup) => {
      setup = next;
    },
  } as Parameters<typeof chooseDraft>[0];
  const picker = createKernelPicker(
    {
      requestAsync: async () => {
        throw Error("unexpected RPC");
      },
      showNotice() {},
    },
    () => null,
    () => false,
    () => {},
  );
  picker.kernels.set([
    {
      id: "codex",
      name: "Codex",
      auth: "ok",
      installed: true,
      command: "codex",
      provider: "third-kernel-codex",
      modelsLoaded: true,
      install: { kind: "npm", supported: true, label: "Codex" },
      models: [{ id: "m", name: "M" }],
    },
  ]);
  const close = mock(() => {});
  const rows = () => picker.rows(close, (id) => chooseDraft(store, id), setup.model?.provider);
  const ready = rows().find((row) => row.label === "Codex · Ready")!;
  ready.run!();
  expect(setup.model).toEqual({provider:'third-kernel-codex',model:'default'});
  rows().find(row=>row.label==='Codex · Restore previous')!.run!();
  expect(setup.model).toBe(original);
  picker.reset();
  ready.run!();
  expect(close).toHaveBeenCalledTimes(2);
  expect(setup.model).toBe(original);
});

test('disabled picker cannot commit late selections or re-enter through a stale row',async()=>{
  let enabled=true;
  const selected=mock(()=>{}),close=mock(()=>{});
  const request=mock(async()=>({ok:true,provider:'third-kernel-codex',model:'default'}));
  const picker=createKernelPicker({requestAsync:async<T>()=>await request() as T,showNotice(){}},()=> 'A',()=>false,selected,()=>enabled);
  picker.kernels.set([{id:'codex',name:'Codex',auth:'ok',installed:true,command:'codex',provider:'third-kernel-codex',modelsLoaded:true,install:{kind:'npm',supported:true,label:'Codex'},models:[]}]);
  const stale=picker.rows(close).find(row=>row.label==='Codex · Ready')!;
  const pending=picker.select('A',{kernelId:'codex'},close);
  enabled=false;
  await pending;
  await stale.run!();
  picker.reset();
  enabled=true;
  await stale.run!();
  expect(request).toHaveBeenCalledTimes(1);
  expect(selected).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

test('detection failures and stale executable paths cannot authorize an uninstall', async () => {
  let offline = true;
  const calls: string[] = [];
  const picker = createKernelPicker({
    async requestAsync<T>(_:string,args = {} as Record<string, unknown>) {
      calls.push(String(args.path));
      if (offline) throw new Error('Offline');
      return {kernels:[{id:'codex',name:'Codex',auth:'ok',installed:true,executablePath:'/new',models:[]}]} as T;
    },
    showNotice() {},
  },()=>null,()=>false,()=>{});
  const load = picker.load(true);
  expect(picker.detecting()).toBe(true);
  await load;
  expect(picker.detecting()).toBe(false);
  expect(picker.detectFailed()).toBe(true);
  offline = false;
  await picker.load(true);
  expect(picker.detectFailed()).toBe(false);
  await picker.manage(picker.kernels()[0]!, 'install', 'uninstall', {expectedPath:'/old'});
  expect(picker.error()).toBe('Installation path changed');
  expect(calls).toEqual(['/api/third-kernel/detect','/api/third-kernel/detect']);
});

test('repeated offline snapshots are inert; disable invalidates before a same-turn reopen',async()=>{
  const { createExtensions } = await import("../../../../../client/registry/runtime");
  let enabled = false;
  let finish!: () => void;
  const late = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const selected = mock(() => {});
  const bridge = {
    async requestAsync<T>(_: string, args: Record<string, unknown>) {
      if (args.path === "/api/third-kernel/select") {
        await late;
        return { ok: true, provider: "third-kernel-codex", model: "old" } as T;
      }
      return {
        kernels: [{ id: "agy", name: "Antigravity", auth: "ok", installed: true, models: [] }],
      } as T;
    },
    showNotice() {},
  };
  const management = {
    bundles: () => [{ name: "dsh-third-kernel", installed: true, enabled }],
    plugins: () => [],
  };
  const extensions = createExtensions(
    bridge as Parameters<typeof createExtensions>[0],
    management as unknown as Parameters<typeof createExtensions>[1],
    () => true,
    () => false,
  );
  const picker = createKernelPicker(
    bridge,
    () => "session",
    () => false,
    selected,
    () => enabled,
  );
  const dispose = bindPicker(
    { deviceScope: () => "A" } as Parameters<typeof bindPicker>[0],
    picker,
  );

  expect(picker.generation()).toBe(0);
  enabled = true;
  const stale = picker.select("session", { kernelId: "codex" }, () => {});
  enabled = false;
  dispose();
  dispose();
  expect(picker.generation()).toBe(1);
  expect(extensions.modelAvailable("third-kernel-codex")).toBe(false);
  expect(extensions.modelAvailable("local")).toBe(true);
  enabled = true;
  await picker.load(true);
  finish();await stale;
  expect(selected).not.toHaveBeenCalled();
  expect(picker.kernels()[0]?.id).toBe("agy");
  enabled = false;
  picker.invalidate();
  await Promise.resolve();
  expect(picker.kernels()).toEqual([]);
});
