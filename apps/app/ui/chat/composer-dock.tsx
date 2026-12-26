import { Canvas, computed, platform, Scroll, signal, Text, View, windowSize, type ViewStyle } from "nsh";
import { Progress } from "nsh/base";
import { alpha, colors, Icon, Press, progressLook } from "../../../../components/gallery-ui/index";
import type { DshStore } from "../../../../shared/app-store";
import { ModelSelector } from "../../layout/chrome";
import { chrome } from "../../config/layout";

export function dockSurface(radius: number = chrome.composerRadius): ViewStyle {
  return {
    backgroundColor: colors.surface, borderRadius: radius, borderCurve: "continuous",
    boxShadow: `0 1px 3px ${alpha("#000000", 0.06)}, 0 3px 14px ${alpha("#000000", 0.05)}`,
  };
}

const row: ViewStyle = { flexDirection: "row", alignItems: "center", height: 36, paddingHorizontal: 10, gap: 9 };

function Shield() {
  return (
    <Canvas style={{ width: 16, height: 16, pointerEvents: "none" }} draw={(c) => {
      c.strokeStyle = colors.text;
      c.lineWidth = 1.3;
      c.lineJoin = "round";
      c.beginPath();
      c.moveTo(8, 1.4);
      c.lineTo(13.3, 3.5);
      c.lineTo(13.3, 7.2);
      c.quadraticCurveTo(13.3, 11.8, 8, 14.5);
      c.quadraticCurveTo(2.7, 11.8, 2.7, 7.2);
      c.lineTo(2.7, 3.5);
      c.closePath();
      c.stroke();
    }} />
  );
}

function TodoStrip(props: { store: DshStore }) {
  const { store } = props;
  const expanded = signal<string | null>(null);
  const open = () => !!store.activeSessionId() && expanded() === store.activeSessionId();
  const todos = () => store.transcript().todos;
  const done = (status: string) => status === "completed" || status === "done";
  const current = (status: string) => status === "in_progress" || status === "active";
  const count = computed(() => todos().filter((t) => done(t.status)).length);
  const progress = () => todos().length ? 100 * count() / todos().length : 0;
  const label = computed(() => {
    const zh = store.settings().lang === "zh-CN";
    const item = todos().find((t) => current(t.status)) ?? todos().find((t) => !done(t.status));
    if (!item) return zh ? "全部完成" : "All done";
    const active = current(item.status) && store.transcript().running;
    return (active ? (zh ? "正在：" : "Now: ") : (zh ? "下一步：" : "Next: ")) + item.title;
  });
  return (
    <View style={dockSurface(12)}>
      <Press onPress={() => expanded.set(open() ? null : store.activeSessionId())} style={row}>
        <Icon name="checkbox" size={18} tint={colors.muted} />
        <Text style={{ color: colors.text, fontSize: 13, fontWeight: "600" }}>{`${count()}/${todos().length}`}</Text>
        <Text style={{ flex: 1, numberOfLines: 1, color: colors.muted, fontSize: 13 }}>{label()}</Text>
        <View style={{ width: 54 }}><Progress value={progress()} {...progressLook(progress, { height: 4 })} /></View>
        <Icon name={open() ? "chevron-down" : "chevron-up"} size={16} tint={colors.muted} />
      </Press>
      <If when={open()}>
        <Scroll style={{ maxHeight: Math.min(196, windowSize().height * 0.3) }} contentStyle={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
          <Each of={todos()} key={(t) => t.id}>
            {(item) => (
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Icon name={done(item().status) ? "check" : current(item().status) ? "radio" : "clock"} size={16} tint={colors.muted} />
                <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, fontWeight: current(item().status) ? "600" : "400",
                  color: done(item().status) ? colors.faint : colors.text, textDecorationLine: done(item().status) ? "line-through" : "none" }}>
                  {item().title}
                </Text>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
    </View>
  );
}

export function ComposerDock(props: { store: DshStore; onOpenPage: (cmd: string) => void; side?: boolean }) {
  const { store } = props;
  const chat = store.transcript;
  const zh = () => store.settings().lang === "zh-CN";
  const permission = computed(() => {
    const id = store.activeSessionId() ? chat().permission : store.settings().defaultPermission;
    return store.choiceName("permission", id);
  });
  const efforts = computed(() => store.currentModel()?.efforts ?? []);
  const effort = computed(() => {
    const value = store.activeSessionId() ? chat().effort : store.settings().defaultEffort;
    return value && efforts().includes(value) ? store.choiceName('effort', value) : zh() ? '默认' : 'Default';
  });
  const timeline = () => chat().timeline;
  const working = () => timeline().tasks.find((t) => t.status === "active" || t.status === "in_progress")?.title;
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <If when={!props.side}>
        <Press testID="chat-permission" onPress={() => store.overlay.set("permission")} style={{ ...dockSurface(), ...row, height: 34, gap: 6, maxWidth: "55%", flexShrink: 1 }}>
          <Shield />
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text, flexShrink: 1, numberOfLines: 1 }}>{permission()}</Text>
          <Icon name="chevron" size={16} tint={colors.muted} />
        </Press>
        </If>
        <If when={platform.desktop}><ModelSelector store={store} dock /></If>
        <If when={chat().backend==='dsh' && efforts().length>0}>
          <View role="button" testID={props.side?'side-effort':'chat-effort'} accessibilityLabel={zh()?'选择思考强度':'Choose reasoning effort'}
            onPress={()=>store.overlay.set('effort')} hoverStyle={{backgroundColor:colors.raised}}
            style={{...dockSurface(),...row,height:34,gap:6,flexShrink:0}}>
            <Text style={{fontSize:13,color:colors.text,numberOfLines:1}}>{(zh()?'思考 · ':'Effort · ')+effort()}</Text>
            <Icon name="chevron-down" size={16} tint={colors.muted}/>
          </View>
        </If>
        <If when={!props.side && chat().planMode}>
          <Press onPress={() => store.executeSlashCommand("/plan off")} style={{ ...dockSurface(), ...row, height: 34, gap: 6 }}>
            <Icon name="lists" size={16} tint={colors.text} />
            <Text style={{ fontSize: 13, color: colors.text }}>{zh() ? "规划模式" : "Plan mode"}</Text>
            <Icon name="close" size={14} tint={colors.muted} />
          </Press>
        </If>
      </View>
      <If when={!props.side && chat().goal.active && !!chat().goal.objective}>
        <Press style={{ ...dockSurface(12), ...row }} onPress={() => props.onOpenPage("todo")}>
          <Icon name={chat().goal.paused ? "pause" : "flag"} size={18} tint={colors.muted} />
          <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: colors.text }}>{chat().goal.objective}</Text>
          <Icon name="chevron" size={16} tint={colors.muted} />
        </Press>
      </If>
      <If when={!props.side && timeline().tasks.length > 0}>
        <Press style={{ ...dockSurface(12), ...row }} onPress={() => props.onOpenPage("timeline")}>
          <Icon name={timeline().paused ? "pause" : "tree"} size={18} tint={colors.muted} />
          <Text style={{ fontSize: 13, color: colors.text, fontWeight: "600" }}>{zh() ? "时间线" : "Timeline"}</Text>
          <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: colors.muted }}>{working() || timeline().planTitle}</Text>
          <Text style={{ fontSize: 12, color: colors.muted }}>{`${Math.floor(timeline().progressPercent)}%`}</Text>
          <Icon name="chevron" size={16} tint={colors.muted} />
        </Press>
      </If>
      <If when={!props.side && chat().todos.length > 0}><TodoStrip store={store} /></If>
    </View>
  );
}
