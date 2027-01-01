import { Button } from "nsh/base";
import { Tip } from "../../components/gallery-ui/tip";
import { computed, effect, signal, Text, View } from "nsh";
import type { DshStore } from "../../shared/app-store";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { localized } from "../utils/locale";
import { type Field, MINIMAL_UI_STATUS_BAR, statusFields } from "../status/fields";
import { miniWake } from "../status/mini-wake";
import { stopTurn } from "../status/prompt";
import {
  USED_SEGMENTS, contextBarBreakdown, contextBarColumns, contextBarReadout,
  contextPressureStep, formatContextUsage, hasContextUsage,
} from "../status/status-metrics";

const line = { numberOfLines: 1, textOverflow: "ellipsis", lineHeight: CELL_HEIGHT } as const;
const row = { flexDirection: "row", flexShrink: 0, height: CELL_HEIGHT, overflow: "hidden" } as const;
const openedTrace = new WeakSet<DshStore>();

export function TuiStatusLine(props: {
  store: DshStore;
  onOpenOverlay: (kind: "model" | "effort" | "permission" | "help") => void;
  onOpenTrace: () => void;
}) {
  const store = props.store;
  const columns = signal(0);
  const hover = signal<Field["key"] | "bar" | "wake" | null>(null);
  // The scene switch unmounts the footer. Retire its teaching hint on return.
  const seenTrace = openedTrace.has(store);
  const settings = store.settings;
  const session = store.transcript;
  const context = () => session().context;
  const bar = () => settings().minimal ? MINIMAL_UI_STATUS_BAR : settings().statusBar;
  const barWidth = () => Math.max(0, columns() - 2);
  const showBar = () => bar().contextBar && barWidth() >= 14 && hasContextUsage(context());
  const split = computed(() => contextBarColumns(context(), barWidth()));
  const used = computed(() => USED_SEGMENTS.map((part, i) => part.fill.repeat(split().used[i])).join("")
    + "█".repeat(split().unclassified));
  const pct = () => context().maxTokens > 0 ? context().totalTokens / context().maxTokens * 100 : 0;
  const pressure = () => contextPressureStep(pct());
  const fields = computed(() => statusFields(store, bar(), columns()));
  const hasFields = () => fields().left.length > 0 || fields().right.length > 0;
  const wake = computed(() => bar().trajectory ? miniWake(session().trajectory.steps, columns()) : "");
  const activity = computed(() => {
    // During a turn the transcript already has the working indicator.
    const text = session().workingActivity;
    if (!bar().activity || session().running || !text || text === "idle") return "";
    return pressure() ? `⚠ ctx ${Math.round(pct())}% · ${text}` : text;
  });
  const detail = computed(() => {
    const key = hover();
    if (!key || settings().minimal) return "";
    if (key === "bar" && showBar()) {
      return contextBarBreakdown(context(), columns(), localized(settings().lang, "used", "已用"));
    }
    return [...fields().left, ...fields().right].find((field) => field.key === key)?.detail ?? "";
  });
  const hint = computed(() => {
    // The app shell owns notices and modal shortcuts, including Escape.
    if (store.overlay() || session().questions.length || session().approvals.length) return "";
    if (session().running) return localized(settings().lang, "esc to interrupt", "esc 中断");
    if (store.starting() && store.runtime().installation)
      return localized(settings().lang, "Alt+M Sources", "Alt+M 下载源");
    if (bar().shortcutHint) return localized(settings().lang, "? for shortcuts", "? 查看快捷键");
    return "";
  });
  const showSupplement = () => (!settings().minimal && (hasFields() || showBar())) || !!activity() || !!wake() || !!hint();

  function leave(key: Field["key"] | "bar" | "wake") {
    // A late leave must not clear the next field's detail.
    if (hover() === key) hover.set(null);
  }
  function openTrace() {
    openedTrace.add(store);
    props.onOpenTrace();
  }
  const spinnerFrames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  const spinFrame = signal(0);
  const runtimeLoading = computed(() => {
    const phase = store.runtime().phase;
    return store.starting() || phase === "detecting" || phase === "downloading" || phase === "starting";
  });
  effect(() => {
    if (!runtimeLoading()) return;
    const timer = setInterval(() => spinFrame.update(v => (v + 1) % spinnerFrames.length), 80);
    return () => clearInterval(timer);
  });
  function clickTarget(key: Field["key"]) {
    if (key === "starting" && store.starting() && store.runtime().installation)
      return () => store.overlay.set("runtime-source");
    if (key === "starting" && store.runtime().phase === "error") return () => store.ensureRuntime();
    if (key === "model" || key === "effort") return () => props.onOpenOverlay(key);
    if (key === "mode") return () => props.onOpenOverlay("permission");
    if (key === "sessionId") return openTrace;
    return undefined;
  }
  function FieldLine(group: { side: "left" | "right" }) {
    const right = group.side === "right";
    return (
      <View style={{ ...row, flexGrow: right ? 0 : 1, flexShrink: right ? (bar().compact ? 0 : 2) : 1,
        minWidth: 0, maxWidth: "100%", justifyContent: right ? "flex-end" : "flex-start" }}>
        <Each of={fields()[group.side]} key={(entry) => entry.key}>
          {(field, index) => (
            <View
              testID={`tui-status-${field().key}`}
              style={{ ...row, flexShrink: field().key === "model" ? 0 : field().key === "cwd" ? 2 : 1, minWidth: 0, maxWidth: "100%" }}
              onMouseEnter={() => hover.set(field().key)}
              onMouseLeave={() => leave(field().key)}
              tooltip={field().key === "title" ? <Tip label={field().text} /> : undefined}
            >
              <If when={index() > 0}>
                <Text class="text-xs font-mono text-muted-foreground" style={line}>
                  {" · "}
                </Text>
              </If>
              <If
                when={clickTarget(field().key)}
                else={
                  <Text style={{ ...line, flexShrink: 1, minWidth: 0 }}>
                    {field().key === "ctx" && hover() === "ctx" && !settings().minimal
                      ? `ctx ${formatContextUsage(context(), bar().compact, true)}`
                      : field().key === "starting" && runtimeLoading()
                        ? `${spinnerFrames[spinFrame()]} ${field().text}`
                        : field().text}
                  </Text>
                }
              >
                {(target) => (
                  <Button
                    focusable={false}
                    onPress={() => target()()}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    <Text style={line}>{field().text}</Text>
                  </Button>
                )}
              </If>
            </View>
          )}
        </Each>
      </View>
    );
  }

  return (
    <View
      testID="tui-status-line"
      class="bg-background"
      style={{
        alignSelf: "stretch",
        paddingHorizontal: CELL_WIDTH,
        flexShrink: 0,
        overflow: "hidden",
      }}
      onLayout={(event) => columns.set(Math.floor(event.bounds.size.width / CELL_WIDTH))}
    >
      <If when={showBar()}>
        <View testID="tui-status-bar" style={row}
          onMouseEnter={() => hover.set("bar")} onMouseLeave={() => leave("bar")}>
          <Text class="text-xs font-mono text-foreground"
            style={{ ...line, textOverflow: "clip", width: (barWidth() - split().free) * CELL_WIDTH }}>
            {used()}
          </Text>
          <Text
            class={pressure() === "error" ? "text-xs font-mono bg-foreground text-background"
              : pressure() === "warning" ? "text-xs font-mono font-bold text-foreground"
              : "text-xs font-mono text-muted-foreground bg-muted"}
            style={{ ...line, textAlign: "right", flex: 1 }}
          >
            {contextBarReadout(context(), split().free)}
          </Text>
        </View>
      </If>
      <If when={hasFields()}>
        <View testID="tui-status-fields" style={{ ...row, justifyContent: "space-between",
          gap: fields().left.length && fields().right.length ? CELL_WIDTH * 2 : 0 }}>
          <If when={fields().left.length > 0}><FieldLine side="left" /></If>
          <If when={fields().right.length > 0}><FieldLine side="right" /></If>
        </View>
      </If>
      <If when={showSupplement()}>
        <View testID="tui-status-detail" style={{ ...row, gap: CELL_WIDTH * 2 }}>
          <If when={activity()}>
            <Text class="text-xs font-mono text-muted-foreground" style={{ ...line, flexShrink: 1 }}>{activity()}</Text>
          </If>
          <View style={{ flex: 1, minWidth: 0, alignItems: activity() ? "flex-end" : "flex-start" }}>
            <Button testID={!detail() && hint() && session().running ? "tui-composer-stop" : undefined}
              focusable={false} style={{ maxWidth: "100%" }}
              onPress={!detail() && hint() ? () => session().running ? stopTurn(store) : props.onOpenOverlay("help") : undefined}>
              <Text class={detail() ? "text-xs font-mono text-foreground" : "text-xs font-mono text-muted-foreground"}
                style={line}>{detail() || hint() || " "}</Text>
            </Button>
          </View>
          <If when={wake()}>
            <Button focusable={false} testID="tui-status-wake" style={row} onPress={openTrace}
              onMouseEnter={() => hover.set("wake")} onMouseLeave={() => leave("wake")}>
              <Text class="text-xs font-mono text-foreground" style={line}>{wake()}</Text>
              <If when={!seenTrace || hover() === "wake"}>
                <Text class="text-xs font-mono text-muted-foreground" style={line}>{` ${settings().shortcuts.trajectory || "ctrl+t"}`}</Text>
              </If>
            </Button>
          </If>
        </View>
      </If>
    </View>
  );
}
