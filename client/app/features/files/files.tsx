import { cleanup, computed, Scroll, type ScrollRef, signal, Text, View } from "nsh";
import { Button, ResizablePanel, ResizablePanelGroup, Toolbar } from "nsh/base";
import { alpha, colors, Icon, Spinner } from "../../../components/gallery-ui";
import { handleThumb } from "../../../components/gallery-ui/look/workspace";
import { Tool } from "../sessions/controls";
import { FileGlyph, FileTree } from "./file-tree";
import { CodePreview } from "./code-preview";
import { Empty, note, row, type DetailData } from "../workspace/parts";

type Props = { model:DetailData; active?:boolean; title?:(name:string)=>void; onQuote?:()=>void };
type Preview = {path:string;content:string;truncated?:boolean;binary?:boolean};

export function Files(p:Props) {
  const {store,t}=p.model;
  const root=()=>store.transcript().cwd;
  const rootName=()=>root()?.split(/[\\/]/).filter(Boolean).at(-1) || t("工作区","Workspace");
  const file=signal<Preview|null>(null), directory=signal(""), selected=signal("");
  const loading=signal(false),error=signal("");
  const width=signal(0), treeSize=signal(240), requested=signal<boolean|null>(null);
  const narrow=()=>width()<640;
  const showTree=()=>!selected() || (requested() ?? !narrow());
  const path=computed(()=>[rootName(),...(selected() || directory()).split("/").filter(Boolean)]);
  let disposed=false,serial=0,crumbs:ScrollRef|undefined;
  cleanup(()=>{disposed=true;serial++;});
  const open=async(name:string)=>{
    const key=++serial;
    loading.set(true); error.set("");file.set(null);selected.set(name);
    directory.set(name.split("/").slice(0,-1).join("/"));
    if(narrow())requested.set(false);
    p.title?.(name);
    try {
      const result=await store.requestAsync<Preview>("files/read",{cwd:root(),path:name});
      if(!disposed && key===serial) file.set(result);
    } catch(e){if(!disposed && key===serial)error.set(String(e));}
    finally{if(!disposed && key===serial)loading.set(false);}
  };
  const navigate=(index:number)=>{
    if(selected() && index===path().length-1)return;
    serial++; directory.set(path().slice(1,index+1).join("/"));
    requested.set(true); file.set(null);selected.set("");loading.set(false);error.set("");p.title?.("");
  };
  const quote=(text:string)=>{
    store.quotedText.update(prev=>[prev,text].filter(Boolean).join("\n\n"));
    p.onQuote?.();
  };
  return <If when={root()} else={<Empty icon="folder" title={t("此对话没有工作目录","No working directory")} />}>
    <View testID="detail-files" style={{flex:1,minWidth:0,minHeight:0}} onLayout={e=>width.set(e.bounds.size.width)}>
      <Toolbar style={{...row,gap:4,height:40,paddingHorizontal:8,borderBottomWidth:.5,borderBottomColor:colors.line}}>
        <If when={!!selected() && narrow()}><Tool compact name="back" label={t("返回文件树","Back to tree")} onPress={()=>navigate(path().length-2)} /></If>
        <Scroll horizontal ref={crumbs} testID="detail-file-path" scrollbar={false} style={{flex:1,minWidth:0}}>
          <View style={{...row,gap:1}} onLayout={()=>crumbs?.scrollToEnd({animated:false})}>
            <Each of={path()} key="index">{(name,index)=>
              <View style={{...row,gap:1,flexShrink:0}}>
                <If when={index()>0}><Icon name="chevron" size={16} tint={colors.faint} /></If>
                <Button testID={`detail-crumb-${index()}`} onPress={()=>navigate(index())} style={{...row,gap:4,height:28,paddingHorizontal:4,borderRadius:5}} hoverStyle={{backgroundColor:alpha(colors.text,.07)}}>
                  <If when={!!selected() && index()===path().length-1}><FileGlyph path={selected()} /></If>
                  <Text style={{fontSize:12,color:index()===path().length-1?colors.text:colors.muted}}>{name()}</Text>
                </Button>
              </View>
            }</Each>
          </View>
        </Scroll>
        <If when={selected()}>
          <Tool compact name="undo" label={t("重新加载文件","Reload file")} onPress={()=>void open(selected())} />
          <Tool compact name="tree" selected={showTree()} label={t("文件树","File tree")} onPress={()=>requested.set(!showTree())} />
        </If>
      </Toolbar>
      <ResizablePanelGroup axis="horizontal" handleClass="h-full w-1 bg-transparent" handleThumbClass={handleThumb} handleAccessibilityLabel={t("调整文件树宽度","Resize file tree")}>
        <ResizablePanel visible={!showTree() || !narrow()} minSize={0}>
          <View style={{flex:1,minHeight:0,minWidth:0,overflow:"hidden"}}>
            <If when={loading()}><View style={{padding:16}}><Spinner size={15} tint={colors.muted} /></View></If>
            <If when={error()}><Text style={{...note(),padding:14,userSelect:"text"}}>{error()}</Text></If>
            <If when={!selected()}><Empty icon="code" title={t("选择文件以预览","Select a file to preview")} /></If>
            <If when={file()}>
              <If when={file()?.truncated}><Text style={{...note(),padding:6}}>{t("大文件，仅预览前 256 KiB。","Preview limited to the first 256 KiB.")}</Text></If>
              <If when={!file()?.binary} else={<Empty icon="file" title={t("二进制文件","Binary file")} />}>
                <CodePreview model={p.model} path={selected()} active={p.active!==false && !(narrow() && showTree())} content={file()?.content ?? ""} onQuote={quote} />
              </If>
            </If>
          </View>
        </ResizablePanel>
        <ResizablePanel visible={showTree()} minSize={narrow()?0:180} maxSize={narrow()?undefined:width()*.48}
          size={narrow()?undefined:Math.min(treeSize(),width()*.4)} onResize={e=>{if(!narrow())treeSize.set(e.size);}}>
          <View style={{flex:1,borderLeftWidth:narrow()?0:.5,borderLeftColor:colors.line,minWidth:0}}>
            <FileTree model={p.model} selected={selected()} directory={directory()} open={name=>void open(name)} />
          </View>
        </ResizablePanel>
      </ResizablePanelGroup>
    </View>
  </If>;
}
