import { agentTab, workspaceSlots } from "../../../inject/workspace";
import { computed, effect, reduceMotion, type ViewRef, Scroll, signal, Text, View, windowSize } from "nsh";
import { Button, Popover } from "nsh/base";
import { alpha, colors, Icon, type IconName } from "../../../components/gallery-ui";
import { modalEscape } from "../../../components/native/modal-escape";
import type { DshStore } from "../../../shared/app-store";
import type { DetailLayout, WorkspaceTab } from "../../shell/detail-layout";
import { translator } from "../../pages/layout";
import { Stats } from "../review/parts";
import { GlassKey } from "../../shell/chrome";
import { Tool } from "../sessions/controls";
import { note, row } from "./parts";
import { AgentStatus } from './agent-status';
import { projectTurns } from "./session-data";

type Activity = { title: string; status: string; select?: () => void };
function ActivityGroup(p: {
  title: string;
  icon: IconName;
  entries: Activity[];
  showAll: () => void;
  allLabel: string;
}) {
  const expanded = signal(false);
  const running = computed(() => p.entries.filter((entry) => entry.status === "running"));
  const shown = computed(() =>
    expanded()
      ? p.entries
      : p.icon === "person"
        ? p.entries.slice(0, Math.max(5, running().length))
        : running(),
  );
  const hover = () => ({ backgroundColor: alpha(colors.text, 0.065) });
  let group: ViewRef | undefined;
  return (
    <View
      testID={"overview-group-" + p.icon}
      ref={(node) => {
        group = node;
      }}
      style={{ borderTopWidth: 0.5, borderTopColor: colors.line, marginTop: 4, paddingTop: 4 }}
    >
      <Button
        disabled={!p.entries.length}
        accessibilityLabel={p.title}
        accessibilityState={{ expanded: expanded() }}
        onPress={() => {
          if (!reduceMotion()) group?.animateLayout({ type: "easeInEaseOut", duration: 160 });
          expanded.update((v) => !v);
        }}
        style={{ ...row, height: 32, paddingHorizontal: 9, gap: 7, borderRadius: 7 }}
        hoverStyle={hover()}
      >
        <Text
          style={{ ...note(), fontWeight: "600", color: expanded() ? colors.text : colors.muted }}
        >
          {p.title}
        </Text>
        <View
          style={{
            paddingHorizontal: 6,
            borderRadius: 9,
            backgroundColor: alpha(colors.text, 0.075),
          }}
        >
          <Text style={{ ...note(), fontSize: 11, fontWeight: "600" }}>{p.entries.length}</Text>
        </View>
        <If when={p.entries.length}>
          <Icon name={expanded() ? "chevron-down" : "chevron"} size={16} tint={colors.muted} />
        </If>
      </Button>
      <Each of={shown()} key="index">
        {(entry) => (
          <Button
            onPress={() => (entry().select ?? p.showAll)()}
            hoverStyle={hover()}
            style={{ ...row, height: 33, paddingHorizontal: 9, gap: 8, borderRadius: 7 }}
          >
            <If
              when={p.icon === "person"}
              else={
                <Icon
                  name={p.icon}
                  size={14}
                  tint={entry().status === "running" ? colors.accent : colors.muted}
                />
              }
            >
              <AgentStatus status={entry().status} />
            </If>
            <Text style={{ color: colors.text, flex: 1, numberOfLines: 1, fontSize: 13 }}>
              {entry().title}
            </Text>
            <If when={expanded() && p.icon !== "person"}>
              <Text style={note()}>{entry().status}</Text>
            </If>
          </Button>
        )}
      </Each>
      <If when={expanded() || shown().length < p.entries.length}>
        <Button
          onPress={p.showAll}
          style={{ ...row, height: 28, paddingHorizontal: 9, borderRadius: 7 }}
          hoverStyle={hover()}
        >
          <Text style={{ ...note(), color: colors.accent }}>{p.allLabel}</Text>
        </Button>
      </If>
    </View>
  );
}

export function Overview(p:{store:DshStore;details:DetailLayout}) {
  const s=p.store,t=translator(s), open=signal(false);
  const cwd=computed(()=>s.transcript().cwd);
  const stats=signal<{added:number;removed:number;files:number}|null>(null);
  const fallback=computed(()=>s.transcript().changes.reduce((n,f)=>({added:n.added+f.additions,removed:n.removed+f.deletions}),{added:0,removed:0}));
  const agents=computed(()=>{
    const chat=s.transcript();
    if(chat.subagents.length)return [...chat.subagents].sort((a,b)=>Number(b.status==='running')-Number(a.status==='running') || b.updatedAt-a.updatedAt).map(a=>({title:a.role || a.name || a.id,status:a.status,select:()=>{open.set(false);p.details.openWorkspace(agentTab(s) ?? 'subagents',undefined,a.id);}}));
    return projectTurns(chat).dispatches.map(a=>({title:a.summary || a.name,status:a.status}));
  });
  const jobs = computed(() =>
    [...s.transcript().jobs]
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((job) => ({ title: job.description ?? job.command, status: job.status })),
  );
  const tools: [WorkspaceTab, IconName, string, string][] = [
    ["changes", "diff", "审查", "Review"],
    ["files", "file", "文件", "Files"],
    ["terminal", "terminal", "终端", "Terminal"],
    ["browser", "link", "浏览器", "Browser"],
  ];
  const select=(tab:WorkspaceTab)=>{
    open.set(false);
    if(tab==="terminal"){s.ensureTerminal();p.details.openTerminal();}
    else p.details.openWorkspace(tab);
  };
  modalEscape(open,()=>open.set(false));
  effect(()=>{
    if(!open() || !cwd())return;
    let cancelled=false,loading=false;
    const path=cwd();
    const update=async()=>{
      if(loading)return;
      loading=true;
      try {
        const result=await s.requestAsync<{added:number;removed:number;files:number}>("git/reviewStats",{cwd:path});
        if(!cancelled)stats.set(result);
      } catch { if(!cancelled)stats.set(null); }
      finally {loading=false;}
    };
    void update();
    const timer=setInterval(()=>void update(),5000);
    return ()=>{cancelled=true;clearInterval(timer);};
  });
  const title=()=>t("概览","Overview");
  const item=()=>({...row,height:33,gap:8,paddingHorizontal:9,borderRadius:7});
  const hover=()=>({backgroundColor:alpha(colors.text,.065)});
  const heading=()=>({...note(),fontWeight:"600" as const,paddingHorizontal:9,paddingVertical:6});
  return (
    <Popover
      open={open()}
      onOpenChange={(e) => {
        stats.set(null);
        open.set(e.open);
      }}
      placement="bottom"
      align="end"
      offset={9}
      margin={10}
      trigger={<GlassKey titleBar icon="document" testID="desktop-overview" label={title()} />}
      popupStyle={{
        width: 324,
        maxHeight: Math.min(540, windowSize().height - 78),
        borderRadius: 14,
        borderWidth: 0.5,
        borderColor: alpha(colors.text, 0.14),
        backgroundColor: colors.surface,
        overflow: "hidden",
        boxShadow: "0 10px 32px rgba(0,0,0,0.24)",
      }}
    >
      <Scroll
        style={{ flexShrink: 1, maxHeight: Math.min(536, windowSize().height - 82) }}
        contentStyle={{ padding: 7 }}
      >
        <View style={{ ...row, justifyContent: "space-between" }}>
          <Text style={heading()}>{title()}</Text>
          <Tool
            compact
            name="more-vertical"
            label={t("更多工具", "More tools")}
            onPress={() => select("new")}
          />
        </View>
        <Each of={tools}>
          {(tool) => (
            <Button onPress={() => select(tool()[0])} style={item()} hoverStyle={hover()}>
              <Icon name={tool()[1]} size={16} tint={colors.muted} />
              <Text style={{ color: colors.text, fontSize: 13 }}>{t(tool()[2], tool()[3])}</Text>
              <If when={tool()[0] === "changes"}>
                <Stats
                  added={(stats() ?? fallback()).added}
                  removed={(stats() ?? fallback()).removed}
                />
                <If when={!stats()}>
                  <Text style={note()}>{t("会话", "Session")}</Text>
                </If>
              </If>
            </Button>
          )}
        </Each>
        <If when={open()}>
          <Each of={[s.activeSessionId() ?? ""]} key={(id) => id}>
            {() => (
              <>
                <ActivityGroup
                  title={t("子代理", "Subagents")}
                  entries={agents()}
                  icon="person"
                  showAll={() => select("subagents")}
                  allLabel={t("查看全部子代理", "View all subagents")}
                />
                <Each
                  of={workspaceSlots(s).filter((slot) => slot.resources)}
                  key={(slot) => slot.tab}
                >
                  {(slot) =>
                    slot().resources!.renderSection({
                      store: s,
                      open: (id) => {
                        open.set(false);
                        p.details.openWorkspace(slot().tab, undefined, undefined, id);
                      },
                      close: (id) => p.details.dismissedResource.set({ tab: slot().tab, id }),
                    })
                  }
                </Each>
                <ActivityGroup
                  title={t("后台任务", "Background tasks")}
                  entries={jobs()}
                  icon="terminal"
                  showAll={() => select("jobs")}
                  allLabel={t("查看全部后台任务", "View all background tasks")}
                />
              </>
            )}
          </Each>
        </If>
      </Scroll>
    </Popover>
  );
}
