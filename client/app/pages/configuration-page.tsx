import { type JSX, platform, Scroll, View, Text } from "nsh";
import { Button, buttonLabel, dialogTitle, toastTitle } from "../../components/gallery-ui";
import { pageTop, Actions, Note } from "./layout";
export function ConfigurationPage(p: {
  id: string;
  compact: boolean;
  title: string;
  inlineTitle?: string;
  description: string;
  refreshLabel: string;
  busy: boolean;
  refresh: () => void;
  backLabel: string;
  back: () => void;
  children: JSX.Element;
}) {
  const Refresh = () => (
    <Button
      variant="secondary"
      size={p.description && !p.inlineTitle ? "regular" : "small"}
      label={p.refreshLabel}
      disabled={p.busy}
      onPress={p.refresh}
    />
  );
  if (p.inlineTitle) {
    return (
      <View testID={`app-${p.id}-page`} style={{ marginTop: 24, gap: 12 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <Text style={buttonLabel()}>{p.inlineTitle}</Text>
          <Refresh />
        </View>
        {p.children}
      </View>
    );
  }
  return (
    <Scroll
      testID={`app-${p.id}-page`}
      keyboardShouldPersistTaps="handled"
      class="bg-background" style={{ flex: 1 }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 900,
          alignSelf: "center",
          paddingHorizontal: p.compact ? 16 : 32,
          paddingTop: pageTop(p.compact ? 18 : 36),
          paddingBottom: 70,
          gap: p.description ? 28 : 12,
        }}
      >
        <View style={{ gap: 6 }}>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: p.description ? 10 : 8,
              minHeight: p.description ? 0 : 38,
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <View style={{ gap: 6, maxWidth: "100%" }}>
              <Text style={p.description ? dialogTitle() : toastTitle()}>{p.title}</Text>
              <If when={!platform.desktop && !!p.description}>
                <Note text={p.description} />
              </If>
            </View>
            <Refresh />
          </View>
          <If when={platform.desktop && !!p.description}>
            <Note text={p.description} />
          </If>
        </View>
        <Actions>
          <Button
            testID={`${p.id}-back`}
            icon="back"
            variant="ghost"
            label={p.backLabel}
            onPress={p.back}
          />
        </Actions>
        {p.children}
      </View>
    </Scroll>
  );
}
