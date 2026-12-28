import {
  cleanup,
  computed,
  Image,
  keymap,
  linkedSignal,
  signal,
  Text,
  View,
  windowSize,
  type Signal,
} from "nsh";
import { Button, Dialog } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { localized } from "../utils/locale";
import { geometry, initialView, inspect, levels, viewerBytes, type Size } from "./image-inspection";

// Dialog covers views, but not app-level keymap bindings. Track both draft and
// transcript previews independently of store.overlay(), which resets selection.
const inspectors = new WeakMap<DshStore, Signal<number>>();
function inspectorCount(store: DshStore) {
  let count = inspectors.get(store);
  if (!count) {
    count = signal(0);
    inspectors.set(store, count);
  }
  return count;
}
export function imageInspectorOpen(store: DshStore) {
  return inspectorCount(store)() > 0;
}

export function ImageInspector(props: { store: DshStore; src: () => string; close: () => void; step?: (delta: number) => void }) {
  const count = inspectorCount(props.store);
  count.update((n) => n + 1);
  cleanup(() => count.update((n) => n - 1));
  const t = (en: string, zh: string) => localized(props.store.settings().lang, en, zh);
  const size = linkedSignal((): Size | null => { props.src(); return null; });
  const view = linkedSignal(() => { props.src(); return initialView; });
  const failed = linkedSignal((): boolean => { props.src(); return false; });
  const pending = signal(false);
  const error = signal(false);
  let disposed = false;
  cleanup(() => { disposed = true; });
  const port = computed(() => ({ width: Math.max(CELL_WIDTH, windowSize().width - CELL_WIDTH * 2),
    height: Math.max(CELL_HEIGHT, windowSize().height - CELL_HEIGHT * 5) }));
  const frame = computed(() => geometry(view(), size() ?? port(), port()).style);
  const zoom = (level: number, x = 0, y = 0) => {
    const natural = size();
    if (natural) view.set(inspect(view(), natural, port(), level, x, y));
  };
  const pan = (x: number, y: number) => zoom(view().level, x, y);
  const more = () => zoom(view().level + 1);
  const less = () => zoom(view().level - 1);
  const fit = () => zoom(0);
  const step = (delta: number) => { if (!pending()) { error.set(false); props.step?.(delta); } };
  const horizontal = (delta: number) => view().level || !props.step ? pan(delta, 0) : step(delta);
  async function openOriginal() {
    if (disposed || pending()) return;
    const bytes = viewerBytes(props.src());
    if (!bytes) { error.set(true); return; }
    pending.set(true);
    error.set(false);
    try {
      const opened = await props.store.requestAsync<boolean>("clipboard/viewImage", bytes);
      if (!disposed && !opened) error.set(true);
    } catch { if (!disposed) error.set(true); }
    finally { if (!disposed) pending.set(false); }
  }
  const open = () => {
    void openOriginal();
  };
  keymap.bind(
    {
      escape: props.close,
      enter: props.close,
      "ctrl+c": props.close,
      o: open,
      "shift+o": open,
      plus: more,
      "shift+plus": more,
      minus: less,
      "0": fit,
      f: fit,
      "1": () => zoom(1),
      "2": () => zoom(2),
      "4": () => zoom(3),
      "8": () => zoom(4),
      left: () => horizontal(-1),
      right: () => horizontal(1),
      up: () => pan(0, -1),
      down: () => pan(0, 1),
    },
    { when: "always", overFocused: true },
  );
  const control = (text: string, press: () => void) => (
    <Button focusable={false} onPress={press}>
      <Text>{text}</Text>
    </Button>
  );
  return (
    <Dialog
      open
      animation="none"
      testID="tui-image-inspector"
      class="bg-background"
      backdropClass="bg-background"
      accessibilityLabel={t("Image preview", "图片预览")}
      onOpenChange={({ open }) => {
        if (!open) props.close();
      }}
    >
      <View style={{ width: port().width }}>
        <Button
          focusable={false}
          accessibilityLabel={t("Zoom image", "缩放图片")}
          style={{ height: port().height, overflow: "hidden" }}
          onPress={() => (view().level === 4 ? fit() : more())}
        >
          <Image
            src={props.src()}
            testID="tui-image-zoom"
            onLoad={({ size: s }) => {
              if (s.width && s.height) size.set(s);
            }}
            onError={() => failed.set(true)}
            style={{ position: "absolute", ...frame(), objectFit: "contain" }}
          />
          <If when={failed()}>
            <Text class="text-xs font-mono text-muted-foreground">
              {t("Preview unavailable", "无法预览")}
            </Text>
          </If>
        </Button>
        <View style={{ flexDirection: "row", columnGap: CELL_WIDTH, flexWrap: "wrap" }}>
          <Text class="text-xs font-mono text-muted-foreground">
            {view().level ? `${levels[view().level]}×` : t("Fit", "适应")}
          </Text>
          {control("−", less)}
          {control("+", more)}
          {control("1:1", () => zoom(1))}
          {control(t("Fit [0]", "适应 [0]"), fit)}
          {control("←", () => horizontal(-1))}
          {control("↑", () => pan(0, -1))}
          {control("↓", () => pan(0, 1))}
          {control("→", () => horizontal(1))}
          <If when={!!props.step}>
            {control("‹", () => step(-1))}
            {control("›", () => step(1))}
          </If>
          <Button testID="tui-image-original" focusable={false} onPress={open}>
            <Text>{pending() ? "…" : t("Original [O]", "原图 [O]")}</Text>
          </Button>
          {control("Esc ×", props.close)}
        </View>
        <If when={error()}>
          <Text class="text-xs font-mono text-muted-foreground">
            {t("Could not open original", "无法打开原图")}
          </Text>
        </If>
      </View>
    </Dialog>
  );
}
