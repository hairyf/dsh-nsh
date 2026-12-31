/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/components/list-view.tsx */
import { effect, signal, Text, View } from 'nsh'
import { createQuery } from 'nsh-query'
import { getApiSupermeshTicket } from '../../../apis'
import type { GetApiSupermeshTicketResponse } from '../../../apis/index.type'
import { Empty } from '../../../components/empty'
import { TasksIcon } from '../../../components/icons'
import { Pagination } from '../../../components/pagination'
import { alpha, colors, smColor } from '../../../components/primitives'
import { keys } from '../../../config/query-keys'
import { useTranslation } from '../../../hooks/use-translation'
import { Row } from './row'

const PAGE_SIZE = 10

export function TicketListView(props: { filterParams: Record<string, string> }) {
  const { t } = useTranslation()
  const page = signal(1)
  const previous = signal<GetApiSupermeshTicketResponse | undefined>(undefined)
  const filterKey = () => JSON.stringify(props.filterParams)

  effect(() => {
    filterKey()
    page.set(1)
  })

  const query = createQuery(() => ({
    queryKey: keys.ticketPage(page(), PAGE_SIZE, props.filterParams),
    queryFn: () => getApiSupermeshTicket({
      ...props.filterParams,
      page: String(page()),
      pageSize: String(PAGE_SIZE),
    }),
    refetchInterval: 4_000,
  }))

  effect(() => {
    if (query.data) previous.set(query.data)
  })

  const data = () => query.data ?? previous()
  const items = () => data()?.data ?? []
  const total = () => data()?.total ?? 0
  const pageCount = () => Math.max(1, Math.ceil(total() / PAGE_SIZE))
  const refreshedAt = () => (query.dataUpdatedAt ? new Date(query.dataUpdatedAt).toISOString() : null)

  return (
    <If
      when={!query.error}
      else={
        <View style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: alpha(smColor('red'), 0.4),
          paddingHorizontal: 16,
          paddingVertical: 12,
        }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: smColor('red') }}>
            {query.error instanceof Error ? query.error.message : t('commonError')}
          </Text>
        </View>
      }
    >
      <If
        when={!(query.isPending && !data())}
        else={
          <Text style={{ paddingVertical: 24, textAlign: 'center', fontSize: 12, color: colors.faint }}>
            {t('commonLoading')}
          </Text>
        }
      >
        <View style={{ gap: 12 }}>
          <If
            when={items().length > 0}
            else={
              <Empty
                title={t('overviewTasksEmpty')}
                description={t('overviewTasksEmptyDescription')}
                icon={<TasksIcon size={28} tintColor={colors.faint} />}
              />
            }
          >
            <View style={{
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              overflow: 'hidden',
            }}>
              <Each of={items()} key={task => task.id}>
                {(task, idx) => (
                  <View style={{ borderTopWidth: idx() === 0 ? 0 : 1, borderTopColor: colors.line }}>
                    <Row task={task()} refreshedAt={refreshedAt()} queue={data()?.queue} />
                  </View>
                )}
              </Each>
            </View>
          </If>
          <Pagination page={page()} pageCount={pageCount()} onChange={next => page.set(next)} />
        </View>
      </If>
    </If>
  )
}
