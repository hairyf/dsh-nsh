import { computed, Scroll, signal, Text, View, type ScrollRef } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { alpha, colors, Icon, type IconName } from "../../../../components/gallery-ui";
import { TerminalPane } from "../../../../components/terminal";
import { panelKeyInset } from "../../layout/chrome";
import type { DetailLayout, SessionTab } from "../../layout/detail-layout";
import { Plugins } from "../../pages/extensions";
import { Review } from "../review";
import { Tool } from "../sidebar/controls";
import { FileGlyph } from "./file-tree";
import { Files } from "./files";
import { Launcher, BrowserTab, SideTab, type LaunchTab } from "./launcher";
import { row, type DetailData } from "./parts";
import { Context, Progress, Jobs, Subagents } from "./sections";
import { Trajectory } from "./trajectory";

const tabs:Record<LaunchTab,[IconName,string,string]> = {
  changes:["diff","审查","Review"], files:["file","打开文件","Open File"], terminal:["terminal","终端","Terminal"],
  browser:["link","浏览器","Browser"], side:["chat","旁问草稿","Side question draft"], plugins:["components","插件","Plugins"],
  trajectory:["merge","轨迹","Trace"], progress:["lists","进度","Progress"], context:["layers","上下文","Context"],
  jobs:["clock","后台任务","Background tasks"], subagents:["person","子代理","Subagents"], new:["search","新标签页","New tab"],
};
const isSection=(tab:LaunchTab):tab is SessionTab=>!["browser","new","terminal","plugins","side"].includes(tab);

export function DesktopWorkspace(p:{model:DetailData;details:DetailLayout;showPrompt:(seq:number)=>void}) {
  const {store,t}=p.model, d=p.details;
  const url=signal(""), siteTitle=signal("");
  const filename=signal("");
  const label=(tab:LaunchTab)=>tab==="files" && filename()?filename().split("/").at(-1)!:tab==="browser" && siteTitle()?siteTitle():t(tabs[tab][1],tabs[tab][2]);
  const current=computed<LaunchTab>(()=>d.workspaceRequest()?.tab ?? (d.terminalMode()?"terminal":"changes"));
  const opened=signal<LaunchTab[]>([current()]);
  const visible=computed<LaunchTab[]>(()=>opened().includes(current())?opened():[...opened(),current()]);
  const hovering=signal<LaunchTab|null>(null);
  let scroller:ScrollRef|undefined;
  const activate=(tab:LaunchTab)=>{
    const list=visible().filter(id=>id!=="new" || tab==="new");
    if(!list.includes(tab))list.push(tab);
    opened.set(list);
    if(tab==="terminal") {
      if(!d.terminalMode()){store.ensureTerminal();d.openTerminal();}
    } else {
      d.terminalMode.set(false);
      if(isSection(tab))d.tab.set(tab);
    }
    d.workspaceRequest.set({tab});

    if(list.at(-1)===tab)scroller?.scrollToEnd({animated:false});
  };
  const close=(tab:LaunchTab)=>{
    const before=visible(), remaining=before.filter(id=>id!==tab);
    if(!remaining.length){d.close();return;}
    if(current()===tab)activate(remaining[Math.min(before.indexOf(tab),remaining.length-1)]);
    opened.set(remaining);
    if(tab==="files")filename.set("");
    if(tab==="browser"){siteTitle.set("");url.set("");}
  };
  const browse=(dest:string)=>{url.set(dest);siteTitle.set("");activate("browser");};
  return <View style={{flex:1,minHeight:0,minWidth:0,backgroundColor:colors.background}}>
    <View style={{...row,height:48,paddingLeft:8,paddingRight:d.wide()?panelKeyInset:8,gap:4,borderBottomWidth:.5,borderBottomColor:colors.line}}>
      <Scroll horizontal ref={scroller} scrollbar={false} style={{flexShrink:1,minWidth:0}} contentStyle={{alignItems:"center"}}>
        <Tabs accessibilityLabel={t("工作区标签","Workspace tabs")} style={{...row,gap:3}}>
          <Each of={visible()} key={tab=>tab}>{tab=>
            <Tab testID={`detail-tab-${tab()}`} selected={tab()===current()} accessibilityLabel={label(tab())}
              onMouseEnter={()=>hovering.set(tab())} onMouseLeave={()=>hovering.set(null)} onPress={()=>activate(tab())}
              selectedStyle={{backgroundColor:alpha(colors.text,.095)}} hoverStyle={{backgroundColor:alpha(colors.text,.055)}}
              style={{...row,gap:5,height:30,borderRadius:15,paddingHorizontal:9,maxWidth:188}}>
              <If when={tab()==="files" && filename()} else={<Icon name={tabs[tab()][0]} size={15} tint={tab()===current()?colors.text:colors.muted} />}><FileGlyph path={filename()} /></If>
              <Text style={{color:tab()===current()?colors.text:colors.muted,fontSize:13,fontWeight:"500",numberOfLines:1,flexShrink:1}}>{label(tab())}</Text>
              <If when={hovering()===tab()}><Tool compact name="close" label={t("关闭标签页","Close tab")} onPress={()=>close(tab())} /></If>
            </Tab>
          }</Each>
        </Tabs>
      </Scroll>
      <Tool testID="workspace-new-tab" name="plus" label={t("新标签页","New tab")} onPress={()=>activate("new")} />
      <View style={{flex:1}} />
      <If when={d.wide()} else={<Tool name="close" label={t("关闭","Close")} onPress={d.close} />}>
        <Tool name={d.maximized()?"dock":"external"} label={d.maximized()?t("还原","Restore"):t("展开工作区","Expand workspace")} onPress={()=>d.maximized.set(!d.maximized())} />
      </If>
    </View>
    <If when={current()==="new"}><Launcher model={p.model} open={activate} browse={browse} /></If>
    <If when={visible().includes("changes")}>
      <View style={{flex:1,display:current()==="changes"?"flex":"none"}}>
        <Review model={p.model} active={current()==="changes"} onQuote={()=>{d.maximized.set(false);if(!d.wide())d.close();}} />
      </View>
    </If>
    <If when={current()==="terminal"}><TerminalPane embedded store={store} back={()=>close("terminal")} /></If>
    <If when={visible().includes("browser")}><View style={{flex:1,display:current()==="browser"?"flex":"none"}}>
      <BrowserTab model={p.model} url={url()} title={v=>siteTitle.set(v)} />
    </View></If>
    <If when={visible().includes("side")}><View style={{flex:1,display:current()==="side"?"flex":"none"}}><SideTab model={p.model} /></View></If>
    <If when={current()==="plugins"}><Plugins store={store} compact navigate={()=>activate("new")} /></If>
    <If when={visible().includes("files")}><View style={{flex:1,display:current()==="files"?"flex":"none"}}>
      <Files model={p.model} active={current()==="files"} title={v=>filename.set(v)} onQuote={()=>{d.maximized.set(false);if(!d.wide())d.close();}} />
    </View></If>
    <If when={isSection(current()) && current()!=="changes" && current()!=="files"}>
      <Scroll style={{flex:1}} contentStyle={{padding:16,gap:14}}>
        <If when={current()==="trajectory"}><Trajectory model={p.model} showPrompt={p.showPrompt} /></If>
        <If when={current()==="progress"}><Progress model={p.model} /></If>
        <If when={current()==="context"}><Context model={p.model} /></If>
        <If when={current()==="subagents"}><Subagents model={p.model} /></If>
        <If when={current()==="jobs"}><Jobs model={p.model} /></If>
      </Scroll>
    </If>
  </View>;
}
