import { PathLabel } from "../../../components/native/path-label";
import { hasLineChanges } from "../../../shared/diff-counts";
import { Text, View } from "nsh";
import { Button, Menu, Toolbar, ToolbarGroup } from "nsh/base";
import {
  alpha,
  Button as GalleryButton,
  colors,
  Icon,
  isDark,
  menuPopup,
} from "../../../components/gallery-ui";
import { FileGlyph } from "../files/file-tree";
import { Action, Separator, Tool } from "../sessions/controls";
import type { ReviewState } from "./state";

export const row = {flexDirection:"row",alignItems:"center",gap:6} as const;
export const plus = () => isDark()?"#82ba65":"#267333";
export const minus = () => isDark()?"#fa666c":"#bd2434";
export function Stats(p:{added:number;removed:number}) {
  return <If when={hasLineChanges(p.added, p.removed)}>
    <View style={{...row,gap:4,flexShrink:0}}>
      <Text style={{color:plus(),fontSize:12,fontVariant:["tabular-nums"]}}>{`+${p.added}`}</Text>
      <Text style={{color:minus(),fontSize:12,fontVariant:["tabular-nums"]}}>{`−${p.removed}`}</Text>
    </View>
  </If>;
}
export function Filename(p:{path:string}) {
  return <View style={{...row,flex:1,minWidth:0}}>
    <FileGlyph path={p.path} />
    <PathLabel path={p.path} passive />
  </View>;
}
export function ReviewToolbar(p:{state:ReviewState; searching:boolean; find:()=>void; tree:boolean; toggleTree:()=>void}) {
  const { state: s } = p;
  const { scopes, t } = s;
  const all=()=>s.files().length>0 && s.files().every(f=>s.expanded().has(f.path));
  const commit=()=>t("提交","Commit");
  const scopeMenu = () => (
    <Menu {...menuPopup()} align="start" trigger={
      <Button disabled={s.busy()} accessibilityLabel={s.title(s.scope())} style={{...row,paddingHorizontal:9,height:28,borderRadius:7,backgroundColor:alpha(colors.text,.07)}}>
        <Text style={{color:colors.text,fontSize:12,fontWeight:"500"}}>{s.title(s.scope())}</Text>
        <Icon name="chevron-down" size={16} tint={colors.muted} />
      </Button>}>
      <Each of={scopes}>{v=><Action checked={s.scope()===v()} disabled={!s.cwd && v()!=="session"} label={s.title(v())} onSelect={()=>void s.load(v(),s.ignore(),true)} />}</Each>
    </Menu>
  );
  const actions = () => (
    <ToolbarGroup style={{ ...row, gap: 2, flexShrink: 0 }}>
      <If when={s.localGit()}>
        <View style={{...row,gap:0,borderRadius:18,overflow:"hidden",backgroundColor:"#2868db",opacity:s.busy() || !s.files().length ? 0.5 : 1}}>
          <Button testID="review-commit" disabled={s.busy() || !s.files().length} onPress={()=>void s.prepare()} accessibilityLabel={commit()}
            style={{height:30,justifyContent:"center",paddingHorizontal:11}} hoverStyle={{backgroundColor:"#255ac0"}}>
            <Text style={{color:"#ffffff",fontSize:13,fontWeight:"600"}}>{commit()}</Text>
          </Button>
          <Menu {...menuPopup()} align="end" trigger={<Button disabled={s.busy() || !s.files().length} accessibilityLabel={t("提交选项","Commit options")}
            style={{height:30,width:26,alignItems:"center",justifyContent:"center",borderLeftWidth:0.5,borderLeftColor:"#ffffff44"}}>
            <Icon name="chevron-down" size={16} tint="#ffffff" /></Button>}>
            <Action label={t("仅提交已暂存改动…","Commit staged…")} onSelect={()=>void s.prepare(false)} />
            <Action label={t("提交全部改动…","Commit all…")} onSelect={()=>void s.prepare(true)} />
          </Menu>
        </View>
      </If>
      <Menu {...menuPopup()} align="end" trigger={<Tool name="more-vertical" label={t("视图选项","View options")} />}>
        <Action label={s.split()?t("统一差异视图","View unified diff"):t("左右分栏对比","View split diff")} onSelect={()=>s.split.set(!s.split())} />
        <If when={s.localGit()}>
          <Action
            disabled={s.busy()}
            checked={s.ignore()}
            label={t("忽略空白改动", "Hide whitespace changes")}
            onSelect={() => void s.load(s.scope(), !s.ignore())}
          />
        </If>
        <Action label={all()?t("全部折叠","Collapse all"):t("全部展开","Expand all")} onSelect={()=>s.expandAll(!all())} />
        <Separator />
        <Action disabled={s.busy()} label={t("刷新改动","Refresh changes")} onSelect={()=>void s.load()} />
      </Menu>
      <Tool name="search" selected={p.searching} label={t("查找","Find")} onPress={p.find} />
      <Tool name="lists" selected={p.tree} label={t("文件列表","File list")} onPress={p.toggleTree} />
    </ToolbarGroup>
  );
  return (
    <Toolbar
      accessibilityLabel={t("审查改动", "Review changes")}
      style={{
        ...row,
        flexWrap: "wrap",
        paddingHorizontal: 9,
        paddingVertical: 7,
        borderBottomColor: colors.line,
        borderBottomWidth: 0.5,
      }}
    >
      {scopeMenu()}
      <If when={s.showTotals()}>
        <Stats added={s.counts().added} removed={s.counts().removed} />
      </If>
      <View style={{ flex: 1 }} />
      <If when={s.remoteGit()}>
        <ToolbarGroup style={{ ...row, flexShrink: 0 }}>
          <GalleryButton
            size="small"
            testID="review-commit"
            disabled={s.busy() || !s.snapshot()?.hasStaged}
            label={commit()}
            onPress={() => void s.prepare(false)}
          />
          <GalleryButton
            size="small"
            variant="secondary"
            testID="review-push"
            disabled={s.busy() || !s.snapshot()?.head}
            label={t("推送", "Push")}
            onPress={s.push}
          />
        </ToolbarGroup>
      </If>
      {actions()}
    </Toolbar>
  );
}
