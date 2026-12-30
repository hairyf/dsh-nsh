import { computed, effect, keymap, signal, Text, View } from "nsh";
import { Input, Toggle, Toolbar } from "nsh/base";
import { alpha, colors, fieldText, Tip } from "../../../components/gallery-ui";
import { Tool } from "../sessions/controls";
import { matchCount } from "./diff";
import { row } from "./parts";
import type { ReviewState } from "./state";
import type { ReviewFile } from "./types";

export function reviewSearch(s: ReviewState, reveal:(path:string)=>void, active:()=>boolean) {
  const open=signal(false), text=signal(""), exact=signal(false), word=signal(false), regex=signal(false);
  const index=signal(0);
  const query=computed(()=>{
    if(!open() || !text()) return null;
    const source=regex()?text():text().replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    try { return new RegExp(word()?`\\b(?:${source})\\b`:source,exact()?"g":"gi"); }
    catch { return null; }
  });
  const hits = computed(() => {
    const q = query();
    let total = 0;
    const groups: { file: ReviewFile; start: number; end: number }[] = [];
    if (q) {
      for (const file of s.files()) {
        for (const part of file.parts ?? [file]) {
          const count = matchCount(part, q);
          if (count) groups.push({ file: part, start: total, end: total + count });
          total += count;
        }
      }
    }
    return { groups, total };
  });
  const current = computed(() => {
    const n = index() % (hits().total || 1);
    const group = hits().groups.find((g) => g.start <= n && g.end > n);
    return group
      ? { path: group.file.path, file: group.file, local: n - group.start, number: n + 1 }
      : null;
  });
  const jump=(delta:number)=>{
    const n=hits().total;
    if(n) index.set((index()+delta+n)%n);
  };
  effect(()=>{
    const hit=current();
    if(!hit)return;
    const timer=setTimeout(()=>reveal(hit.path),0);
    return ()=>clearTimeout(timer);
  });
  effect(()=>{
    if(!active() || !open() || s.preparation())return;
    return keymap.bind({"shift+enter":()=>jump(-1)}, {when:"always"});
  });
  return {open,query,current,text,exact,word,regex,index,hits,jump};
}
export function FindBar(p:{state:ReviewState;search:ReturnType<typeof reviewSearch>}) {
  const f=p.search,t=p.state.t;
  const status = () => {
    if (!f.text()) return "";
    if (!f.query()) return t("表达式无效", "Invalid regex");
    if (p.state.pending()) return t("正在查找…", "Searching…");
    return f.hits().total
      ? `${f.current()?.number} / ${f.hits().total}`
      : t("无结果", "No results");
  };
  const flags=[{id:"Aa",label:t("区分大小写","Match case"),value:f.exact},
    {id:"ab",label:t("全词匹配","Whole word"),value:f.word},{id:".*",label:t("正则表达式","Regular expression"),value:f.regex}];
  const field = () => (
    <View style={{...row,gap:2,minWidth:155,flex:1,backgroundColor:alpha(colors.text,.05),borderRadius:14,paddingHorizontal:6}}>
      <Input testID="review-find" autoFocus placeholder={t("查找","Find")} value={f.text()} onSubmit={()=>f.jump(1)}
        onChange={({value})=>{f.index.set(0);f.text.set(value);}} style={{...fieldText({inWell:true}),flex:1,minWidth:50,height:30}} />
      <Each of={flags}>{flag=><Toggle pressed={flag().value()} accessibilityLabel={flag().label} tooltip={<Tip label={flag().label}/>}
        onChange={({pressed})=>{f.index.set(0);flag().value.set(pressed);}} pressedStyle={{backgroundColor:alpha(colors.text,.15)}}
        style={{width:24,height:24,borderRadius:5,justifyContent:"center",alignItems:"center"}}>
        <Text style={{color:flag().value()?colors.text:colors.muted,fontSize:12}}>{flag().id}</Text>
      </Toggle>}</Each>
    </View>
  );
  const results = () => (
    <View style={{...row,gap:2}}>
      <Text style={{ color: colors.muted, fontSize: 12 }}>{status()}</Text>
      <Tool compact name="chevron-up" label={t("上一个","Previous")} onPress={()=>f.jump(-1)} />
      <Tool compact name="chevron-down" label={t("下一个","Next")} onPress={()=>f.jump(1)} />
      <Tool compact name="close" label={t("关闭查找","Close find")} onPress={()=>f.open.set(false)} />
    </View>
  );
  return (
    <Toolbar
      style={{
        ...row,
        paddingHorizontal: 8,
        paddingVertical: 5,
        flexWrap: "wrap",
        borderBottomWidth: 0.5,
        borderBottomColor: colors.line,
      }}
    >
      {field()}
      {results()}
    </Toolbar>
  );
}
