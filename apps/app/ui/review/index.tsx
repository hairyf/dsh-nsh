import { computed, effect, keymap, List, type ListRef, Scroll, signal, Text, View } from "nsh";
import { Button as NativeButton, ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { alpha, Button, colors, Icon, Spinner } from "../../../../components/gallery-ui";
import { handleThumb } from "../../../../components/gallery-ui/look/workspace";
import { modalEscape, modalOpen } from "../../../../components/native/modal-escape";
import { Empty, note, type DetailData } from "../detail/parts";
import { Tool } from "../sidebar/controls";
import { CommitDialog } from "./commit";
import { Diff } from "./diff";
import { Filename, minus, plus, ReviewToolbar, row, Stats } from "./parts";
import { FindBar, reviewSearch } from "./search";
import { createReview, type ReviewState } from "./state";
import type { ReviewFile } from "./types";

function Navigator(p:{state:ReviewState;go:(path:string)=>void;selected:string}) {
  const s=p.state,t=s.t;
  const groups=computed(()=>s.isSession() ? [{key:"session",label:t("本次会话","This session"),files:s.files()}] : [
    {key:"staged",label:t("已暂存的改动","Staged changes"),files:s.files().filter(f=>f.staged)},
    {key:"unstaged",label:t("改动","Changes"),files:s.files().filter(f=>f.unstaged)},
  ].filter(group=>s.scope()==="all" || s.scope()===group.key));
  return <Scroll style={{flex:1,backgroundColor:colors.background,borderLeftWidth:.5,borderLeftColor:colors.line}} contentStyle={{padding:8,gap:12}}>
    <Each of={groups()} key={g=>g.key}>{group=><View style={{gap:2}}>
      <Text style={{...note(),padding:6}}>{`${group().label}  ${group().files.length}`}</Text>
      <If when={!group().files.length}><Text style={{...note(),paddingLeft:6}}>{t("没有文件改动","No file changes")}</Text></If>
      <List viewport="parent" each={group().files} keyExtractor={f=>f.path} estimatedItemSize={32}>{file=>
        <View style={{...row,gap:2,borderRadius:6,backgroundColor:p.selected===file().path?alpha(colors.text,.075):"transparent"}}>
          <NativeButton onPress={()=>p.go(file().path)} accessibilityLabel={file().path} style={{...row,flex:1,minWidth:0,height:32,paddingHorizontal:5,borderRadius:5}}
            hoverStyle={{backgroundColor:alpha(colors.text,.06)}}>
            <Filename path={file().path} />
            <Text style={{fontSize:12,fontWeight:"600",color:file().status==="D"?minus():file().status==="M"?"#d89c34":plus()}}>{file().status.slice(0,1).toUpperCase()}</Text>
          </NativeButton>
          <If when={!s.isSession() && !s.busy()}>
            <Tool compact name={group().key==="staged"?"minus":"plus"} label={group().key==="staged"?t("取消暂存","Unstage"):t("暂存","Stage")}
              onPress={()=>void s.stage(file().path,group().key!=="staged")} />
          </If>
        </View>
      }</List>
    </View>}</Each>
  </Scroll>;
}

export function Review(p:{model:DetailData;onQuote:()=>void;active?:boolean;state?:ReviewState}) {
  const {store,t}=p.model;
  const s=p.state ?? createReview(store,t);
  const width=signal(0), navWidth=signal(244), customNav=signal<boolean|null>(null), selected=signal("");
  const narrow=()=>width()<680;
  const tree=()=>customNav() ?? !narrow();
  let list:ListRef|undefined;
  const go=(path:string)=>{
    const index=s.files().findIndex(f=>f.path===path);
    if(index<0)return;
    selected.set(path);
    s.toggle(path,true);
    if(narrow())customNav.set(false);
    list?.scrollToIndex({index,viewPosition:0,animated:false});
  };
  let running=store.transcript().running;
  effect(()=>{
    const next=store.transcript().running;
    const ended=running && !next;
    running=next;
    if(ended){
      const timer=setTimeout(()=>{if(!s.busy() && !s.preparation())void s.load();},0);
      return ()=>clearTimeout(timer);
    }
  });
  const find=reviewSearch(s,go,()=>p.active!==false);
  const findOpen=()=>find.open.set(!find.open());
  modalEscape(()=>p.active!==false && find.open(),()=>find.open.set(false),true);
  effect(()=>{
    if(p.active===false || s.preparation())return;
    return keymap.bind({"mod+f":()=>{if(!modalOpen() || find.open())find.open.set(true);}}, {when:"always"});
  });
  const quote=(text:string)=>{
    store.quotedText.update(previous=>[previous,text].filter(Boolean).join("\n\n"));
    p.onQuote();
  };
  const notes=computed(()=>Array.from(s.comments()).flatMap(([key,items])=>items.map(item=>
    `${key.slice(key.indexOf(":")+1)}:${item.line} (${item.side})\n${item.code}\n${item.text}`)));
  const reveal=(file:ReviewFile,y:number)=>{
    if(find.current()?.path!==file.path)return;
    const index=s.files().indexOf(file);
    if(index>=0)list?.scrollToIndex({index,viewPosition:0,viewOffset:-Math.max(0,y-40),animated:false});
  };
  return <View testID="review-pane" style={{flex:1,minHeight:0,minWidth:0}} onLayout={e=>width.set(e.bounds.size.width)}>
    <ReviewToolbar state={s} searching={find.open()} find={findOpen} tree={tree()} toggleTree={()=>customNav.set(!tree())} />
    <If when={find.open()}><FindBar state={s} search={find} /></If>
    <If when={s.busy() || s.error() || s.notice() || notes().length>0}>
      <View style={{...row,paddingHorizontal:12,paddingVertical:6,flexWrap:"wrap"}}>
        <If when={s.busy()}><Spinner size={14} tint={colors.muted} /></If>
        <Text style={{...note(),flex:1,userSelect:"text",numberOfLines:4}}>{s.busy()?t("正在处理…","Working…"):s.error() || s.notice()}</Text>
        <If when={!!s.error() && !s.busy()}><Button variant="secondary" size="small" label={t("重试","Retry")} onPress={()=>void s.load(s.isSession()?"all":s.scope())} /></If>
        <If when={notes().length>0}><Button size="small" variant="secondary" icon="chat" label={t(`引用 ${notes().length} 条批注`,`Quote ${notes().length} comments`)} onPress={()=>quote(notes().join("\n\n"))} /></If>
      </View>
    </If>
    <View style={{flex:1,minWidth:0,minHeight:0}}>
      <ResizablePanelGroup axis="horizontal" handleClass="h-full w-1 bg-transparent" handleThumbClass={handleThumb} handleAccessibilityLabel={t("调整文件列表宽度","Resize file list")}>
        <ResizablePanel minSize={0}>
          <List ref={r=>{list=r;}} each={s.files()} keyExtractor={file=>file.path} estimatedItemSize={36} style={{flex:1}} keyboardShouldPersistTaps="handled"
            empty={<If when={!s.busy()}><Empty icon="diff" title={s.error()?t("无法读取改动","Changes unavailable"):t("没有改动","No changes")}
              hint={s.isSession()?t("仅显示会话记录中的编辑，终端改动请查看「未提交」。","For shell edits, switch to Uncommitted."):s.snapshot()?.branch} /></If>}>
            {file=>{
              const path=()=>file().path;
              const expanded=()=>s.expanded().has(path());
              return <View style={{minWidth:0}}>
                <NativeButton onPress={()=>{selected.set(path());s.toggle(path());}} accessibilityLabel={path()} style={{...row,height:35,paddingHorizontal:11,
                  borderBottomWidth:.5,borderBottomColor:colors.line,backgroundColor:alpha(colors.text,selected()===path() ? .065 : .025)}} hoverStyle={{backgroundColor:alpha(colors.text,.085)}}>
                  <Filename path={path()} />
                  <If when={s.notes(path()).length}><Text style={note()}>{`● ${s.notes(path()).length}`}</Text></If>
                  <Stats added={file().added} removed={file().removed} />
                  <Icon name={expanded()?"chevron-down":"chevron"} size={13} tint={colors.muted} />
                </NativeButton>
                <If when={expanded()}>
                  <Diff enabled={p.active!==false && !s.preparation()} file={file()} t={t} split={s.split()} query={find.query()} match={find.current()?.path===path()?find.current()!.local:-1}
                    comments={s.notes(path())} onComments={next=>s.annotate(path(),next)} onQuote={quote} reveal={y=>reveal(file(),y)}
                    loadContext={(start,end)=>s.context(path(),start,end)} />
                </If>
              </View>;
            }}
          </List>
        </ResizablePanel>
        <ResizablePanel visible={tree() && !narrow()} minSize={185} maxSize={Math.max(185,width()*.48)} size={Math.min(navWidth(),Math.max(185,width()*.42))} onResize={e=>navWidth.set(e.size)}>
          <If when={tree() && !narrow()}><Navigator state={s} go={go} selected={selected()} /></If>
        </ResizablePanel>
      </ResizablePanelGroup>
      <If when={tree() && narrow()}>
        <View style={{position:"absolute",top:0,bottom:0,left:0,right:0,backgroundColor:colors.background}}><Navigator state={s} go={go} selected={selected()} /></View>
      </If>
    </View>
    <If when={s.preparation()}><CommitDialog state={s} /></If>
  </View>;
}
