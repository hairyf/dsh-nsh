import { ConfigImport } from "../../../components/native/config-import";
import { HostedShare } from "../../../components/native/hosted-share";
import { modalEscape } from "../../../components/native/modal-escape";
import { Clipboard, computed, linkedSignal, Scroll, Text, View } from "nsh";
import { Command, type CommandItem, Dialog } from "nsh/base";
import { backdrop, Button, colors, commandClasses, CommandEmpty, CommandRow, Icon } from "../../../components/gallery-ui";
import type { DshStore } from "../../../shared/app-store";
import { SHORTCUT_SPECS } from "../../../shared/keymap-config";
import { choiceText } from "../../../shared/choice-labels";

export function Palette(p:{store:DshStore;close:()=>void}) {
  const s=p.store;
  const zh=()=>s.settings().lang==="zh-CN";
  const kind=s.overlay;
  const special=()=>kind()==="hosted-share"||kind()==="config-import";
  modalEscape(()=>!!kind() && !special(),()=>p.close(),true);
  const confirmSource=linkedSignal(():string=>{kind();return "";});
  const query=linkedSignal(():string=>{kind();return "";});
  const modelNotes = computed(() => new Map(s.models().map(m => [s.modelKey(m), m.provider])));
  const items=computed<CommandItem[]>(()=>{
    const key=kind(), current=s.transcript();
    switch(key){
      case "kernel":case "acp":return s.kernelChoices().map(item=>({...item,label:`${item.label} · ${item.id}`}));
      case "migrate":return s.migrations().filter(x=>!confirmSource()||x.source===confirmSource()).map(x=>({id:x.source,label: (confirmSource()?(zh()?"确认导入 · ":"Confirm import · "):"")+x.source+" · "+x.sessionsFound+" · "+x.sourceDir,disabled:!x.sessionsFound}));
      case "workspace":return s.workspaces().map(w=>({id:w.id,label:w.name,keywords:[w.path],checked:current.cwd===w.path}));
      case "preset":case "permission":return (key==="preset"?s.presets():s.permissions()).map(x=>{
        const {label,keywords}=choiceText(key,x,s.settings().lang);
        return {id:x.id,label,keywords,checked:x.id===(s.activeSessionId()?current[key]:key==="preset"?s.settings().defaultPreset:s.settings().defaultPermission)};
      });
      case "model":return s.models().map(model=>({id:s.modelKey(model),label:model.label||model.id,keywords:[model.provider,model.id],checked:model===s.currentModel()}));
      case "skills":return s.skills().filter(x=>x.modelInvocable).map(x=>({id:x.name,label:`/${x.name}`,keywords:[x.description]}));
      case "effort":return (s.currentModel()?.efforts??[]).map(id=>({id,label:s.choiceName("effort",id),keywords:[id],checked:id===(s.activeSessionId()?current.effort:s.settings().defaultEffort)}));
      case "lang":return [{id:"zh-CN",label:"简体中文"},{id:"en",label:"English"}];
      case "plan":return [{id:"on",label:zh()?"开启计划模式":"Enable plan mode"},{id:"off",label:zh()?"关闭计划模式":"Disable plan mode"}];
      case "rewind":return current.items.filter(x=>x.role==="user" && x.forkAtSeq!=null).map(x=>({id:String(x.seq),label:x.text}));
      case "help": case "tips":return SHORTCUT_SPECS.filter(x=>x.scope!=="tui").map(x=>({id:x.id,label:zh()?x.labelZh:x.labelEn,shortcut:x.defaultKey,disabled:true}));
      default:return [];
    }
  });
  function select(id:string){
    const k=kind();
    if(k==="migrate"){
      if(confirmSource()!==id){confirmSource.set(id);query.set("");return;}
      if(s.call("migrate/run",{source:id,dryRun:false})){s.refreshBootstrap();p.close();}
      return;
    }
    p.close();
    if(k==="workspace")s.newDraft(s.workspaces().find(w=>w.id===id)?.path,id);
    else if(k==="skills")s.draft.set(`/${id} `);
    else if(k==="rewind"){const sid=s.activeSessionId();if(sid)s.branchSession(sid,Number(id),true);}
    else if(k)s.executeSlashCommand(`/${k} ${id}`);
  }
  const text=()=>kind()==="share"?s.sharePayload():kind()==="doctor"?s.doctorReport()?.checks.map(x=>`${x.label} · ${x.detail}`).join("\n"):null;
  const hint=()=>zh()?"输入关键词筛选":"Filter choices";
  return <Dialog open={!!kind()} animation="fade" onOpenChange={({open})=>{if(!open)p.close();}}
    backdropStyle={backdrop()} style={{marginHorizontal:"auto",marginTop:"12%",width:560,maxWidth:"92%",maxHeight:"74%"}}>
    <If when={special()} else={
    <If when={!!text()} else={
      <Command items={items()} query={query()} onQueryChange={({query:q})=>query.set(q)} onCancel={p.close} autoFocus
        placeholder={hint()} accessibilityLabel={hint()} onSelect={({id})=>select(id)} class={commandClasses.root}
        searchBarClass={commandClasses.searchBar} searchClass={commandClasses.search} listClass={`${commandClasses.list} max-h-96`}
        itemClass={commandClasses.item} searchPrefix={<Icon name="search" size={16} tint={colors.muted}/>}
        empty={<CommandEmpty label={kind()==="model"&&!query()?(s.catalogPending()?(zh()?"正在加载模型…":"Loading models…"):s.catalogErrors()[0]||(zh()?"没有可用模型，请检查模型设置":"No models available. Check model settings.")):(zh()?"没有匹配的结果":"No results")}/>}
        renderItem={entry=><CommandRow entry={entry} note={kind()==="model"?modelNotes().get(entry.id):undefined}/>}/>
    }>
      <View style={{padding:16,backgroundColor:colors.surface,borderRadius:16,gap:12}}>
        <Scroll style={{maxHeight:360}}><Text style={{fontSize:14,lineHeight:21,userSelect:"text",color:colors.text}}>{text()}</Text></Scroll>
        <Button label={zh()?"复制":"Copy"} onPress={()=>{void Clipboard.writeText(text()??"");p.close();}}/>
      </View>
    </If>
    }>
      <View style={{height:520,maxHeight:"100%",padding:16,backgroundColor:colors.surface,borderRadius:16}}>
        <If when={kind()==="config-import"} else={<HostedShare store={s} onClose={p.close}/>}><Scroll style={{flex:1}}><ConfigImport store={s} onClose={p.close}/></Scroll></If>
      </View>
    </If>
  </Dialog>;
}
