/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/components/empty.tsx */
import { Text, View, type JSX, type ViewStyle } from "nsh";
import { colors } from "./primitives";

export function Empty(props: {
  title: string | JSX.Element;
  description?: string | JSX.Element;
  icon?: JSX.Element;
  children?: JSX.Element;
  compact?: boolean;
  inline?: boolean;
  style?: ViewStyle;
}) {
  if (props.inline) {
    return (
      <View style={[{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }, props.style ?? null]}>
        {props.icon}
        <Text style={{ fontSize: 13, color: colors.muted }}>{props.title}</Text>
        <If when={!!props.description}><Text style={{ fontSize: 12, color: colors.faint }}>{props.description}</Text></If>
        {props.children}
      </View>
    );
  }
  return (
    <View style={[
      props.compact
        ? { gap: 4, alignItems: "flex-start" }
        : { minHeight: 136, alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 20, paddingVertical: 28 },
      props.style ?? null,
    ]}>
      <If when={!!props.icon}><View style={{ opacity: 0.6, marginBottom: 2 }}>{props.icon}</View></If>
      <Text style={{
        fontSize: props.compact ? 13 : 14,
        fontWeight: props.compact ? "400" : "500",
        color: colors.muted,
        textAlign: props.compact ? "left" : "center",
      }}>
        {props.title}
      </Text>
      <If when={!!props.description}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint, maxWidth: 420, textAlign: props.compact ? "left" : "center" }}>
          {props.description}
        </Text>
      </If>
      {props.children}
    </View>
  );
}
