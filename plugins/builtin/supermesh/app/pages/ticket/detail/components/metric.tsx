/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/metric.tsx */
import { Text, View, type JSX } from 'nsh'
import { colors } from '../../../../components/primitives'

export function Metric(props: { width: number; label: string; icon: JSX.Element; children?: JSX.Element }) {
  return (
    <View
      style={{
        width: props.width,
        minWidth: 0,
        minHeight: 60,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        paddingHorizontal: 12,
        paddingVertical: 12,
      }}
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 8,
          backgroundColor: colors.raised,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {props.icon}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ fontSize: 12, lineHeight: 16, color: colors.muted }}>{props.label}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {props.children}
        </View>
      </View>
    </View>
  )
}
