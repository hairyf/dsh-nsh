/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/components/last-progress.tsx */
import { Text } from 'nsh'
import { colors, smColor } from '../../../components/primitives'
import { useTranslation } from '../../../hooks/use-translation'
import type { TimelineReportHighlight } from '../model'

export function TicketLastProgress(props: { highlight: TimelineReportHighlight | null }) {
  const { t } = useTranslation()
  const color = () => {
    const h = props.highlight
    if (!h) return colors.faint
    return h.kind === 'uncertainty'
      ? smColor('amber')
      : h.kind === 'action'
        ? smColor('blue')
        : colors.faint
  }
  const prefix = () => {
    const h = props.highlight
    if (!h) return ''
    return t(
      h.kind === 'uncertainty'
        ? 'ticketTimelineReportUncertaintyPrefix'
        : h.kind === 'action'
          ? 'ticketTimelineReportActionPrefix'
          : 'ticketTimelineReportProgressPrefix',
    )
  }
  return (
    <If when={!!props.highlight}>
      <Text style={{ fontSize: 11, lineHeight: 16, color: color(), numberOfLines: 1, maxWidth: '100%' }}>
        <Text style={{ fontWeight: '600', color: color() }}>{`${prefix()}: `}</Text>
        {props.highlight!.text}
      </Text>
    </If>
  )
}
