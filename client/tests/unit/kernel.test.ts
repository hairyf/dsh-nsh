import { mock, test, expect } from "bun:test";
import type { NativeBackendLike } from "../../shared/bridge";

// In-memory NSH signals only. No native runtime, disk-backed settings or agent process.
mock.module("nsh", () => ({
  Storage: { getItem: async () => null, setItem: async () => {} },
  platform:{idiom:"terminal"}, computed:(read:()=>unknown)=>read,
  signal:<T>(initial:T)=>{
    let value=initial;
    return Object.assign(()=>value,{set:(v:T)=>{value=v;},update:(fn:(v:T)=>T)=>{value=fn(value);}});
  }, effect:()=>{}, untracked:(fn:()=>unknown)=>fn(), setColorScheme:()=>{},
}));
const {createDshStore}=await import("../../shared/app-store.ts");
function isolated(){
  const calls:{action:string;params:Record<string,string>}[]=[];
  const backends=["dsh","codex","acp:qwen","acp:missing","acp:custom-1"].map(id=>({
    id,name:id,kind:id.split(":")[0],installed:id!=="acp:missing",
  }));
  let session={id:"",backend:"",cwd:"/workspace"};
  const store=createDshStore({
    bootstrapJson:()=>JSON.stringify({settings:{lang:"en",activeBackend:"dsh"},runtime:{connected:false},
      workspaces:[{path:"/workspace"}],sessions:[],terminals:[],models:[],skills:[],backends}),
    dispatch(action:string,json:string){
      const params=JSON.parse(json); calls.push({action,params});
      if(action==="sessions/create")session={...params,id:"local"};
      const value=action==="sessions/create"?session:action==="sessions/requestId"?"request":
        {sessionId:session.id,backend:session.backend,cwd:session.cwd,running:false,questions:[],approvals:[]};
      return JSON.stringify({ok:true,value});
    },
  } as NativeBackendLike);
  return {store,calls};
}

test("kernel and ACP menus read bootstrap without any dispatch",()=>{
  const {store,calls}=isolated();
  expect(store.sendPrompt("/kernel")).toBe(true);
  expect(store.kernelChoices().map(x=>x.id)).toEqual(["dsh","acp:qwen","acp:missing","acp:custom-1"]);
  expect(store.sendPrompt("/acp")).toBe(true);
  expect(store.kernelChoices().some(x=>x.id==="dsh")).toBe(false);
  expect(store.kernelChoices().find(x=>x.id==="acp:missing")?.disabled).toBe(true);
  for(const command of ["/kernel codex","/acp dsh","/kernel shell","/acp missing","/acp qwen !echo x"]){
    store.draft.set(command);
    expect(store.sendPrompt()).toBe(false);
    expect(store.draft()).toBe(command);
  }
  expect(calls).toEqual([]);
});

test("switching isolates drafts and only explicit prompts create or reuse ACP sessions",()=>{
  const {store,calls}=isolated();
  store.newDraft("/workspace");
  store.draft.set("private DSH draft");
  expect(store.executeSlashCommand("/acp Qwen")).toBe(true);
  expect(store.draft()).toBe("");
  store.draft.set("/kernel dsh");
  expect(store.sendPrompt()).toBe(true);
  expect(store.draft()).toBe("private DSH draft");
  expect(store.executeSlashCommand("/kernel acp-qwen")).toBe(true);
  expect(store.draft()).toBe("");
  expect(calls).toEqual([]);
  expect(store.sendPrompt("hello")).toBeTruthy();
  expect(store.sendPrompt("again")).toBeTruthy();
  expect(calls.filter(c=>c.action==="sessions/create").map(c=>c.params)).toEqual([{backend:"acp:qwen",title:"hello",cwd:"/workspace"}]);
  expect(calls.filter(c=>c.action==="sessions/prompt").map(c=>c.params.text)).toEqual(["hello","again"]);
  expect(store.sendPrompt("/kernel acp:custom-1")).toBe(true);
  expect(store.activeSessionId()).toBeNull();
  expect(store.transcript().backend).toBe("acp:custom-1");
  expect(store.sessions()[0].backend).toBe("acp:qwen");
});

test("running turns and images cannot silently cross backend boundaries",()=>{
  const {store,calls}=isolated();
  store.transcript.update(t=>({...t,running:true}));
  expect(store.sendPrompt("/kernel qwen")).toBe(false);
  store.transcript.update(t=>({...t,running:false}));
  expect(store.sendPrompt("/acp qwen")).toBe(true);
  store.draftImages.set([{} as never]);
  expect(store.submit("caption",undefined,true)).toBeNull();
  expect(store.draftImages()).toHaveLength(1);
  expect(calls).toEqual([]);
});
