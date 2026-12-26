/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/components/more.tsx */
import { signal, Text, View, type JSX } from "nsh";
import { useTranslation } from "../hooks/use-translation";
import { Press, smColor } from "./primitives";

export function More(props: { children: JSX.Element; height?: number }) {
  const { t } = useTranslation();
  const expanded = signal(false);
  const h = () => props.height ?? 120;
  return (
    <View style={{ gap: 4 }}>
      <View style={!expanded() ? { maxHeight: h(), overflow: "hidden" } : undefined}>
        {props.children}
      </View>
      <View style={{ alignItems: "center" }}>
        <Press onPress={() => expanded.update(v => !v)} style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
          <Text style={{ fontSize: 12, color: smColor("blue") }}>
            {t(expanded() ? "commonCollapse" : "ticketExpandMessage")}
          </Text>
        </Press>
      </View>
    </View>
  );
}
