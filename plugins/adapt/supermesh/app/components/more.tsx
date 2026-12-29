/* Adapted from omdsh-dev/dsh-supermesh src/client/components/more.tsx */
import { signal, Text, View, type JSX } from "nsh";
import { useTranslation } from "../hooks/use-translation";
import { Icon, Press, smColor } from "./primitives";

export function More(props: { children: JSX.Element; height?: number }) {
  const { t } = useTranslation();
  const expanded = signal(false);
  const measured = signal(0);
  const height = () => props.height ?? 120;
  const long = () => measured() > height();
  const clipped = () => long() && !expanded();
  const fade = () => Math.min(80, height() * 2 / 3);
  return (
    <View class="group/more" style={{ position: "relative", minWidth: 0 }}>
      <View style={{
        overflow: "hidden",
        maxHeight: expanded() ? undefined : height(),
        maskImage: clipped()
          ? `linear-gradient(to bottom, black ${height() - fade()}px, transparent ${height() - 24}px)`
          : undefined,
      }}>
        {/* Measure the unconstrained body, not the clipped viewport. */}
        <View style={{ flexShrink: 0, minWidth: 0 }} onLayout={({ bounds }) => measured.set(bounds.size.height)}>
          {props.children}
        </View>
      </View>
      <If when={long()}>
        <View
          style={
            clipped()
              ? { position: "absolute", bottom: 4, alignSelf: "center" }
              : { marginTop: 8, alignSelf: "center" }
          }
        >
          <Press
            group
            onPress={() => expanded.update((v) => !v)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: 4,
            }}
          >
            <Text
              class="underline"
              style={{ fontSize: 13, lineHeight: 20, color: smColor("blue") }}
            >
              {t(expanded() ? "commonCollapse" : "ticketExpandMessage")}
            </Text>
            <Icon
              name={expanded() ? "chevron-up" : "chevron-down"}
              size={13}
              tint={smColor("blue")}
            />
          </Press>
        </View>
      </If>
    </View>
  );
}
