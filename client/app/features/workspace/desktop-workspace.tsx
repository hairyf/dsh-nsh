import { batch, computed, effect, Scroll, signal, Text, View, type ScrollRef } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { alpha, colors, Icon, type IconName } from "../../../components/gallery-ui";
import { TerminalScreen } from "../../../components/terminal/screen";
import type { TerminalSessionInfo } from "../../../shared/domain-types";
import { GlassKey, panelKeyInset, workspaceHeaderHeight } from "../../shell/chrome";
import type { DetailLayout, SessionTab } from "../../shell/detail-layout";
import { findWorkspacePlugin } from "../../../../plugins/adapt/app";
import { Review } from "../review";
import { Tool } from "../sessions/controls";
import { FileGlyph } from "../files/file-tree";
import { Files } from "../files/files";
import { Launcher, BrowserTab, type LaunchTab } from "./launcher";
import { row, type DetailData } from "./parts";
import { Context, Progress, Jobs, Subagents } from "./sections";
import { AgentStatus } from '../side-chat/agent-status';
import { SideTab } from "../side-chat/side-tab";
import { Trajectory } from "./trajectory";

const tabs:Record<LaunchTab,[IconName,string,string]> = {
  changes:["diff","审查","Review"], files:["file","文件","Files"], terminal:["terminal","终端","Terminal"],
  browser:["link","浏览器","Browser"], side:["chat","新建旁问","New Side Question"],
  trajectory:["merge","轨迹","Trace"], progress:["lists","进度","Progress"], context:["layers","上下文","Context"],
  jobs:["clock","后台任务","Background tasks"], subagents:["person","子代理","Subagents"], new:["search","新标签页","New tab"],
};
const isSection=(tab:LaunchTab):tab is SessionTab=>!["browser","new","terminal","side"].includes(tab);

export function DesktopWorkspace(p:{model:DetailData;details:DetailLayout;showPrompt:(seq:number)=>void}) {
  const {store,t}=p.model, d=p.details;
  const zoomLabel=()=>d.maximized()?t("还原工作区","Restore pane"):t("展开工作区","Maximize pane");
  const url=signal(""), siteTitle=signal("");
  const filename=signal("");
  const label=(tab:LaunchTab)=>tab==="files" && filename()?filename().split("/").at(-1)!:tab==="browser" && siteTitle()?siteTitle():t(tabs[tab][1],tabs[tab][2]);
  const current=computed<LaunchTab>(()=>d.workspaceRequest()?.tab ?? (d.terminalMode()?"terminal":d.desktopSection()));
  const opened=d.desktopTabs;
  const visible=computed<LaunchTab[]>(()=>opened().includes(current())?opened():[...opened(),current()]);
  const sides=signal<{key:string; title:string; question?:string; agent?:{parentSessionId:string;childSessionId:string}}[]>([]);
  const selectedSide=signal("");
  let sequence=0;
  const newSide=(question?:string)=>{
    const key="side-"+(++sequence);
    sides.update(list=>[...list,{key,title:label("side"),question}]);
    selectedSide.set(key);
  };
  let lastRequest:ReturnType<typeof d.workspaceRequest>=null;
  effect(()=>{
    const request=d.workspaceRequest();
    if(request===lastRequest)return;
    lastRequest=request;
    if(request?.tab==="side" && request.agentId) openAgent(request.agentId);
    else if(request?.tab==="side" && (!request.sideKey || !sides().length)) newSide(request.question);
  });
  const terminals=store.terminals;
  const activeTerminal=computed(()=>terminals().find(item=>item.id===store.selectedTerminalId()) ?? terminals()[0]);
  const entries=computed(()=>visible().flatMap<{tab:LaunchTab;key:string;id:string}>(tab=>tab==="side" ?
    sides().map(item=>({tab,key:item.key,id:""})) : tab==="terminal" && terminals().length ?
    terminals().map(item=>({tab,key:"terminal-"+item.id,id:item.id})) : [{tab,key:String(tab),id:""}]));
  const hovering=signal<string|null>(null);
  effect(()=>{
    const tab=current();
    if(!d.shown())return;
    d.desktopSection.set(tab);
    const list=opened().filter(id=>id!=="new" || tab==="new");
    if(!list.includes(tab))list.push(tab);
    if(list.length!==opened().length || list.some((id,i)=>opened()[i]!==id))opened.set(list);
  });
  let scroller:ScrollRef|undefined;
  const activate=(tab:LaunchTab)=>batch(()=>{
    const list=visible().filter(id=>id!=="new" || tab==="new");
    if(!list.includes(tab))list.push(tab);
    opened.set(list);
    if(tab==="terminal") {
      if(!d.terminalMode()){store.ensureTerminal();d.openTerminal();}
    } else {
      d.terminalMode.set(false);
      if(isSection(tab)){d.tab.set(tab);d.desktopSection.set(tab);}
    }
    d.workspaceRequest.set({tab,sideKey:tab==="side"?selectedSide():undefined});

    if(list.at(-1)===tab)scroller?.scrollToEnd({animated:false});
  });
  const close=(tab:LaunchTab)=>{
    const before=visible(), remaining=before.filter(id=>id!==tab);
    if(!remaining.length){batch(()=>{d.close();opened.set([]);d.desktopSection.set("new");d.workspaceRequest.set(null);});return;}
    batch(()=>{
      if(current()===tab)activate(remaining[Math.min(before.indexOf(tab),remaining.length-1)]);
      opened.set(remaining);
    });
    if(tab==="files")filename.set("");
    if(tab==="browser"){siteTitle.set("");url.set("");}
  };
  const closeSide=(key:string)=>batch(()=>{
    const list=sides().filter(side=>side.key!==key);
    if(!list.length)close("side");
    else if(selectedSide()===key)selectedSide.set(list.at(-1)!.key);
    sides.set(list);
  });
  function openAgent(id:string) {
    const agent=store.transcript().subagents.find(a=>a.id===id);
    if(!agent || !agent.parentId || agent.id===store.activeSessionId())return activate('subagents');
    const key='agent:'+id;
    batch(()=>{
      if(!sides().some(s=>s.key===key))sides.update(list=>[...list,{key,title:agent.role || agent.name || id,
        agent:{parentSessionId:agent.parentId!,childSessionId:id}}]);
      selectedSide.set(key);
      activate('side');
    });
  }
  const launch=(tab:LaunchTab)=>batch(()=>{
    if(tab==="side")newSide();
    activate(tab);
  });
  const spawn=(shell?:string)=>{
    const item=store.call<TerminalSessionInfo>("terminal/create",{shell,cwd:store.transcript().cwd ?? undefined});
    if(!item)return;
    batch(()=>{
      terminals.update(list=>[...list,item]);
      store.selectedTerminalId.set(item.id);
      activate("terminal");
    });
  };
  const closeTerminal=(id:string)=>{
    const index=terminals().findIndex(item=>item.id===id);
    if(index<0 || !store.call("terminal/close",{id}))return;
    const remaining=terminals().filter(item=>item.id!==id);
    batch(()=>{
      if(!remaining.length)close("terminal");
      if(activeTerminal()?.id===id)store.selectedTerminalId.set((remaining[index]??remaining.at(-1))?.id??null);
      terminals.set(remaining);
    });
  };
  const browse=(dest:string)=>{url.set(dest);siteTitle.set("");activate("browser");};
  return <View testID="session-detail" style={{flex:1,minHeight:0,minWidth:0,backgroundColor:colors.background}}>
    <View style={{...row,height:workspaceHeaderHeight,paddingLeft:8,paddingRight:d.wide()?panelKeyInset:8,gap:4,borderBottomWidth:.5,borderBottomColor:colors.line}}>
      <Scroll horizontal ref={scroller} scrollbar={false} style={{flexShrink:1,minWidth:0}} contentStyle={{alignItems:"center"}}>
        <Tabs accessibilityLabel={t("工作区标签","Workspace tabs")} style={{...row,gap:3}}>
          <Each of={entries()} key={entry=>entry.key}>{entry=>{
            const tab=()=>entry().tab;
            const term=()=>terminals().find(item=>item.id===entry().id);
            const title=()=>sides().find(side=>side.key===entry().key)?.title || term()?.title || term()?.shell || label(tab());
            const agentId=()=>sides().find(side=>side.key===entry().key)?.agent?.childSessionId;
            const status=()=>store.transcript().subagents.find(a=>a.id===agentId())?.status ?? 'idle';
            const selected=()=>current()===tab() && (tab()!=="side" || selectedSide()===entry().key) && (!entry().id || entry().id===activeTerminal()?.id);
            const hovered=()=>hovering()===entry().key;
            return <Tab testID={"detail-tab-"+entry().key} selected={selected()} accessibilityLabel={title()}
              onMouseEnter={()=>hovering.set(entry().key)} onMouseLeave={()=>hovering.set(null)}
              onPress={()=>{if(tab()==="side")selectedSide.set(entry().key);if(entry().id)store.selectedTerminalId.set(entry().id);activate(tab());}}
              selectedStyle={{backgroundColor:alpha(colors.text,.095)}} hoverStyle={{backgroundColor:alpha(colors.text,.055)}}
              style={{...row,gap:5,position:"relative",height:30,borderRadius:15,paddingHorizontal:9,minWidth:66,maxWidth:entry().id?240:188}}>
              <If when={tab()==="files" && filename()} else={<If when={agentId()} else={<Icon name={tab()==='browser' && d.browserProgress()?'browser-pointer':tabs[tab()][0]} size={15} tint={selected()?colors.text:colors.muted} />}><AgentStatus status={status()}/></If>}><FileGlyph path={filename()} /></If>
              <View style={{flexShrink:1,maskImage:hovered()?"linear-gradient(to left, transparent 14px, black 24px)":undefined}}>
                <Text style={{color:selected()?colors.text:colors.muted,fontSize:13,fontWeight:"500",numberOfLines:1}}>{title()}</Text>
              </View>
              <If when={hovered()}><View role="button" accessibilityLabel={entry().id?t("关闭终端","Close terminal"):t("关闭标签页","Close tab")}
                onPress={()=>tab()==="side"?closeSide(entry().key):entry().id?closeTerminal(entry().id):close(tab())}
                style={{position:"absolute",right:4,top:5,width:20,height:20,borderRadius:10,alignItems:"center",justifyContent:"center",backgroundColor:alpha(colors.text,.09)}}
                hoverStyle={{backgroundColor:alpha(colors.text,.18)}}><Icon name="close" size={13} tint={colors.text} /></View></If>
            </Tab>;
          }}</Each>
        </Tabs>
      </Scroll>
      <Tool testID="workspace-new-tab" name="plus" label={t("新标签页","New tab")} onPress={()=>activate("new")} />
      <View style={{flex:1}} />
      <If when={d.wide()} else={<Tool name="close" label={t("关闭","Close")} onPress={d.close} />}>
        <GlassKey label={zoomLabel()} icon={d.maximized()?"restore-pane":"maximize-pane"}
          action={()=>d.setMaximized(!d.maximized())} />
      </If>
    </View>
    <If when={d.shown() && current()==="new"}><Launcher openAgent={openAgent} model={p.model} open={launch} spawn={spawn} browse={browse} /></If>
    <If when={visible().includes("changes")}>
      <View style={{flex:1,display:current()==="changes"?"flex":"none"}}>
        <Review model={p.model} active={d.shown() && current()==="changes"} onQuote={()=>{d.setMaximized(false);if(!d.wide())d.close();}} />
      </View>
    </If>
    <If when={d.shown() && current()==="terminal"}><View testID="terminal-pane" style={{flex:1,minHeight:0,padding:8}}>
      <Each of={activeTerminal()?[activeTerminal()!]:[]} key={item=>item.id}>{session=>
        <TerminalScreen store={store} session={session} embedded />}
      </Each>
      <If when={!activeTerminal()}><Tool name="plus" label={t("新建终端","New terminal")} onPress={()=>activate("new")} /></If>
    </View></If>
    <If when={visible().includes("browser")}><View style={{flex:1,display:current()==="browser"?"flex":"none"}}>
      <BrowserTab model={p.model} progress={d.browserProgress()} url={url()} title={v=>siteTitle.set(v)} active={d.shown() && current()==="browser"}
        onAttach={()=>{d.setMaximized(false);if(!d.wide())d.close();}} />
    </View></If>
    <Each of={sides()} key={item=>item.key}>{side=>{
      const key=side().key;
      const initialQuestion=side().question;
      const renderSide=findWorkspacePlugin("side")?.workspaceTab?.render;
      const agent=side().agent;
      const content=agent ? <SideTab model={p.model} agent={agent} agentTitle={side().title}
        active={d.shown() && current()==='side' && selectedSide()===key} title={()=>{}}
        revealMain={()=>{d.setMaximized(false);if(!d.wide())d.close();}} /> : renderSide?.({
        initialQuestion,
        model:p.model,
        title:(title:string)=>sides.update(list=>list.map(item=>item.key===key?{...item,title}:item)),
        revealMain:()=>{d.setMaximized(false);if(!d.wide())d.close();},
      });
      return <View style={{flex:1,minHeight:0,display:current()==="side" && selectedSide()===key?"flex":"none"}}>
        {content}
      </View>;
    }}</Each>
    <If when={visible().includes("files")}><View style={{flex:1,display:current()==="files"?"flex":"none"}}>
      <Files model={p.model} active={d.shown() && current()==="files"} title={v=>filename.set(v)} onQuote={()=>{d.setMaximized(false);if(!d.wide())d.close();}} />
    </View></If>
    <If when={isSection(current()) && current()!=="changes" && current()!=="files"}>
      <Scroll style={{flex:1}} contentStyle={{padding:16,gap:14}}>
        <If when={current()==="trajectory"}><Trajectory model={p.model} showPrompt={p.showPrompt} /></If>
        <If when={current()==="progress"}><Progress model={p.model} /></If>
        <If when={current()==="context"}><Context model={p.model} /></If>
        <If when={current()==="subagents"}><Subagents openAgent={openAgent} model={p.model} /></If>
        <If when={current()==="jobs"}><Jobs model={p.model} /></If>
      </Scroll>
    </If>
  </View>;
}
