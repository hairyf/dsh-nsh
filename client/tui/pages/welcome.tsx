import { appInfo, computed, effect, reduceMotion, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { CELL_HEIGHT, tuiTips } from "../config";
import { truncateCells } from "../utils/cells";
import { workspacePathLabel } from "../utils/labels";
import { SPLASH_TITLE, splashFrame } from "./launchpad-fonts";
import { resolveWelcomeLayout, welcomeInfo } from "./welcome-model";

const line = { height: CELL_HEIGHT, lineHeight: CELL_HEIGHT, numberOfLines: 1, flexShrink: 0 };
const plain = "font-mono text-xs text-foreground";
const muted = "font-mono text-xs text-muted-foreground";

const introduced = new WeakSet<DshStore>();

export function Wordmark(props: {
  store: DshStore;
  big: () => boolean;
  columns: () => number;
  intro?: () => boolean;
}) {
  const first = !introduced.has(props.store);
  introduced.add(props.store);
  const animate = computed(
    () =>
      first &&
      props.big() &&
      !reduceMotion() &&
      !props.store.draft() &&
      !props.store.overlay() &&
      !props.store.draftImages().length &&
      (props.intro?.() ?? true),
  );
  const progress = signal(first ? 0 : 1);
  effect(() => {
    if (!first) return;
    const start = Date.now();
    const timer = setInterval(() => {
      const next = animate() ? Math.min(1, (Date.now() - start) / 1100) : 1;
      progress.set(next);
      if (next === 1) clearInterval(timer);
    }, 45);
    return () => clearInterval(timer);
  });
  const frame = computed(() => splashFrame(animate() ? progress() : 1));
  return (
    <View testID="tui-wordmark" accessibilityLabel={SPLASH_TITLE} style={{ flexShrink: 0 }}>
      <If when={props.big()} else={<Text class={plain} style={line}>{truncateCells(SPLASH_TITLE, props.columns())}</Text>}>
        <Each of={frame().lines} key="index">
          {(row) => (
            <Text class={muted} style={{ ...line, fontWeight: 700 }}>
              <Text class="text-foreground">{row().slice(0, frame().edge)}</Text>
              {row().slice(frame().edge)}
            </Text>
          )}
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
  onOpen: () => void;
}) {
  const { store } = props;
  const layout = computed(() => resolveWelcomeLayout(props.columns(), props.rows()));
  const lang = () => store.settings().lang;
  const version = appInfo().version;
  const details = computed(() => {
    const cwd = workspacePathLabel(store.transcript().cwd ?? "", store.workspaces(), lang());
    return welcomeInfo(layout().textColumns, lang(), cwd, tuiTips(lang())[0]);
  });
  // A task freezes the settled logo. A history resume starts in this state,
  // without spending time on an intro above the current scroll position.
  const active = computed(() => !props.started() && !store.overlay() && props.scrollTop() < layout().height * CELL_HEIGHT);
  return (
    <View testID="tui-welcome" style={{ paddingVertical: layout().margin * CELL_HEIGHT }}>
      <Button testID="tui-welcome-open" onPress={props.onOpen} focusable={false}>
        <If when={layout().details}>
          <Text class={plain} style={line}>✦ dsh-nsh<Text class="text-muted-foreground">{version ? `  v${version}` : ""}</Text></Text>
        </If>
        <Wordmark
          store={store}
          big={() => layout().big}
          columns={() => layout().textColumns}
          intro={active}
        />
      </Button>
      <If when={layout().details}>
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
