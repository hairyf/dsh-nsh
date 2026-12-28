import { cleanup, effect, keymap, signal, Text, View, type ViewRef } from "nsh";
import { Button, Progress } from "nsh/base";
import { buttonLabel, buttonLook } from "../../components/gallery-ui/look/button";
import { listRow } from "../../components/gallery-ui/look/surface";
import { TuiInput, type TuiInputRef } from "../ui/tui-input";
import type { DshStore } from "../../shared/app-store";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { imageInspectorOpen } from "../prompt/image-inspector";
import type { TuiScene } from "../types/navigation";
import { cellWidth, truncateCells } from "../utils/cells";
import type { SidePanel } from "./controller";

export interface Surface {
  store: DshStore;
  panel: SidePanel;
  t: (en: string, zh: string) => string;
  width: () => number;
  rows: () => number;
  scroll: (by: number) => void;
  hint: (text: string) => void;
  onScene?: (scene: TuiScene) => void;
  onOpenTrajectory: () => void;
}

export function action(ctx: Surface, name: string, args: Record<string, unknown>) {
  const sessionId = ctx.store.activeSessionId();
  if (!sessionId) {
    ctx.store.showNotice(ctx.t("No session", "尚无会话"), ctx.t("Start a session first.", "请先开始会话。"), "warning");
    return null;
  }
  const result = ctx.store.call(name, { ...args, sessionId });
  if (result !== null) ctx.store.refreshActiveTranscript();
  return result;
}

export function bindSurface(ctx: Surface, hint: () => string, keys: (key: string) => boolean) {
  effect(() => { ctx.hint(hint()); });
  ctx.panel.bind(key => {
    if (keys(key)) return true;
    if (key === "up" || key === "down") ctx.scroll(key === "up" ? -1 : 1);
    else if (key === "pageup" || key === "pagedown") ctx.scroll((key === "pageup" ? -1 : 1) * Math.max(1, ctx.rows() - 1));
    else if (key === "home" || key === "end") ctx.scroll(key === "home" ? -Infinity : Infinity);
    else return false;
    return true;
  });
}

export function cursorFor(length: () => number) {
  const index = signal(0);
  const clamp = (value: number) => Math.max(0, Math.min(length() - 1, value));
  const current = () => clamp(index());
  const select = (value: number) => index.set(clamp(value));
  const move = (key: string, page = 0) => {
    if (key === "up" || key === "down") select(current() + (key === "up" ? -1 : 1));
    else if (key === "home" || key === "end") select(key === "home" ? 0 : length() - 1);
    else if (page && (key === "pageup" || key === "pagedown")) select(current() + (key === "pageup" ? -page : page));
    else return false;
    return true;
  };
  return { current, select, move };
}

export function Line(props: { text: string; dim?: boolean; bold?: boolean; wrap?: boolean }) {
  return <Text class={`text-xs font-mono ${props.dim ? "text-muted-foreground" : "text-foreground"} ${props.bold ? "font-bold" : ""} ${props.wrap ? "" : "truncate"}`}>{props.text}</Text>;
}

export function Section(props: { ctx: Surface; title: string }) {
  return <View style={{ marginTop: CELL_HEIGHT }}>
    <Line dim text={`─ ${props.title} ${"─".repeat(Math.max(0, props.ctx.width() - cellWidth(props.title) - 3))}`} />
  </View>;
}

export function Meter(props: { value: number; label: string }) {
  return <Progress value={props.value} accessibilityLabel={props.label} />;
}

export function Press(props: {
  ctx: Surface;
  text: string;
  run: () => void;
  testID?: string;
  danger?: boolean;
}) {
  const variant = () => (props.danger ? "danger" : "ghost");
  return (
    <Button
      focusable={false}
      accessibilityLabel={props.text}
      testID={props.testID}
      {...buttonLook(variant)}
      onPress={() => {
        props.ctx.panel.focusPanel();
        props.run();
      }}
    >
      <Text style={buttonLabel(variant)}>{props.text}</Text>
    </Button>
  );
}

export function Row(props: { ctx: Surface; selected: boolean; label: string; detail?: string; run: () => void; testID?: string }) {
  let ref: ViewRef | undefined;
  effect(() => {
    if (props.selected && props.ctx.panel.focused()) ref?.reveal({ vertical: "nearest", animated: false });
  });
  return (
    <Button
      focusable={false}
      selected={props.selected}
      ref={(node) => {
        ref = node;
      }}
      testID={props.testID}
      {...listRow({ style: { flexDirection: "column", alignItems: "stretch", gap: 0 } })}
      onPress={() => {
        props.ctx.panel.focusPanel();
        props.run();
      }}
    >
      <Line
        text={`${props.selected ? "› " : "  "}${truncateCells(props.label, props.ctx.width() - 2)}`}
      />
      <If when={!!props.detail}>
        <Line dim text={`  ${props.detail}`} />
      </If>
    </Button>
  );
}

export function Editor(props: {
  ctx: Surface; testID: string; placeholder: string; value: string; onChange: (v: string) => void;
  submit: () => void; label: string; focus?: boolean; register?: (focus: () => void) => void;
}) {
  let ref: TuiInputRef | undefined;
  const panel = props.ctx.panel;
  const selection = signal({ start: props.value.length, end: props.value.length });
  effect(() => {
    if (
      !panel.editing() ||
      !panel.focused() ||
      props.ctx.store.overlay() ||
      imageInspectorOpen(props.ctx.store)
    )
      return;
    const cycle = (delta: number) => {
      panel.leaveInput();
      panel.cycle(delta);
    };
    const bindings: Record<string, () => void> = {
      "shift+left": () => cycle(-1),
      "shift+right": () => cycle(1),
    };
    const { start, end } = selection();
    if (start === end && start === 0) bindings.left = bindings["shift+left"];
    if (start === end && end === props.value.length) bindings.right = bindings["shift+right"];
    return keymap.bind(bindings, { when: "always", overFocused: true });
  });
  props.register?.(() => ref?.focus());
  cleanup(() => {
    if (ref) panel.detachInput(ref.node);
  });
  return (
    <View class="flex-row items-center" style={{ gap: CELL_WIDTH }}>
      <TuiInput
        ref={(node) => {
          ref = node;
        }}
        testID={props.testID}
        autoFocus={props.focus}
        class="flex-1"
        placeholder={props.placeholder}
        value={props.value}
        onChange={(e) => props.onChange(e.value)}
        onSelectionChange={(range) => selection.set(range)}
        onSubmit={props.submit}
        onFocus={() => {
          if (ref) {
            panel.attachInput(ref.node);
            ref.reveal({ vertical: "nearest", animated: false });
          }
        }}
        onBlur={() => {
          if (ref) panel.detachInput(ref.node);
        }}
      />
      <Press ctx={props.ctx} text={props.label} run={props.submit} />
    </View>
  );
}
