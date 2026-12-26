/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/section.tsx */
import { Text, View, type JSX } from "nsh";
import { colors } from "../../../../components/primitives";

export function Section(props: {
  title: string;
  description?: string;
  children?: JSX.Element;
}) {
  return (
    <View style={{
      minWidth: 0,
      overflow: "hidden",
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    }}>
      <View style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        paddingHorizontal: 20,
        paddingVertical: 10,
      }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{props.title}</Text>
          <If when={!!props.description}>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>{props.description!}</Text>
          </If>
        </View>
      </View>
      <View style={{ minWidth: 0, gap: 16, padding: 20 }}>
        {props.children}
      </View>
    </View>
  );
}
