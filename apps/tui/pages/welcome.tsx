import { appInfo, computed, effect, linkedSignal, reduceMotion, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../../shared/app-store";
import { CELL_HEIGHT, tuiTips } from "../config";
import { truncateCells } from "../utils/cells";
import { SPLASH_TITLE, splashWordmark } from "./launchpad-fonts";
import { resolveWelcomeLayout, welcomeInfo } from "./welcome-model";

const line = { height: CELL_HEIGHT, lineHeight: CELL_HEIGHT, numberOfLines: 1, flexShrink: 0 };
const plain = "font-mono text-xs text-foreground";
const muted = "font-mono text-xs text-muted-foreground";

export function Wordmark(props: { big: () => boolean; columns: () => number; intro?: () => boolean }) {
  // The skim of light runs only on entry. Keep the same five text rows
  // throughout, including when a turn interrupts the animation.
  const sweepWidth = 8;
  const animate = computed(() => props.intro?.() && props.big() && !reduceMotion());
  const sweep = linkedSignal((): number => { animate(); return 0; });
  let played = false;
  effect(() => {
    if (!animate() || played) return;
    played = true;
    let step = 0;
    let timer: ReturnType<typeof setTimeout>;
    function advance() {
      if (++step >= splashWordmark.columns + sweepWidth) { sweep.set(0); return; }
      sweep.set(step);
      timer = setTimeout(advance, 60);
    }
    timer = setTimeout(advance, 0);
    return () => clearTimeout(timer);
  });
  const start = () => Math.max(0, sweep() - sweepWidth);
  return (
    <View testID="tui-wordmark" accessibilityLabel={SPLASH_TITLE} style={{ flexShrink: 0 }}>
      <If when={props.big()} else={<Text class={plain} style={line}>{truncateCells(SPLASH_TITLE, props.columns())}</Text>}>
        <Each of={splashWordmark.lines} key="index">
          {row => <Text class={sweep() ? muted : plain} style={{ ...line, fontWeight: 700 }}>
            {row().slice(0, start())}<Text class="text-foreground">{row().slice(start(), sweep())}</Text>{row().slice(sweep())}
          </Text>}
        </Each>
      </If>
    </View>
  );
}

export function Welcome(props: {
  store: DshStore;
  columns: () => number;
  rows: () => number;
  scrollTop: () => number;
  started: () => boolean;
  onSessions: () => void;
}) {
  const { store } = props;
  const layout = computed(() => resolveWelcomeLayout(props.columns(), props.rows()));
  const lang = () => store.settings().lang;
  const version = appInfo().version;
  const details = computed(() => {
    const session = store.transcript();
    const model = store.currentModel();
    const id = store.activeSessionId() ? session.model : store.settings().defaultModel;
    const effort = store.activeSessionId() ? session.effort : store.settings().defaultEffort;
    return welcomeInfo(layout().textColumns, lang(), model ? store.modelKey(model) : id,
      effort, session.cwd ?? "", tuiTips(lang())[0]);
  });
  // A task freezes the settled logo. A history resume starts in this state,
  // without spending time on an intro above the current scroll position.
  const active = computed(() => !props.started() && !store.overlay() && props.scrollTop() < layout().height * CELL_HEIGHT);
  return (
    <View testID="tui-welcome" style={{ paddingVertical: layout().margin * CELL_HEIGHT }}>
      <Button onPress={props.onSessions} focusable={false}>
        <If when={layout().details}>
          <Text class={plain} style={line}>✦ dsh-nsh<Text class="text-muted-foreground">{version ? `  v${version}` : ""}</Text></Text>
        </If>
        <Wordmark big={() => layout().big} columns={() => layout().textColumns} intro={active} />
      </Button>
      <If when={layout().details}>
        <Text class={plain} testID="tui-welcome-model" style={line}>
          {details().name}<Text class="text-muted-foreground">{details().effort}</Text>
        </Text>
        <Text class={muted} testID="tui-welcome-cwd" style={line}>{details().cwd}</Text>
        <Button focusable={false} testID="tui-welcome-tip" onPress={() => store.executeSlashCommand("/tips")}>
          <Text class={muted} style={line}>{details().prefix}<Text class="text-foreground">{details().tip}</Text></Text>
        </Button>
        <Button focusable={false} testID="tui-welcome-more" onPress={() => store.executeSlashCommand("/tips")}>
          <Text class={muted} style={line}>{details().more}</Text>
        </Button>
      </If>
    </View>
  );
}
