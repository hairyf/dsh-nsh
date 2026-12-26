/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/section.tsx */
import { Text, View, type JSX } from 'nsh'
import { colors, smColor } from '../../../../components/primitives'

export function Section(props: { title: string; meta?: JSX.Element; children?: JSX.Element }) {
  return (
    <View style={{
      minWidth: 0,
      gap: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      paddingHorizontal: 16,
      paddingVertical: 16,
    }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <View style={{ width: 2.5, height: 12, borderRadius: 2, backgroundColor: smColor('blue'), flexShrink: 0 }} />
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: colors.text }}>{props.title}</Text>
        {props.meta}
      </View>
      {props.children}
    </View>
  )
}
