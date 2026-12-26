import { cancelModal, modalEscape, modalOpen } from "../../components/native/modal-escape";
import { batch, cleanup, computed, effect, keymap, LayoutAnimation, linkedSignal, platform, reduceMotion, safeArea, signal, Storage, Text, View, windowSize } from "nsh";
import { Application, currentWindow, titleBar } from "nsh/desktop";
import { BackHandler } from "nsh/mobile";
import { ResizablePanel, ResizablePanelGroup, Sheet } from "nsh/base";
import { handleThumb } from "../../components/gallery-ui/look/workspace";
import { backdrop, colors, Icon, sheetPanel, Tip, type IconName } from "../../components/gallery-ui";
import { getSidebarPluginItems } from "../../../plugins/adapt/app";
import type { DshStore } from "../../shared/app-store";
import { chrome } from "../config/layout";
import { PageHost, SettingsHost } from "../pages";
import { Directory } from "../pages/directory";
import { Chat } from "../pages/chat";
import { StartupRecovery } from "../pages/startup-recovery";
import { Onboarding } from "../pages/onboarding";
import type { AppPage } from "../types/navigation";
import { MobileHostSheet } from "../features/sessions/mobile-host-bar";
import { SessionsDrawer } from "../features/sessions/sessions-drawer";
import { createSchedulesState } from "../features/sessions/schedules-state";
import { SettingsSidebar, type SettingsSection } from "../features/sessions/settings-sidebar";
import { createWorkspaceCreator } from "../features/sessions/workspace-creator-state";
import { WorkspaceCreatorModal } from "../features/sessions/workspace-creator-modal";
import { Palette } from "../ui/palette";
import { SessionSearch } from "../features/sessions/session-search";
import { sidebarWidth } from "../utils/geometry";
import { createMobileConnection } from "../utils/mobile-connection";
import { listenForSessionNotifications } from "../utils/session-notifications";
import { TitleBar } from "./chrome";
import { commandTabs, createDetailLayout } from "./detail-layout";

export function Shell(props:{store:DshStore}){
  if (platform.desktop) {
    currentWindow().set({
      title: "DeepSeek Harness",
      titleBar: { style: "hidden", height: chrome.titleHeight },
      minSize: chrome.minWindow,
    });
  }
  const store=props.store;
  const mobileConnection=createMobileConnection(store);
  const schedulesState=createSchedulesState();
  const recovering=computed(()=>platform.desktop ? !!store.startupFailure() : !!mobileConnection.resumeFailure());
  const page=signal<AppPage>("chats");
  const lastAppPage=signal<AppPage>("chats");
  const selected=signal<SettingsSection | null>(null);
  const settingsSection=():SettingsSection=>selected() ?? "display";
  const directory=()=>page()==="settings" || page()==="features";
  const workspaceOrigin=signal<"settings" | "features" | null>(null);
  const compact=computed(()=>!platform.desktop || windowSize().width<840 || windowSize().height<480);
  const desktopSettings=computed(()=>!compact() && page()==="settings");
  const showDirectory=()=>directory() && !desktopSettings() && !selected();
  const zh=()=>store.settings().lang==="zh-CN";
  const folded=signal(false), search=signal(false);
  const width=signal<number>(chrome.sidebar.initial);
  const preferredWidth=()=>sidebarWidth(width(),windowSize().width);
  const chatSession=computed(()=>page()==="chats"?store.activeSessionId():null);
  const browserSession=computed(()=>{
    const id=platform.desktop && store.runtime().connected ? chatSession() : null;
    return id && !store.sessions().some(s=>s.id===id && s.archived) ? id : null;
  });
  const details=createDetailLayout(chatSession,
    ()=>folded()?chrome.sidebar.rail:preferredWidth(),browserSession);
  const forcedRail=()=>!desktopSettings()&&details.layout().rail;
  const railOnly=()=>folded()||forcedRail();
  const useDrawer=computed(()=>compact()||forcedRail());
  const drawer=linkedSignal(():boolean=>{useDrawer();return false;});
  const hostSheet=signal(false);
  const openHostSheet=()=>batch(()=>{drawer.set(false);hostSheet.set(true);});
  const actualWidth=()=>railOnly()?chrome.sidebar.rail:preferredWidth();
  let edited=false;
  const save=()=>{
    edited=true;
    void Storage.setItem("desktop.sidebar",JSON.stringify({width:width(),folded:folded()}));
  };
  void Storage.getItem("desktop.sidebar").then(raw=>{
    if(!raw||edited)return;
    const value=JSON.parse(raw);
    if(Number.isFinite(value.width)) width.set(value.width);
    folded.set(value.folded===true);
  });
  const fold=()=>{
    if(useDrawer()){drawer.update(v=>!v);return;}
    if(!reduceMotion()) LayoutAnimation.configureNext({
      duration:210, update:{type:"easeInEaseOut"},
      create:{type:"easeOut",property:"opacity",duration:160},
      delete:{type:"easeIn",property:"opacity",duration:110},
    });
    folded.update(v=>!v);
    save();
  };
  const exitSettings=()=>batch(()=>{page.set(lastAppPage());selected.set(null);workspaceOrigin.set(null);});
  const navigate=(to:AppPage)=>batch(()=>{
    if(to==="settings" || to==="features"){
      if(!directory() && !workspaceOrigin())lastAppPage.set(page());
      selected.set(null);
    }
    workspaceOrigin.set(null);
    if(to==="terminal"&&!compact()){
      page.set("chats");drawer.set(false);store.overlay.set(null);search.set(false);
      store.ensureTerminal();
      details.openTerminal();
      return;
    }
    page.set(to);drawer.set(false);store.overlay.set(null);search.set(false);details.dismiss();
    if(to==="terminal")store.ensureTerminal();
  });
  const fromSettings=(to:AppPage)=>{
    if(to==="providers" || to==="mcp"){selected.set(to);return;}
    const origin=page();
    navigate(to);
    if(compact() && (origin==="settings" || origin==="features") && (to==="files" || to==="git" || to==="terminal"))workspaceOrigin.set(origin);
  };
  const chatWindow = platform.desktop ? currentWindow() : null;
  const isViewingSession = (id: string) => {
    if (!chatWindow || page() !== "chats" || store.activeSessionId() !== id) return false;
    const state = chatWindow.state();
    return !!state?.focused && state.visible && !state.minimized;
  };
  const openSession=(id:string)=>{
    if(!store.engineReady())return;
    store.selectSession(id);
    navigate("chats");
  };
  cleanup(listenForSessionNotifications(store, openSession, isViewingSession));
  modalEscape(drawer,()=>drawer.set(false));
  const back=()=>{
    if(modalOpen()){cancelModal();return;}
    const origin=workspaceOrigin();
    if(origin)navigate(origin);
    else if(directory() && !desktopSettings() && selected())selected.set(null);
    else if(directory())exitSettings();
    else if(details.shown())details.close();
    else if(page()!=="chats")navigate("chats");
  };
  const backToDirectory=()=>!!workspaceOrigin() || (directory() && !!selected());
  const backLabel=()=>backToDirectory() ? (zh()?"返回设置":"Back to settings") : (zh()?"返回应用":"Back to app");
  effect(()=>{
    if(recovering() || mobileConnection.needsOnboarding() || platform.os!=="android" || !compact() || page()==="chats" || drawer() || store.overlay() || search())return;
    return BackHandler.on("press",()=>{back();return true;});
  });
  const create=()=>{store.newDraft(store.transcript().cwd ?? undefined);navigate("chats");};

  const startChat=(prompt?:string)=>{store.newDraft(store.transcript().cwd ?? undefined);if(prompt)store.draft.set(prompt);navigate("chats");};
  const workspaceCreator=createWorkspaceCreator(store,ws=>{store.newDraft(ws.path,ws.id);navigate("chats");});
  const openSearch=()=>{store.overlay.set(null);search.set(true);};
  const openCommand=(cmd:string,arg?:string)=>{
    const routes:Record<string,AppPage>={chat:"chats",terminal:"terminal",devices:"devices",connect:"devices",plugin:"plugins",plugins:"plugins",mcp:"mcp",schedule:"schedules",schedules:"schedules",provider:"providers",settings:"settings",features:"features",files:"files",git:"git",supermesh:"plugin:supermesh"};
    if(cmd==="exit")Application.quit();
    else if((cmd==="side" || cmd==="btw") && platform.desktop)details.openWorkspace("side",arg);
    else if(commandTabs[cmd]||cmd==="panel"){
      if(!store.activeSessionId())store.showNotice(`/${cmd}`,zh()?"请先打开对话":"Open a conversation first","warning");
      else if(cmd==="panel")details.toggle();
      else details.open(commandTabs[cmd]);
    } else if(routes[cmd]) navigate(routes[cmd]);
    else if(cmd==="continue"||cmd==="resume")openSearch();
    else store.showNotice(`/${cmd}`,zh()?"此命令在当前页面不可用":"Command unavailable on this page","warning");
  };
  effect(()=>{
    if(recovering()||search()||store.overlay()||drawer()||details.terminalMode()||page()==="terminal")return;
    const shortcut=store.settings().shortcuts;
    const bindings:Record<string,()=>void> = {[shortcut.search||"mod+k"]:openSearch,[shortcut.newChat||"mod+n"]:create,
      [shortcut.sidebar||"mod+b"]:fold,[shortcut.settings||"mod+,"]:()=>navigate("settings"),
      "mod+1":()=>navigate("chats"),"mod+2":()=>navigate("devices"),
      "mod+4":()=>navigate("features"),"mod+/":()=>store.overlay.set("help"),
    };
    const guarded:Record<string,()=>void> = {};
    for(const [key,action] of Object.entries(bindings)) guarded[key]=()=>{if(!modalOpen())action();};
    return keymap.bind({...guarded,escape:back},{when:"always"});
  });
  effect(()=>{
    const item=store.notice();if(!item)return;
    const t=setTimeout(()=>{if(store.notice()===item)store.notice.set(null);},item.level==="error"?7000:3500);
    return ()=>clearTimeout(t);
  });
  store.management.observe(store,()=>store.runtime().connected ? "plugins" : null);
  const rail:{id:AppPage;icon:IconName;label:()=>string;action?:()=>void}[]=[
    {id:"chats",icon:"plus",label:()=>zh()?"新建会话":"New chat",action:create},
    {id:"schedules",icon:"clock",label:()=>zh()?"定时任务":"Schedules"},
    {id:"plugins",icon:"puzzle",label:()=>zh()?"插件":"Plugins"},
    {id:"devices",icon:"system",label:()=>zh()?"设备":"Devices"},
    {id:"settings",icon:"sliders",label:()=>zh()?"设置":"Settings"},
  ];
  return <If when={platform.desktop || mobileConnection.ready()} else={
    <View testID="app-root" style={{flex:1,backgroundColor:colors.background,alignItems:"center",justifyContent:"center"}}>
      <If when={mobileConnection.busy()}><Text style={{fontSize:15,color:colors.muted}}>{zh()?"正在连接远程设备…":"Connecting to remote device…"}</Text></If>
    </View>
  }>
    <If when={!recovering()} else={<StartupRecovery store={store} connection={mobileConnection} />}>
    <If when={!mobileConnection.needsOnboarding()} else={
      <Onboarding store={store} connection={mobileConnection} onDone={target=>navigate(target)} />
    }>
    <View testID="app-root" onLayout={details.onLayout} style={{flex:1,backgroundColor:compact()?colors.background:colors.sidebar}}>
    <If when={!compact()} else={
      <If when={platform.desktop}>
        <View testID="desktop-title-drag" desktop={{ windowDrag: true }} style={{ height: titleBar().height || chrome.titleHeight, backgroundColor: colors.background, justifyContent:"center", alignItems:"flex-start", paddingLeft:titleBar().left+10 }}>
          <If when={page()==="chats"}>
            <View role="button" testID="chat-open-drawer" accessibilityLabel={zh()?"对话":"Chats"} onPress={fold}
              style={{width:36,height:30,borderRadius:8,alignItems:"center",justifyContent:"center"}}
              hoverStyle={{backgroundColor:colors.sidebarSelected}}><Icon name="sidebar" size={18} tint={colors.text}/></View>
          </If>
        </View>
      </If>
    }><TitleBar zh={zh()} rail={railOnly()} onFold={fold} onSearch={openSearch}/></If>
    <View style={{flex:1,minHeight:0,overflow:"hidden"}}>
    <ResizablePanelGroup axis="horizontal" handleClass="h-full w-1 bg-transparent" handleThumbClass={handleThumb} handleAccessibilityLabel={zh()?"调整侧栏宽度":"Resize the sidebar"}>
      <ResizablePanel visible={!compact()} size={actualWidth()} minSize={railOnly()?chrome.sidebar.rail:chrome.sidebar.min} maxSize={railOnly()?chrome.sidebar.rail:chrome.sidebar.max}
        onResize={({size})=>{if(!railOnly()&&!compact()){width.set(sidebarWidth(size,windowSize().width));save();}}}>
        <View style={{flex:1,backgroundColor:colors.sidebar,overflow:"hidden"}}>
          <If when={railOnly()&&!desktopSettings()} else={
            <If when={desktopSettings()} else={<SessionsDrawer store={store} activePage={page} onNavigate={navigate} mobileConnection={mobileConnection} onOpenHostSheet={openHostSheet} workspaceCreator={workspaceCreator}/>}>
              <SettingsSidebar store={store} collapsed={folded()} section={settingsSection} onSelect={s=>selected.set(s)} onBack={exitSettings}/>
            </If>
          }>
            <View style={{flex:1,alignItems:"center",paddingTop:6,paddingBottom:8}}>
              <View style={{alignItems:"center",gap:4}}>
                <Each of={rail.slice(0,3)} key={r=>r.id}>{r=>{
                  const selected=()=>r().id==="chats"?page()==="chats"&&!store.activeSessionId():page()===r().id;
                  return <View role="button" testID={`app-nav-${r().id}`} accessibilityLabel={r().label()}
                    tooltip={<Tip label={r().label()} placement="right"/>} accessibilityState={{selected:selected()}}
                    onPress={()=>r().action?r().action!():navigate(r().id)}
                    style={{width:42,height:40,borderRadius:12,alignItems:"center",justifyContent:"center",backgroundColor:selected()?colors.sidebarSelected:"transparent"}}
                    hoverStyle={{backgroundColor:colors.sidebarSelected}}><Icon name={r().icon} tint={colors.text} size={19}/></View>;
                }}</Each>
                <Each of={getSidebarPluginItems(store,(z,e)=>zh()?z:e)} key={item=>item.id}>{item=>{
                  const selected=()=>page()===item().page;
                  return <View role="button" testID={`app-nav-plugin-${item().id}`} accessibilityLabel={item().label}
                    tooltip={<Tip label={item().label} placement="right"/>} accessibilityState={{selected:selected()}}
                    onPress={()=>navigate(item().page)}
                    style={{width:42,height:40,borderRadius:12,alignItems:"center",justifyContent:"center",backgroundColor:selected()?colors.sidebarSelected:"transparent"}}
                    hoverStyle={{backgroundColor:colors.sidebarSelected}}><Icon name={item().icon} tint={colors.text} size={19}/></View>;
                }}</Each>
              </View>
              <View style={{flex:1}}/>
              <View style={{alignItems:"center",gap:4}}>
                <Each of={rail.slice(3)} key={r=>r.id}>{r=><View role="button" testID={`app-nav-${r().id}`} accessibilityLabel={r().label()}
                  tooltip={<Tip label={r().label()} placement="right"/>} accessibilityState={{selected:page()===r().id}} onPress={()=>navigate(r().id)}
                  style={{width:42,height:40,borderRadius:12,alignItems:"center",justifyContent:"center",backgroundColor:page()===r().id?colors.sidebarSelected:"transparent"}}
                  hoverStyle={{backgroundColor:colors.sidebarSelected}}><Icon name={r().icon} tint={colors.text} size={19}/></View>}</Each>
              </View>
            </View>
          </If>
        </View>
      </ResizablePanel>
      <ResizablePanel minSize={compact()?0:320}>
       <View testID="app-main-surface" style={{flex:1,minWidth:0,overflow:"hidden",backgroundColor:colors.background,
         borderTopLeftRadius:compact()?0:16,borderCurve:"continuous"}}>
        <If when={compact() && page()!=="chats" && page()!=="terminal"}>
          <View style={{paddingTop:safeArea().top, paddingLeft:8, flexShrink:0}}>
            <View testID="compact-page-back" role="button" accessibilityLabel={backLabel()} onPress={back}
              style={{height:44,alignSelf:"flex-start",flexDirection:"row",alignItems:"center",gap:6,paddingHorizontal:8,borderRadius:8}}
              hoverStyle={{backgroundColor:colors.raised}}>
              <Icon name="back" size={18} tint={colors.text}/><Text style={{fontSize:14,color:colors.text}}>{backLabel()}</Text>
            </View>
          </View>
        </If>
        <If when={directory()} else={
          <If when={page()==="chats"} else={<PageHost page={page} store={store} compact={compact()} navigate={navigate} back={back} mobileConnection={mobileConnection} schedulesState={schedulesState} openSession={openSession} startChat={startChat}/>}>
            <Chat store={store} compact={compact()} menu={()=>drawer.set(true)} create={create} onOpenPage={openCommand}
              details={details} mobileConnection={mobileConnection}/>
          </If>
        }>
          <If when={showDirectory()} else={<SettingsHost section={settingsSection} store={store} compact={compact()} navigate={fromSettings}/>}>
            <Directory store={store} compact={compact()} features={page()==="features"} navigate={fromSettings} select={s=>selected.set(s)}/>
          </If>
        </If>
       </View>
      </ResizablePanel>
    </ResizablePanelGroup>
    </View>
    <If when={useDrawer()}>
      <Sheet side="left" open={drawer()} onOpenChange={({open})=>drawer.set(open)} backdropStyle={backdrop()}
        popupStyle={{...sheetPanel("left"),backgroundColor:colors.sidebar,paddingHorizontal:0,width:Math.min(windowSize().width-44,340)}}>
        <SessionsDrawer store={store} activePage={page} onNavigate={navigate} mobileConnection={mobileConnection} onOpenHostSheet={openHostSheet} workspaceCreator={workspaceCreator}/>
      </Sheet>
    </If>
    <If when={!platform.desktop}>
      <MobileHostSheet open={hostSheet} onClose={()=>hostSheet.set(false)} store={store} connection={mobileConnection} onNavigate={navigate}/>
    </If>
    <SessionSearch store={store} open={search()} close={()=>search.set(false)} navigate={navigate}/>
    <Palette store={store} close={()=>store.overlay.set(null)}/>
    <If when={workspaceCreator.open()}><WorkspaceCreatorModal creator={workspaceCreator}/></If>
    <If when={!!store.notice()}><View onPress={()=>store.notice.set(null)} style={{position:"absolute",bottom:88,alignSelf:"center",maxWidth:"90%",backgroundColor:colors.text,paddingHorizontal:16,paddingVertical:10,borderRadius:12}}>
      <Text style={{fontSize:13,color:colors.background,numberOfLines:4}}>{store.notice()?.detail}</Text>
    </View></If>
  </View>
  </If>
  </If>
  </If>;
}
