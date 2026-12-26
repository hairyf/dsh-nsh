import { ConfigImport } from "../../components/native/config-import";
import { Markdown } from "../../components/longbridge/markdown";
import { HostedShare } from "../../components/native/hosted-share";
import { modalEscape } from "../../components/native/modal-escape";
import { Clipboard, computed, linkedSignal, Scroll, Text, View } from "nsh";
import { modelGroups, providerTitle, type GroupMode } from "./model-groups";
import { Command, type CommandItem, Dialog, Button as BaseButton } from "nsh/base";
import { BreadcrumbItem } from "./breadcrumb";
import { ProviderIcon } from "../features/providers/brand";
import { backdrop, buttonLabel, buttonLook, Button, colors, commandClasses, CommandEmpty, CommandRow, Icon } from "../../components/gallery-ui";
import type { DshStore } from "../../shared/app-store";
import { SHORTCUT_SPECS } from "../../shared/keymap-config";
import { choiceText } from "../../shared/choice-labels";

export function Palette(p:{store:DshStore;close:()=>void;pickModel?:(id:string)=>void; defaultPicker?:boolean}) {
  const s=p.store;
  const zh=()=>s.settings().lang==="zh-CN";
  const kind=()=>p.defaultPicker ? "model" as const : s.overlay();
  const special=()=>kind()==="hosted-share"||kind()==="config-import";

  const confirmSource=linkedSignal(():string=>{kind();return "";});
  const query=linkedSignal(():string=>{kind();return "";});
  const mode=linkedSignal(():GroupMode=>{kind();return "model";});
  const groupId=linkedSignal(():string=>{kind();return "";});
  const groupQuery=linkedSignal(():string=>{kind();return "";});
  const groups=computed(()=>modelGroups(s.models(),mode()));
  const group=computed(()=>kind()==="model" ? groups().get(groupId()) : undefined);
  const rowProviders=computed(()=>new Map(group()?.models.map(m=>[s.modelKey(m),m.provider])));
  const brand=(id:string,label:string,size:number)=>{
    const provider=groups().get(id)?.models[0]?.provider ?? rowProviders().get(id) ?? label;
    return <ProviderIcon id={provider} name={label} model={label} size={size}/>;
  };
  const modelNotes=computed(()=>{
    const notes=new Map<string,string>();
    const current=group();
    if(!current) {
      for(const g of groups().values())notes.set(g.id,String(g.models.length));
    } else {
      const labels=new Set<string>();
      for(const m of current.models){
        const label=m.label || m.id;
        const token=JSON.stringify([label,m.provider]);
        const note=mode()==="model"?providerTitle(m.provider):"";
        const prior=labels.has(token);
        notes.set(s.modelKey(m),prior ? [note,m.id].filter(Boolean).join(" · ") : note);
        labels.add(token);
      }
    }
    return notes;
  });
  const back=()=>{groupId.set("");query.set(groupQuery());};
  const cancel=()=>{if(group())back();else p.close();};
  modalEscape(()=>!!kind() && !special(),cancel,true);
  const changeMode=(next:GroupMode)=>{
    if(mode()===next)return;
    mode.set(next); groupId.set(""); groupQuery.set(""); query.set("");
  };
  const modes:GroupMode[]=["model","provider"];
  const modeLabel=(key:GroupMode)=>key==="model"?(zh()?"模型":"Model"):(zh()?"提供商":"Provider");
  const items=computed<CommandItem[]>(()=>{
    const key=kind(), current=s.transcript();
    switch(key){
      case "migrate":return s.migrations().filter(x=>!confirmSource()||x.source===confirmSource()).map(x=>({id:x.source,label: (confirmSource()?(zh()?"确认导入 · ":"Confirm import · "):"")+x.source+" · "+x.sessionsFound+" · "+x.sourceDir,disabled:!x.sessionsFound}));
      case "workspace":return s.workspaces().map(w=>({id:w.id,label:w.name,keywords:[w.path],checked:current.cwd===w.path}));
      case "preset":case "permission":return (key==="preset"?s.presets():s.permissions()).map(x=>{
        const {label,keywords}=choiceText(key,x,s.settings().lang);
        return {id:x.id,label,keywords,checked:x.id===(s.activeSessionId()?current[key]:key==="preset"?s.settings().defaultPreset:s.settings().defaultPermission)};
      });
      case "model": {
        const selected=p.defaultPicker?s.defaultModel():s.currentModel(), current=group();
        if(current)return current.models.map(model=>({id:s.modelKey(model),label:model.label||model.id,
          keywords:[model.provider,model.id,s.modelKey(model)],checked:model===selected}));
        return [...groups().values()].map(g=>({id:g.id,label:g.label,checked:!!selected && g.models.includes(selected),
          keywords:g.models.flatMap(m=>[m.provider,m.id,m.label,s.modelKey(m)])}));
      }
      case "skills":return s.skills().map(x=>({id:x.name,label:`/${x.name}`,keywords:[x.description]}));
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
    if(k==="model"){
      const current=group();
      if(!current){
        if(groups().has(id)){groupQuery.set(query());groupId.set(id);query.set("");}
        return;
      }
      if(!current.models.some(m=>s.modelKey(m)===id))return;
      if(p.defaultPicker){if(s.setDefaultModel(id))p.close();return;}
      if(p.pickModel){p.pickModel(id);p.close();return;}
    }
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
      <View class={commandClasses.root} style={{position:"relative",maxHeight:"100%"}}>
      <Command style={{flexShrink:1}} items={items()} query={query()} onQueryChange={({query:q})=>query.set(q)} onCancel={cancel} autoFocus
        searchBarStyle={kind()==="model" ? {marginBottom:group()?82:44} : undefined}
        placeholder={hint()} accessibilityLabel={hint()} onSelect={({id})=>select(id)}
        searchBarClass={commandClasses.searchBar} searchClass={commandClasses.search} listClass={`${commandClasses.list} max-h-96`}
        itemClass={commandClasses.item} searchPrefix={<Icon name="search" size={16} tint={colors.muted}/>}
        empty={<CommandEmpty label={kind()==="model"&&!query()?(s.catalogPending()?(zh()?"正在加载模型…":"Loading models…"):s.catalogErrors()[0]||(zh()?"没有可用模型，请检查模型设置":"No models available. Check model settings.")):(zh()?"没有匹配的结果":"No results")}/>}
        renderItem={entry=>kind()!=="model" ? <CommandRow entry={entry}/> :
          <View style={{flexDirection:"row",alignItems:"center",paddingLeft:8}}>
            <View testID="palette-row-icon">{brand(entry.id,entry.label,18)}</View>
            <View style={{flex:1,minWidth:0}}><CommandRow entry={entry} drillDown={!group() && !entry.checked} note={modelNotes().get(entry.id)}/></View>
          </View>}/>
        <If when={kind()==="model"}>
          <View style={{position:"absolute",top:54,left:14,right:14,gap:8}}>
            <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
              <Each of={modes} key={key=>key}>{key=>{
                const selected=()=>mode()===key();
                return <BaseButton testID={"model-group-"+key()} accessibilityLabel={modeLabel(key())}
                  selected={selected()} onPress={()=>changeMode(key())} {...buttonLook("secondary",{selected})}>
                  <Text style={buttonLabel("secondary",{selected})}>{modeLabel(key())}</Text>
                </BaseButton>;
              }}</Each>
            </View>
            <If when={group()}>
              <View style={{flexDirection:"row",alignItems:"center",gap:1}}>
                <BreadcrumbItem testID="model-group-back" label={modeLabel(mode())} onPress={back}/>
                <BreadcrumbItem testID="model-group-current" separator label={group()?.label ?? ""}
                  icon={brand(groupId(),group()?.label ?? "",16)}/>
              </View>
            </If>
          </View>
        </If>
      </View>
    }>
      <View style={{maxHeight:"100%",padding:16,backgroundColor:colors.surface,borderRadius:16,gap:12}}>
        <Scroll testID="palette-preview" style={{maxHeight:360,flexShrink:1}}>
          <If when={kind()==="share"} else={<Text style={{fontSize:14,lineHeight:21,userSelect:"text",color:colors.text}}>{text()}</Text>}>
            <Markdown store={s} text={text()??""}/>
          </If>
        </Scroll>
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
