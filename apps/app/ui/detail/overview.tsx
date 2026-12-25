import { computed, effect, Scroll, signal, Text, View, windowSize } from "nsh";
import { Button, Popover } from "nsh/base";
import { alpha, colors, Icon, type IconName } from "../../../../components/gallery-ui";
import { modalEscape } from "../../../../components/native/modal-escape";
import type { DshStore } from "../../../../shared/app-store";
import type { DetailLayout, WorkspaceTab } from "../../layout/detail-layout";
import { translator } from "../../pages/layout";
import { Stats } from "../review/parts";
import { Tool } from "../sidebar/controls";
import { note, row } from "./parts";
import { projectTurns } from "./session-data";

export function Overview(p:{store:DshStore;details:DetailLayout}) {
  const s=p.store,t=translator(s), open=signal(false);
  const cwd=computed(()=>s.transcript().cwd);
  const stats=signal<{added:number;removed:number;files:number}|null>(null);
  const fallback=computed(()=>s.transcript().changes.reduce((n,f)=>({added:n.added+f.additions,removed:n.removed+f.deletions}),{added:0,removed:0}));
  const agents=computed(()=>{
    const chat=s.transcript();
    if(chat.subagents.length)return chat.subagents.map(a=>({title:a.role || a.id,status:a.status}));
    return projectTurns(chat).dispatches.map(a=>({title:a.summary || a.name,status:a.status}));
  });
  const jobs=computed(()=>[...s.transcript().jobs].sort((a,b)=>b.startedAt-a.startedAt));
  const tools:[WorkspaceTab,IconName,string,string][]=[
    ["changes","diff","审查","Review"],["files","file","文件","Files"],["terminal","terminal","终端","Terminal"],
    ["browser","link","浏览器","Browser"],["plugins","components","插件","Plugins"],
  ];
  const select=(tab:WorkspaceTab)=>{
    open.set(false);
    if(tab==="terminal"){s.ensureTerminal();p.details.openTerminal();}
    else p.details.openWorkspace(tab);
  };
  modalEscape(open,()=>open.set(false));
  effect(()=>{
    if(!open() || !cwd())return;
    let cancelled=false,loading=false;
    const path=cwd();
    const update=async()=>{
      if(loading)return;
      loading=true;
      try {
        const result=await s.requestAsync<{added:number;removed:number;files:number}>("git/reviewStats",{cwd:path});
        if(!cancelled)stats.set(result);
      } catch { if(!cancelled)stats.set(null); }
      finally {loading=false;}
    };
    void update();
    const timer=setInterval(()=>void update(),5000);
    return ()=>{cancelled=true;clearInterval(timer);};
  });
  const title=()=>t("概览","Overview");
  const item=()=>({...row,height:33,gap:8,paddingHorizontal:9,borderRadius:7});
  const hover=()=>({backgroundColor:alpha(colors.text,.065)});
  const heading=()=>({...note(),fontWeight:"600" as const,paddingHorizontal:9,paddingVertical:6});
  const divider=()=>({height:.5,backgroundColor:colors.line,marginVertical:5});
  return <Popover open={open()} onOpenChange={e=>{stats.set(null);open.set(e.open);}} placement="bottom" align="end" offset={9} margin={10}
    trigger={<Tool name="document" testID="desktop-overview" selected={open()} label={title()} />}
    popupStyle={{width:324,maxHeight:Math.min(540,windowSize().height-78),borderRadius:14,borderWidth:.5,borderColor:alpha(colors.text,.14),backgroundColor:colors.surface,overflow:"hidden",boxShadow:"0 10px 32px rgba(0,0,0,0.24)"}}>
    <Scroll style={{flexShrink:1,maxHeight:Math.min(536,windowSize().height-82)}} contentStyle={{padding:7}}>
      <View style={{...row,justifyContent:"space-between"}}>
        <Text style={heading()}>{title()}</Text>
        <Tool compact name="more-vertical" label={t("更多工具","More tools")} onPress={()=>select("new")} />
      </View>
      <Each of={tools}>{tool=><Button onPress={()=>select(tool()[0])} style={item()} hoverStyle={hover()}>
        <Icon name={tool()[1]} size={16} tint={colors.muted} />
        <Text style={{color:colors.text,fontSize:13}}>{t(tool()[2],tool()[3])}</Text>
        <If when={tool()[0]==="changes"}>
          <Stats added={(stats()??fallback()).added} removed={(stats()??fallback()).removed} />
          <If when={!stats()}><Text style={note()}>{t("会话","Session")}</Text></If>
        </If>
      </Button>}</Each>
      <View style={divider()} />
      <Button onPress={()=>select("subagents")} hoverStyle={hover()}><Text style={heading()}>{`${t("子代理","Subagents")}  ${agents().length}`}</Text></Button>
      <Each of={agents()}>{agent=><Button onPress={()=>select("subagents")} style={item()} hoverStyle={hover()}>
        <Icon name="person" size={14} tint={colors.muted} />
        <Text style={{color:colors.text,flex:1,numberOfLines:1,fontSize:13}}>{agent().title}</Text>
        <Text style={note()}>{agent().status}</Text>
      </Button>}</Each>
      <View style={divider()} />
      <Button onPress={()=>select("jobs")} hoverStyle={hover()}><Text style={heading()}>{`${t("后台任务","Background tasks")}  ${jobs().length}`}</Text></Button>
      <Each of={jobs()}>{job=><Button onPress={()=>select("jobs")} style={item()} hoverStyle={hover()}>
        <Icon name="terminal" size={14} tint={colors.muted} />
        <Text style={{color:colors.text,flex:1,numberOfLines:1,fontSize:13}}>{job().command}</Text>
        <Text style={note()}>{job().status}</Text>
      </Button>}</Each>
    </Scroll>
  </Popover>;
}
