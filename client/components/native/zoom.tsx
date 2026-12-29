import { keymap, platform, Scroll, signal, View, windowSize, type JSX } from "nsh";

// NSH 0.11 exposes AppView::set_ui_scale only to embedding hosts. Keep the
// desktop shell's layout and breakpoints in the same logical coordinates.
const percent = signal(100);
export const interfaceScale = () => percent() / 100;

export function viewport() {
  const size = windowSize();
  const scale = interfaceScale();
  return { width: size.width / scale, height: size.height / scale };
}

export function ZoomRoot(props: { children: JSX.Element }) {
  if (!platform.desktop) return <View style={{ flex: 1 }}>{props.children}</View>;
  const frame = signal(windowSize());
  const contentSize = () => ({
    width: frame().width / interfaceScale(),
    height: frame().height / interfaceScale(),
    flexShrink: 0,
  });
  // Scroll zoom participates in native hit testing and popup anchor measurement.
  return (
    <Scroll
      style={{ flex: 1 }}
      onLayout={({ bounds }) => frame.set(bounds.size)}
      minimumZoomScale={0.7}
      maximumZoomScale={1.5}
      centerContent
      zoomScale={interfaceScale()}
      zoomable={false}
      scrollable={false}
      scrollbar={false}
      bounces={false}
      bouncesZoom={false}
    >
      <View style={contentSize()}>{props.children}</View>
    </Scroll>
  );
}

export function bindZoom() {
  const enlarge = () => percent.update((value) => Math.min(150, value + 10));
  const shrink = () => percent.update((value) => Math.max(70, value - 10));
  const reset = () => percent.set(100);
  const bindings: Record<string, () => void> = {};
  for (const modifier of platform.os === "macos" ? ["cmd", "ctrl"] : ["ctrl"]) {
    bindings[modifier + "+plus"] = enlarge;
    bindings[modifier + "+shift+plus"] = enlarge;
    bindings[modifier + "+minus"] = shrink;
    bindings[modifier + "+0"] = reset;
  }
  return keymap.bind(bindings, { when: "always", repeat: true, overFocused: true });
}
