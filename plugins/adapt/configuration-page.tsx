import { type JSX, Scroll, View, Text } from "nsh";
import { Button, colors } from "../../client/components/gallery-ui";
import { Actions, Note } from "../../client/app/pages/layout";
export function ConfigurationPage(p: {
  id: string;
  compact: boolean;
  title: string;
  description: string;
  refreshLabel: string;
  busy: boolean;
  refresh: () => void;
  backLabel: string;
  back: () => void;
  children: JSX.Element;
}) {
  return (
    <Scroll
      testID={`app-${p.id}-page`}
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: colors.background }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 900,
          alignSelf: "center",
          paddingHorizontal: p.compact ? 16 : 32,
          paddingTop: p.compact ? 18 : 36,
          paddingBottom: 70,
          gap: p.description ? 28 : 12,
        }}
      >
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
            <Text style={{ fontSize: p.description ? 18 : 14, lineHeight: p.description ? 26 : 20, fontWeight: p.description ? "500" : "600", color: colors.text }}>
              {p.title}
            </Text>
            <If when={!!p.description}><Note text={p.description} /></If>
          </View>
          <Button
            variant="secondary"
            size={p.description ? "regular" : "small"}
            label={p.refreshLabel}
            disabled={p.busy}
            onPress={p.refresh}
          />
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
