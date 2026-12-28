import { DialogNotice } from "../../ui/notice-toast";
import { PathLabel } from "../../../components/native/path-label";
import { computed, effect, keymap, signal, Text, View } from "nsh";
import { CheckboxMark, checkboxLook } from "../../../components/gallery-ui/look/choice";
import { Dialog } from "../../../components/native/dialog";
import { Checkbox, Input } from "nsh/base";
import { backdrop, Button, colors, dialogCard, dialogText, dialogTitle, inputLook } from "../../../components/gallery-ui";
import { modalEscape } from "../../../components/native/modal-escape";
import { totals, type ReviewState } from "./state";
import { Stats } from "./parts";

export function CommitDialog(p:{state:ReviewState}) {
  const s=p.state, t=s.t, ready=s.preparation()!;
  const include=signal(ready.include), message=signal(""), problem=signal("");
  const files=computed(()=>(include()?ready.all:ready.staged).files);
  const stats=computed(()=>totals(files()));
  const suggested=computed(()=>{
    const rows=files();
    if (!rows.length) return "";
    const names=rows.slice(0,2).map(f=>f.path.split("/").at(-1)).join(", ");
    const verb=rows.every(f=>["A","?"].includes(f.status))?"Add":rows.every(f=>f.status==="D")?"Remove":"Update";
    return `${verb} ${names}${rows.length>2?` and ${rows.length-2} other files`:""}`;
  });
  const cancel=()=>{ if (!s.busy()) s.preparation.set(null); };
  const submit=async()=>{
    if (!files().length || s.busy()) return;
    problem.set("");
    try { await s.commit(message().trim() || suggested(),include()); }
    catch(e){ problem.set(String(e)); }
  };
  modalEscape(()=>true,cancel);
  effect(()=>keymap.bind({"mod+enter":()=>void submit()},{when:"always",overFocused:true}));
  return <Dialog open animation="fade" accessibilityLabel={t("提交","Commit")} backdropStyle={backdrop()}
    closeOnEscape={!s.busy()} closeOnBackdropPress={!s.busy()} closeOnSwipe={!s.busy()}
    onOpenChange={({open})=>{if(!open)cancel();}} style={{margin:"auto",width:520,maxWidth:"94%",maxHeight:"90%"}}>
    <View testID="review-commit-dialog" style={{...dialogCard(),gap:14,maxHeight:"100%"}}>
      <Text style={dialogTitle()}>{t("提交改动","Commit changes")}</Text>
      <PathLabel path={ready.all.root} />
      <View style={{flexDirection:"row",alignItems:"center",gap:10,flexWrap:"wrap"}}>
        <Text style={{color:colors.text,fontSize:14}}>{t(`将 ${files().length} 个文件提交至 `,`Commit ${files().length} files to `)+(ready.all.branch || "HEAD")}</Text>
        <Stats added={stats().added} removed={stats().removed} />
      </View>
      <Checkbox checked={include()} disabled={s.busy()} onChange={({checked})=>include.set(checked)}
        style={{flexDirection:"row",alignItems:"center",gap:8}} {...checkboxLook()}
        indicator={<CheckboxMark mark={include()?"check":null} />}>
        <Text style={{...dialogText(),flex:1}}>{t("包含未暂存的改动和未跟踪文件","Include unstaged changes and untracked files")}</Text>
      </Checkbox>
      <Input multiline autoFocus value={message()} onChange={({value})=>message.set(value)}
        placeholder={t("描述改动，留空使用下方自动摘要","Describe changes, or leave blank to use the summary below")}
        {...inputLook({style:{height:100,padding:12}})} />
      <If when={!message().trim()}><Text style={{...dialogText(),numberOfLines:3}}>{suggested() || t("没有可提交的文件","No files to commit")}</Text></If>
      <If when={problem()}><Text style={{...dialogText(),userSelect:"text",numberOfLines:5}}>{problem()}</Text></If>
      <View style={{flexDirection:"row",justifyContent:"flex-end",gap:8}}>
        <Button variant="secondary" label={t("取消","Cancel")} disabled={s.busy()} onPress={cancel} />
        <Button label={t("提交","Commit")} busy={s.busy()} disabled={!files().length || s.busy()} onPress={()=>void submit()} />
      </View>
    </View>
    <DialogNotice />
  </Dialog>;
}
