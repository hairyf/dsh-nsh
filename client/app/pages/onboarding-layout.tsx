import { viewport as windowSize } from "../../components/native/zoom";
import { type JSX, platform, Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { colors, Spinner } from "../../components/gallery-ui/index";
import { buttonGlyph, buttonLabel, buttonLook, type ButtonLookOptions } from "../../components/gallery-ui/look/button";

// .next-onboarding-next uses a 42px action on either side of the breakpoint.
export function SlideAction(p: {
  testID: string;
  label: string;
  busy?: boolean;
  onPress: () => void;
}) {
  const options: ButtonLookOptions = {
    size: "large",
    busy: () => p.busy,
    style: { height: 42, paddingHorizontal: 20 },
  };
  return (
    <Button
      testID={p.testID}
      accessibilityLabel={p.label}
      onPress={() => !p.busy && p.onPress()}
      {...buttonLook("primary", options)}
    >
      <If when={p.busy}>
        <Spinner {...buttonGlyph("primary", options)} />
      </If>
      <Text
        style={{
          ...buttonLabel("primary", options),
          paddingBottom: platform.os === "windows" ? 2 : 0,
        }}
      >
        {p.label}
      </Text>
    </Button>
  );
}

// dsh-desktop-next/native-ui/onboarding.css: .next-onboarding-main, slide and copy.
export const wideSlide = () => windowSize().width > 760;
const clamp = (min: number, ratio: number, max: number) => Math.max(min, Math.min(max, ratio * windowSize().width));
const heading = () => wideSlide() ? clamp(34, .044, 60) : 38;

export function OnboardingSlide(p: { panel: JSX.Element; title: string; children: JSX.Element; actions: JSX.Element }) {
  return <Scroll style={{ flex: 1 }} contentStyle={{ flexGrow: 1, justifyContent: "center", paddingVertical: wideSlide() ? 24 : 20,
    paddingHorizontal: wideSlide() ? clamp(32, .06, 80) : 32 }}>
    <View style={{ alignSelf: "center", width: "100%", maxWidth: wideSlide() ? 960 : 500,
      flexDirection: wideSlide() ? "row-reverse" : "column", gap: wideSlide() ? clamp(32, .05, 72) : 26 }}>
      <View style={{ flex: wideSlide() ? 1 : undefined, minWidth: wideSlide() ? 280 : 0, justifyContent: "center", alignItems: "center" }}>
        {p.panel}
      </View>
      <View style={{ flex: wideSlide() ? 1.15 : undefined, minHeight: wideSlide() ? Math.min(540, Math.max(0, windowSize().height - 160)) : 0,
        justifyContent: "center", gap: wideSlide() ? 32 : 26 }}>
        <View style={{ gap: 24 }}>
          <Text style={{ color: colors.text, fontSize: heading(), lineHeight: heading() * 1.22, fontWeight: "500", letterSpacing: -.045 * heading() }}>{p.title}</Text>
          {p.children}
        </View>
        <View style={{ alignItems: "flex-start", gap: 8 }}>{p.actions}</View>
      </View>
    </View>
  </Scroll>;
}

export function SlideDescription(p: { text: string }) {
  return <Text style={{ color: colors.muted, fontSize: 15, lineHeight: 28.5 }}>{p.text}</Text>;
}
