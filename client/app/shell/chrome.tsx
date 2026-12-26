import { platform, reduceMotion, safeArea, Text, View, type JSX, type ViewRef, windowSize } from "nsh";
import { titleBar } from "nsh/desktop";
import { alpha, colors, CommandKeys, focusRing, Icon, Press, pressFade, pressTransition, Tip, type IconName } from "../../components/gallery-ui";
import type { DshStore } from "../../shared/app-store";
import { chrome } from "../config/layout";
import { searchWidth } from "../utils/geometry";

export function TitleBar(props:{onFold:()=>void; onSearch:()=>void; zh:boolean; rail:boolean}) {
  const search=()=>props.zh?"搜索对话":"Search chats";
  return <View desktop={{windowDrag:true}} style={{height:titleBar().height || chrome.titleHeight, justifyContent:"center",alignItems:"center",backgroundColor:colors.sidebar}}>
    <View testID="desktop-fold" role="button" accessibilityLabel={props.zh?"切换侧栏":"Toggle sidebar"} onPress={props.onFold}
      style={{position:"absolute", left:titleBar().left+(props.rail?(chrome.sidebar.rail-36)/2:10),width:36,height:30,borderRadius:8,alignItems:"center",justifyContent:"center"}}
      hoverStyle={{backgroundColor:colors.sidebarSelected}}><Icon name="sidebar" size={18} tint={colors.text}/></View>
    <View role="button" accessibilityLabel={search()} testID="desktop-title-search" onPress={props.onSearch}
      style={{height:28,width:searchWidth(windowSize().width),paddingHorizontal:10,flexDirection:"row",alignItems:"center",gap:8,
        backgroundColor:alpha(colors.surface,.75),borderColor:alpha(colors.text,.09),borderWidth:0.5,borderRadius:8,transitionProperty:"border-color",transitionDuration:120}}
      hoverStyle={{borderColor:alpha(colors.text,.26)}}>
      <Icon name="search" size={15} tint={colors.muted}/>
      <Text style={{flex:1,fontSize:12,color:colors.muted}}>{search()}</Text>
      <CommandKeys label={platform.os==="macos"?"⌘ K":"Ctrl K"}/>
    </View>
  </View>;
}

const keySize = platform.desktop ? 34 : 44;

function KeyIcon(props:{name:IconName | "overview"}) {
  const size = platform.desktop ? 18 : 20;
  if (props.name !== "overview") return <Icon name={props.name} tint={colors.text} size={size} />;
  return <View style={{width:size-4,height:size-4,borderWidth:1.3,borderColor:colors.text,borderRadius:2,
    justifyContent:"center",paddingHorizontal:2.3,gap:1.7}}>
    <View style={{height:1.2,backgroundColor:colors.text}}/>
    <View style={{height:1.2,backgroundColor:colors.text}}/>
    <View style={{height:1.2,width:"65%",backgroundColor:colors.text}}/>
  </View>;
}

export function GlassKey(props:{label:string;icon:IconName | "overview";action?:()=>void;testID?:string}) {
  if (platform.desktop) {
    return <View role="button" testID={props.testID} accessibilityLabel={props.label} tooltip={<Tip label={props.label} placement="bottom" />}
      onPress={props.action} hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }} activeStyle={{ backgroundColor: alpha(colors.text, 0.085) }}
      focusVisibleStyle={focusRing()}
      style={{ width: keySize, height: keySize, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: "transparent",
        ...(reduceMotion() ? {} : pressTransition("background-color")) }}>
      <KeyIcon name={props.icon}/>
    </View>;
  }
  return <Press testID={props.testID} onPress={()=>props.action?.()} accessibilityLabel={props.label} style={{...glass(),width:44,height:44,alignItems:"center",justifyContent:"center"}}>
    <KeyIcon name={props.icon}/>
  </Press>;
}

function glass(){return {backgroundColor:alpha(colors.surface,.94),borderRadius:12,borderColor:alpha(colors.text,.08),borderWidth:.5,
  boxShadow:"0 2px 8px rgba(0,0,0,0.055), 0 0.5px 2px rgba(0,0,0,0.05)",backdropFilter:"blur(20px)"};}

// One stationary control serves both headers. Keep its target and keyboard
// focus in place even while the two columns are sliding beneath the pointer.
const chatTop = 12, chatHeaderHeight = 44;
export const workspaceHeaderHeight = 48;
const panelKeyTop = (open: boolean) => open
  ? (workspaceHeaderHeight - keySize) / 2
  : chatTop + (chatHeaderHeight - keySize) / 2;
export const panelKeyInset = 12 + keySize + 8;
export function DetailPanelKey(props: { open: boolean; zh: boolean; action: () => void; bind: (key: ViewRef) => void }) {
  const label = () => props.open ? (props.zh ? "收起工作区" : "Collapse workspace") : (props.zh ? "打开工作区" : "Open workspace");
  if (platform.desktop) {
    return <View ref={r => props.bind(r)} role="button" testID={props.open ? "panel-collapse" : "chat-panel-key"}
      accessibilityLabel={label()} accessibilityState={{ expanded: props.open }} tooltip={<Tip label={label()} placement="bottom" />}
      onPress={props.action} hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }} activeStyle={{ backgroundColor: alpha(colors.text, 0.085) }}
      focusVisibleStyle={focusRing()}
      style={{ position: "absolute", top: panelKeyTop(props.open), right: 12, width: keySize, height: keySize, borderRadius: 8, alignItems: "center", justifyContent: "center",
        backgroundColor: "transparent", ...(reduceMotion() ? {} : pressTransition("background-color")) }}>
      <View style={{ transform: [{ scaleX: -1 }] }}><Icon name="sidebar" size={18} tint={colors.text} /></View>
    </View>;
  }
  return <View ref={r => props.bind(r)} role="button" testID={props.open ? "panel-collapse" : "chat-panel-key"}
    accessibilityLabel={label()} accessibilityState={{ expanded: props.open }} tooltip={<Tip label={label()} placement="bottom" />}
    onPress={props.action} hoverStyle={{ backgroundColor: colors.raised }} activeStyle={pressFade} focusVisibleStyle={focusRing()}
    style={{ ...glass(), position: "absolute", top: 12, right: 12, width: 44, height: 44, alignItems: "center", justifyContent: "center",
      ...(reduceMotion() ? {} : pressTransition("background-color")) }}>
    <View style={{ transform: [{ scaleX: -1 }] }}><Icon name="sidebar" size={20} tint={colors.text} /></View>
  </View>;
}

export function ModelSelector(props: { store: DshStore; dock?: boolean }) {
  const { store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const label = () => store.currentModel()?.label || (store.activeSessionId() ? store.transcript().model : store.settings().defaultModel) || (zh() ? "模型" : "Model");
  return <View role="button" testID="chat-model" accessibilityLabel={zh() ? "选择模型" : "Choose model"}
    onPress={() => store.overlay.set("model")} tooltip={props.dock ? <Tip label={label()} /> : undefined}
    style={{ ...glass(), height: props.dock ? 34 : 44, borderRadius: props.dock ? chrome.composerRadius : 12, borderCurve: "continuous", maxWidth: props.dock ? 250 : 118,
      flexShrink: 1, minWidth: 54, paddingHorizontal: props.dock ? 10 : 14, flexDirection: "row", alignItems: "center", gap: 6 }}
    hoverStyle={{ backgroundColor: colors.raised }}>
    <Text style={{ color: colors.text, fontSize: 13, numberOfLines: 1, flexShrink: 1 }}>{label()}</Text>
    <Icon name="chevron-down" tint={colors.muted} size={16} />
  </View>;
}

export function ConversationBar(props:{overview?:JSX.Element;store:DshStore; compact:boolean;menu:()=>void;details:()=>void;showPanelKey:boolean;create:()=>void}){
  const {store}=props;
  const zh=()=>store.settings().lang==="zh-CN";
  const chat=store.transcript;
  const title=()=>chat().title || (zh()?"新对话":"New chat");
  const status=()=>{
    if(store.starting()) return `${zh()?"正在启动":"Starting"}${store.progress()?` · ${store.progress()?.percent}%`:""}`;
    if(!store.runtime().connected) return zh()?"未连接":"Disconnected";
    if(store.syncing())return zh()?"正在同步":"Syncing";
    if(store.syncError())return zh()?"同步失败":"Sync failed";
    if(chat().approvals.length||chat().questions.length)return zh()?"等待你回应":"Awaiting response";
    if(chat().running)return chat().workingActivity || (zh()?"运行中":"Working");
    return zh()?"已连接":"Connected";
  };
  return <View style={{flexDirection:"row",gap:8,paddingLeft:props.compact?12:20,paddingRight:props.showPanelKey?panelKeyInset:12,paddingTop:(!platform.desktop?safeArea().top:0)+chatTop,paddingBottom:8,alignItems:"center"}}>
    <If when={props.compact && !platform.desktop}><GlassKey testID="chat-open-drawer" icon="sidebar" label={zh()?"对话":"Chats"} action={props.menu}/></If>
    <View role="button" testID="chat-title-pill" accessibilityLabel={title()} disabled={!store.activeSessionId()} onPress={props.details} hoverStyle={{backgroundColor:colors.raised}}
      style={{...glass(),paddingHorizontal:16,minHeight:chatHeaderHeight,justifyContent:"center",flexShrink:1,gap:1}}>
      <Text style={{fontSize:14,fontWeight:"600",color:colors.text,numberOfLines:1}}>{title()}</Text>
      <View style={{flexDirection:"row",alignItems:"center",gap:5}}>
        <View style={{width:6,height:6,borderRadius:3,backgroundColor:store.runtime().connected?colors.text:colors.faint}}/>
        <Text style={{color:colors.muted,fontSize:11,numberOfLines:1}}>{status()}</Text>
      </View>
    </View>
    <View style={{flex:1}}/>
    <If when={!platform.desktop}><ModelSelector store={store} /></If>
    <If when={!!store.activeSessionId()}><GlassKey icon="plus" action={props.create} label={zh()?"新对话":"New chat"}/></If>
    {props.overview}
  </View>;
}
