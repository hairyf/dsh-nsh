import { UpdateAction } from "./app-update";
import { glass, ModelTrigger } from "../ui/conversation-trigger";
import { Button as BaseButton } from "nsh/base";
import {getActiveAppPlugins} from "../../../plugins/adapt/app";
import { platform, reduceMotion, safeArea, Text, View, type JSX, type ViewRef, windowSize } from "nsh";
import { titleBar } from "nsh/desktop";
import { alpha, colors, CommandKeys, focusRing, Icon, Press, pressFade, pressTransition, sheetPanel, Tip, type IconName } from "../../components/gallery-ui";
import type { DshStore } from "../../shared/app-store";
import { chrome } from "../config/layout";
import { searchWidth } from "../utils/geometry";

export function sidebarSheetStyle() {
  const { width } = windowSize();
  return { ...sheetPanel("left"), backgroundColor: colors.sidebar, paddingHorizontal: 0,
    width: Math.min(platform.desktop ? width - 44 : width * 0.85, 340) };
}

export function CompactTitleBar(props: { zh: boolean; disabled?: boolean; onOpen?: () => void }) {
  return <View testID="desktop-title-drag" desktop={{ windowDrag: true }} style={{ height: titleBar().height || chrome.titleHeight,
    backgroundColor: colors.background, justifyContent: "center", alignItems: "flex-start", paddingLeft: titleBar().left + 10 }}>
    <If when={!!props.onOpen}>
      <BaseButton disabled={props.disabled} testID="chat-open-drawer" accessibilityLabel={props.zh ? "对话" : "Chats"} onPress={props.onOpen}
        style={{ width: 36, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center" }}
        hoverStyle={{ backgroundColor: colors.sidebarSelected }}><Icon name="sidebar" size={18} tint={colors.text} /></BaseButton>
    </If>
      <UpdateAction zh={props.zh} disabled={props.disabled} />
  </View>;
}

export function TitleBar(props:{disabled?:boolean; onFold:()=>void; onSearch:()=>void; zh:boolean; rail:boolean; settings?:boolean}) {
  const search=()=>props.settings ? (props.zh?"搜索设置":"Search settings") : (props.zh?"搜索对话":"Search chats");
  return <View desktop={{windowDrag:true}} style={{height:titleBar().height || chrome.titleHeight, justifyContent:"center",alignItems:"center",backgroundColor:colors.sidebar}}>
    <BaseButton disabled={props.disabled} testID="desktop-fold" accessibilityLabel={props.zh?"切换侧栏":"Toggle sidebar"} onPress={props.onFold}
      style={{position:"absolute", left:titleBar().left+(props.rail?(chrome.sidebar.rail-36)/2:10),width:36,height:30,borderRadius:8,alignItems:"center",justifyContent:"center"}}
      hoverStyle={{backgroundColor:colors.sidebarSelected}}><Icon name="sidebar" size={18} tint={colors.text}/></BaseButton>
    <BaseButton disabled={props.disabled} accessibilityLabel={search()} testID="desktop-title-search" onPress={props.onSearch}
      style={{height:28,width:searchWidth(windowSize().width),paddingHorizontal:10,flexDirection:"row",alignItems:"center",gap:8,
        backgroundColor:alpha(colors.surface,.75),borderColor:alpha(colors.text,.09),borderWidth:0.5,borderRadius:8,transitionProperty:"border-color",transitionDuration:120}}
      hoverStyle={{borderColor:alpha(colors.text,.26)}}>
      <Icon name="search" size={15} tint={colors.muted}/>
      <Text style={{flex:1,fontSize:12,color:colors.muted}}>{search()}</Text>
      <CommandKeys label={platform.os==="macos"?"⌘ K":"Ctrl K"}/>
    </BaseButton>
      <UpdateAction zh={props.zh} disabled={props.disabled} />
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
    return <BaseButton testID={props.testID} accessibilityLabel={props.label} tooltip={<Tip label={props.label} placement="bottom" />}
      onPress={props.action} hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }} activeStyle={{ backgroundColor: alpha(colors.text, 0.085) }}
      focusVisibleStyle={focusRing()}
      style={{ width: keySize, height: keySize, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: "transparent",
        ...(reduceMotion() ? {} : pressTransition("background-color")) }}>
      <KeyIcon name={props.icon}/>
    </BaseButton>;
  }
  return <Press testID={props.testID} onPress={()=>props.action?.()} accessibilityLabel={props.label} style={{...glass(),width:44,height:44,alignItems:"center",justifyContent:"center"}}>
    <KeyIcon name={props.icon}/>
  </Press>;
}

// One stationary control serves both headers. Keep its target and keyboard
// focus in place even while the two columns are sliding beneath the pointer.
const chatTop = 12, chatHeaderHeight = 44, chatBottom = 8;
export const workspaceHeader = { height: chatTop + chatHeaderHeight + chatBottom, paddingTop: chatTop, paddingBottom: chatBottom };
const panelKeyTop = chatTop + (chatHeaderHeight - keySize) / 2;
export const panelKeyInset = 12 + keySize + 8;
export function DetailPanelKey(props: { open: boolean; zh: boolean; action: () => void; bind: (key: ViewRef) => void }) {
  const label = () => props.open ? (props.zh ? "收起工作区" : "Collapse workspace") : (props.zh ? "打开工作区" : "Open workspace");
  if (platform.desktop) {
    return <BaseButton ref={r => props.bind(r)} testID={props.open ? "panel-collapse" : "chat-panel-key"}
      accessibilityLabel={label()} expanded={props.open} tooltip={<Tip label={label()} placement="bottom" />}
      onPress={props.action} hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }} activeStyle={{ backgroundColor: alpha(colors.text, 0.085) }}
      focusVisibleStyle={focusRing()}
      style={{ position: "absolute", top: panelKeyTop, right: 12, width: keySize, height: keySize, borderRadius: 8, alignItems: "center", justifyContent: "center",
        backgroundColor: "transparent", ...(reduceMotion() ? {} : pressTransition("background-color")) }}>
      <View style={{ transform: [{ scaleX: -1 }] }}><Icon name="sidebar" size={18} tint={colors.text} /></View>
    </BaseButton>
  }
  return <BaseButton ref={r => props.bind(r)} testID={props.open ? "panel-collapse" : "chat-panel-key"}
    accessibilityLabel={label()} expanded={props.open} tooltip={<Tip label={label()} placement="bottom" />}
    onPress={props.action} hoverStyle={{ backgroundColor: colors.raised }} activeStyle={pressFade} focusVisibleStyle={focusRing()}
    style={{ ...glass(), position: "absolute", top: 12, right: 12, width: 44, height: 44, alignItems: "center", justifyContent: "center",
      ...(reduceMotion() ? {} : pressTransition("background-color")) }}>
    <View style={{ transform: [{ scaleX: -1 }] }}><Icon name="sidebar" size={20} tint={colors.text} /></View>
  </BaseButton>
}

export function ModelSelector(props: { store: DshStore; dock?: boolean }) {
  const { store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const label = () => store.currentModel()?.label || (store.activeSessionId() ? store.transcript().model : store.settings().defaultModel) || (zh() ? "模型" : "Model");
  return <ModelTrigger testID="chat-model" label={label()} dock={props.dock}
    accessibilityLabel={zh() ? "选择模型" : "Choose model"} onPress={() => store.overlay.set("model")} />;
}

export function ConversationBar(props:{overview?:JSX.Element;store:DshStore; compact:boolean;menu:()=>void;details:()=>void;showPanelKey:boolean;create:()=>void}){
  const {store}=props;
  const zh=()=>store.settings().lang==="zh-CN";
  const title=()=>store.transcript().title || (zh()?"新对话":"New chat");
  return <View testID="chat-conversation-bar" style={{flexDirection:"row",gap:8,paddingLeft:props.compact?12:20,paddingRight:props.showPanelKey?panelKeyInset:12,
    paddingTop:(platform.desktop?0:safeArea().top)+chatTop,paddingBottom:chatBottom,alignItems:"center"}}>
    <If when={props.compact && !platform.desktop}><GlassKey testID="chat-open-drawer" icon="sidebar" label={zh()?"对话":"Chats"} action={props.menu}/></If>
    {/* Leave a small share of spare space to the glyphs. A tight intrinsic box can
        round below the final glyph's advance at fractional desktop scaling. */}
    <BaseButton testID="chat-title-pill" accessibilityLabel={title()} disabled={!store.activeSessionId()} onPress={props.details} hoverStyle={{backgroundColor:colors.raised}}
      style={{...glass(),paddingHorizontal:16,minHeight:chatHeaderHeight,flexDirection:"row",alignItems:"center",flexGrow:0.01,flexShrink:1,minWidth:0,gap:5}}>
      <Each of={store.activeSessionId() ? getActiveAppPlugins(store).filter(p=>p.mountPoints.includes("app.session.header")&&p.sessionBadge):[]} key={p=>p.meta.id}>
        {p=>p().sessionBadge!({store,sessionId:store.activeSessionId()!,header:true})}
      </Each>
      <Text testID="chat-title-text" style={{fontSize:14,fontWeight:"600",color:colors.text,numberOfLines:1,
        textOverflow:"ellipsis",textAlign:"center",flexGrow:1,flexShrink:1,minWidth:0}}>{title()}</Text>
    </BaseButton>
    <View style={{flex:1}}/>
    <If when={!platform.desktop}><ModelSelector store={store} /></If>
    <If when={!!store.activeSessionId()}><GlassKey icon="plus" action={props.create} label={zh()?"新对话":"New chat"}/></If>
    {props.overview}
  </View>;
}
