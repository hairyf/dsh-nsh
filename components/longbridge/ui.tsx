// Ported from references/nsh-longbridge-ai/app/ui.tsx @ 9073405601b8314596bcfbd18c2982fd7b2c96bb
import { cleanup, createAnimatedValue, Easing, effect, reduceMotion, signal, View, type JSX } from "nsh";
import { colors } from "../gallery-ui/index";
export { Button, Icon, isDark, finish } from "../gallery-ui/index";
export const c = {
  get bg() { return colors.background; }, get surface() { return colors.surface; },
  get elevated() { return colors.raised; }, get line() { return colors.line; },
  get blue() { return colors.accent; }, get accent() { return colors.accentFill; },
  get onAccent() { return colors.onAccent; }, get text() { return colors.text; },
  get muted() { return colors.muted; }, get faint() { return colors.faint; },
};
const motion = () => !reduceMotion();
export function Enter(p: {
  children?: JSX.Element;
  delay?: number;
  style?: any;
  enabled?: boolean;
  distance?: number;
}) {
  const opacity = createAnimatedValue(motion() && p.enabled !== false ? 0 : 1);
  const y = createAnimatedValue(
    motion() && p.enabled !== false ? (p.distance ?? 22) : 0,
  );
  effect(() => {
    if (motion() && p.enabled !== false) {
      void opacity.timing(1, { duration: 420, delay: p.delay || 0 });
      void y.timing(0, {
        duration: 600,
        delay: p.delay || 0,
        easing: Easing.out(Easing.cubic),
      });
    } else {
      opacity.set(1);
      y.set(0);
    }
  });
  cleanup(() => {
    opacity.stop();
    y.stop();
  });
  return (
    <View style={{ ...p.style, opacity, transform: [{ translateY: y }] }}>
      {p.children}
    </View>
  );
}
export function copyFeedback() {
  const copied = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
  return {
    copied,
    confirm() {
      if (timer !== undefined) clearTimeout(timer);
      copied.set(true);
      timer = setTimeout(() => copied.set(false), 1800);
    },
  };
}
