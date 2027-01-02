import { useDshContext } from "../../../hooks/use-dsh-context";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/components/summary.tsx */
import { Text, View } from 'nsh'
import type { GetApiSupermeshTicketCountResponse } from '../../../apis/index.type'
import { colors, Press, smColor } from '../../../components/primitives'
import { useActions, useStore } from '../../../hooks/use-store'
import { useTranslation } from '../../../hooks/use-translation'
import type { TicketStatusFilter } from '../model'

export function TicketSummary(props: { counts: GetApiSupermeshTicketCountResponse }) {
  const columns = () => ctx.contentWidth() >= 740 ? 4 : 2;
  const ctx = useDshContext();
  const { t } = useTranslation()
  const { setTicketFilters, setTicketViewMode } = useActions()
  const selected = () => useStore(state => state.ticket.filters.status)
  const cards = (): { value: TicketStatusFilter, label: string, count: number, color: string }[] => [
    { value: 'all', label: t('ticketSummaryAll'), count: props.counts.all, color: colors.text },
    { value: 'in_progress', label: t('overviewInProgress'), count: props.counts.inProgress, color: smColor('blue') },
    { value: 'done', label: t('overviewCompleted'), count: props.counts.completed, color: smColor('green') },
    { value: 'blocked', label: t('overviewBlocked'), count: props.counts.blocked, color: smColor('red') },
  ]

  return (
    <View
      accessibilityLabel={t('ticketSummary')}
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}
    >
      <Each of={cards()} key={c => c.value}>
        {card => {
          const active = () => selected() === card().value
          return (
            <Press
              hoverStyle={{ backgroundColor: colors.raised }}
              onPress={() => {
                setTicketFilters({ status: card().value })
                setTicketViewMode('list')
              }}
              style={{
                width: Math.max(0, (ctx.contentWidth() + 12) / columns() - 12),
                minWidth: 0,
                gap: 8,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: active() ? smColor('blue') : colors.border,
                backgroundColor: colors.surface,
                paddingHorizontal: 16,
                paddingVertical: 14,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: card().color }} />
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{card().label}</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                <Text style={{ fontSize: 26, lineHeight: 32, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] }}>
                  {String(card().count)}
                </Text>
                <Text style={{ fontSize: 12, color: colors.faint }}>{t('ticketItemsUnit')}</Text>
              </View>
            </Press>
          )
        }}
      </Each>
    </View>
  )
}
