/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/components/board-column.tsx */
import { effect, signal, Text, View } from 'nsh'
import { createQuery } from 'nsh-query'
import { getApiSupermeshTicket } from '../../../apis'
import { alpha, Button, colors, smColor, Tag } from '../../../components/primitives'
import { keys } from '../../../config/query-keys'
import { useTranslation } from '../../../hooks/use-translation'
import type { TicketBoardStatus } from '../model'
import { BoardCard } from './board-card'

const INITIAL_PAGE_SIZE = 30
const PAGE_SIZE_STEP = 20

export function BoardColumn(props: {
  status: TicketBoardStatus
  title: string
  dotColor: string
  count?: number
  filterParams: Record<string, string>
}) {
  const { t } = useTranslation()
  const pageSize = signal(INITIAL_PAGE_SIZE)
  const filterKey = () => JSON.stringify(props.filterParams)

  effect(() => {
    filterKey()
    pageSize.set(INITIAL_PAGE_SIZE)
  })

  const query = createQuery(() => ({
    queryKey: keys.ticketBoardPages(props.status, pageSize(), props.filterParams),
    queryFn: () => getApiSupermeshTicket({
      ...props.filterParams,
      status: props.status,
      page: '1',
      pageSize: String(pageSize()),
    }),
    refetchInterval: props.status === 'running' || props.status === 'queued' || props.status === 'ready' ? 4_000 : 30_000,
  }))

  const items = () => {
    const raw = query.data?.data ?? []
    return [...new Map(raw.map(task => [task.id, task] as const)).values()]
  }
  const total = () => query.data?.total ?? props.count
  const remaining = () => {
    const tot = total()
    return tot === undefined ? 0 : Math.max(0, tot - items().length)
  }
  const refreshedAt = () => (query.dataUpdatedAt ? new Date(query.dataUpdatedAt).toISOString() : null)

  return (
    <View
      accessibilityLabel={props.title}
      style={{
        width: 340,
        flexShrink: 0,
        gap: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: alpha(colors.well, 0.55),
        padding: 12,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0, flexShrink: 1 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, flexShrink: 0, backgroundColor: props.dotColor }} />
          <Text style={{ fontSize: 12, lineHeight: 18, fontWeight: '600', color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
            {props.title}
          </Text>
        </View>
        <If when={total() !== undefined}>
          <Tag tone={props.status === 'ready' && (total() ?? 0) > 0 ? 'warn' : 'quiet'}>
            {String(total() ?? 0)}
          </Tag>
        </If>
      </View>

      <If when={!!query.error}>
        <View style={{
          borderRadius: 10,
          borderWidth: 1,
          borderColor: alpha(smColor('red'), 0.4),
          paddingHorizontal: 12,
          paddingVertical: 8,
        }}>
          <Text style={{ fontSize: 12, color: smColor('red') }}>
            {query.error instanceof Error ? query.error.message : t('commonError')}
          </Text>
        </View>
      </If>

      <If when={query.isPending && !query.data}>
        <Text style={{ paddingVertical: 16, paddingHorizontal: 8, textAlign: 'center', fontSize: 12, color: colors.faint }}>
          {t('commonLoading')}
        </Text>
      </If>

      <If when={!query.isPending && !query.error && items().length === 0}>
        <View style={{
          borderRadius: 10,
          borderWidth: 1,
          borderStyle: 'dashed',
          borderColor: colors.border,
          paddingHorizontal: 12,
          paddingVertical: 24,
          alignItems: 'center',
        }}>
          <Text style={{ fontSize: 12, color: colors.faint }}>{t('ticketBoardEmptyColumn')}</Text>
        </View>
      </If>

      <If when={items().length > 0}>
        <View style={{ gap: 10 }}>
          <Each of={items()} key={task => task.id}>
            {task => <BoardCard task={task()} refreshedAt={refreshedAt()} />}
          </Each>
          <If when={remaining() > 0}>
            <Button
              size="small"
              variant="ghost"
              disabled={query.isFetching}
              label={query.isFetching ? t('commonLoading') : t('ticketBoardLoadMore', { count: remaining() })}
              onPress={() => pageSize.update(n => n + PAGE_SIZE_STEP)}
            />
          </If>
        </View>
      </If>
    </View>
  )
}
