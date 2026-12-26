/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/components/workspace.tsx */
import { Scroll, Text, View } from 'nsh'
import { createQuery } from 'nsh-query'
import { getApiSupermeshTicketCount } from '../../../apis'
import { MaximizeIcon, MinimizeIcon } from '../../../components/icons'
import { colors, Press, Segmented, smColor } from '../../../components/primitives'
import { keys } from '../../../config/query-keys'
import { useDebouncedValue } from '../../../hooks/use-debounced-value'
import { useActions, useStore } from '../../../hooks/use-store'
import { useTranslation } from '../../../hooks/use-translation'
import type { TicketViewMode } from '../model'
import { BoardColumn } from './board-column'
import { Filters } from './filters'
import { TicketListView } from './list-view'
import { TicketSummary } from './summary'

const BOARD_COLUMNS = [
  { status: 'queued', label: 'ticketBoardColQueued', color: () => colors.faint },
  { status: 'running', label: 'ticketBoardColRunning', color: () => smColor('blue') },
  { status: 'ready', label: 'ticketBoardColReady', color: () => smColor('amber') },
  { status: 'done', label: 'ticketBoardColDone', color: () => smColor('green') },
] as const

export function TicketWorkspace() {
  const { t } = useTranslation()
  const filters = () => useStore(state => state.ticket.filters)
  const storedViewMode = () => useStore(state => state.ticket.viewMode)
  const fullscreen = () => useStore(state => state.ticket.fullscreen)
  const viewMode = (): TicketViewMode => (storedViewMode() === 'list' ? 'list' : 'board')
  const { setTicketViewMode, setTicketFullscreen } = useActions()
  const debouncedQuery = useDebouncedValue(() => filters().query.trim())

  const viewTabs = () => [
    { value: 'board' as TicketViewMode, label: t('ticketViewBoard') },
    { value: 'list' as TicketViewMode, label: t('ticketViewList') },
  ]

  const filterParams = (): Record<string, string> => {
    const f = filters()
    const q = debouncedQuery()
    const out: Record<string, string> = {}
    if (q) out.query = q
    if (f.channel !== 'all') out.channel = f.channel
    if (f.projectId !== 'all') out.projectId = f.projectId
    return out
  }

  const listFilterParams = (): Record<string, string> => {
    const f = filters()
    const out: Record<string, string> = { ...filterParams() }
    if (!f.showCancelled) out.excludeCancelled = 'true'
    if (f.status !== 'all') out.status = f.status
    return out
  }

  const counts = createQuery(() => ({
    queryKey: keys.ticketCountFiltered(filterParams()),
    queryFn: () => getApiSupermeshTicketCount(filterParams()),
    refetchInterval: 4_000,
  }))

  return (
    <View
      accessibilityLabel={t('tabTickets')}
      style={{
        minWidth: 0,
        width: '100%',
        gap: 16,
        paddingBottom: fullscreen() ? 16 : 24,
        ...(fullscreen()
          ? {
              backgroundColor: colors.background,
              padding: 16,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: colors.border,
            }
          : {}),
      }}
    >
      <View style={{ gap: 16 }}>
        <If when={!fullscreen()}>
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '500', color: colors.text }}>
              {t(viewMode() === 'board' ? 'ticketBoardTitle' : 'ticketTitle')}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
              {t(viewMode() === 'board' ? 'ticketBoardDescription' : 'ticketListDescription')}
            </Text>
          </View>
        </If>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <Segmented
            size="field"
            value={viewMode()}
            onChange={setTicketViewMode}
            options={viewTabs()}
          />
          <If when={!fullscreen()}>
            <Filters cancelledCount={counts.data?.cancelled} />
          </If>
          <Press
            accessibilityLabel={t(fullscreen() ? 'ticketExitFullscreen' : 'ticketFullscreen')}
            onPress={() => setTicketFullscreen(!fullscreen())}
            style={{
              width: 30,
              height: 30,
              marginLeft: 'auto',
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <If when={fullscreen()} else={<MaximizeIcon size={15} tintColor={colors.muted} />}>
              <MinimizeIcon size={15} tintColor={colors.muted} />
            </If>
          </Press>
        </View>
      </View>

      <If when={!fullscreen() && viewMode() === 'list' && counts.isPending && !counts.data}>
        <Text style={{ fontSize: 12, color: colors.muted }}>{t('commonLoading')}</Text>
      </If>

      <If when={!fullscreen() && viewMode() === 'list' && !!counts.data}>
        <TicketSummary counts={counts.data!} />
      </If>

      <If when={!!counts.error}>
        <Text style={{ fontSize: 12, color: smColor('red') }}>
          {counts.error instanceof Error ? counts.error.message : t('commonError')}
        </Text>
      </If>

      <If
        when={viewMode() === 'list'}
        else={
          <Scroll
            horizontal
            style={{ width: '100%' }}
            contentStyle={{ flexDirection: 'row', alignItems: 'flex-start', gap: 14, paddingBottom: 10 }}
          >
            <Each of={[...BOARD_COLUMNS]} key={col => col.status}>
              {column => (
                <BoardColumn
                  status={column().status}
                  title={t(column().label)}
                  dotColor={column().color()}
                  count={counts.data?.[column().status]}
                  filterParams={filterParams()}
                />
              )}
            </Each>
            <If when={filters().showCancelled}>
              <BoardColumn
                status="cancelled"
                title={t('ticketBoardColCancelled')}
                dotColor={colors.faint}
                count={counts.data?.cancelled}
                filterParams={filterParams()}
              />
            </If>
          </Scroll>
        }
      >
        <TicketListView filterParams={listFilterParams()} />
      </If>
    </View>
  )
}
