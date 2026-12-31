/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/relations.tsx */
import { signal, Text, View } from 'nsh'
import { createQuery } from 'nsh-query'
import { getApiSupermeshTicket } from '../../../../apis'
import type { GetApiSupermeshTicketidResponse } from '../../../../apis/index.type'
import { Empty } from '../../../../components/empty'
import { colors, Press, smColor } from '../../../../components/primitives'
import { keys } from '../../../../config/query-keys'
import { useActions } from '../../../../hooks/use-store'
import { useTranslation } from '../../../../hooks/use-translation'
import { isOpaqueIdentifier } from '../../../../utils/display'
import { TICKET_STATUS_META } from '../../model'

export function Relations(props: {
  clear?: boolean
  links: GetApiSupermeshTicketidResponse['dependencies']
  ticketId: string
  empty: string
}) {
  const { openTicket } = useActions()
  const { t } = useTranslation()
  const expandedTech = signal<Record<string, boolean>>({})
  const toggleTech = (id: string) => expandedTech.update(prev => ({ ...prev, [id]: !prev[id] }))

  const tickets = createQuery(() => ({
    queryKey: keys.ticketPage(1, 100),
    queryFn: () => getApiSupermeshTicket({ page: '1', pageSize: '100' }),
    enabled: props.links.length > 0,
  }))

  return (
    <If
      when={props.links.length > 0}
      else={
        <Empty
          inline
          title={props.empty}
          icon={
            <View style={{
              width: 7,
              height: 7,
              borderRadius: 3.5,
              backgroundColor: props.clear ? smColor('green') : colors.faint,
            }} />
          }
        />
      }
    >
      <If
        when={!(tickets.isPending && !tickets.data)}
        else={<Text style={{ fontSize: 12, color: colors.muted }}>{t('commonLoading')}</Text>}
      >
        <View style={{ gap: 8 }}>
          <If when={!!tickets.error}>
            <Text style={{ fontSize: 12, color: smColor('red') }}>{t('commonError')}</Text>
          </If>
          <View>
            <Each of={props.links} key={l => `${l.ticketId}:${l.relatedId}:${l.kind}`}>
              {(link, idx) => {
                const key = () => `${link().ticketId}:${link().relatedId}:${link().kind}`
                const id = () => (link().ticketId === props.ticketId ? link().relatedId : link().ticketId)
                const task = () => tickets.data?.data.find(item => item.id === id())
                const title = () => (task()?.title && !isOpaqueIdentifier(task()!.title) ? task()!.title : null)
                const showTech = () => Boolean(title() || isOpaqueIdentifier(id()) || isOpaqueIdentifier(task()?.title))
                return (
                  <View style={{
                    borderTopWidth: idx() === 0 ? 0 : 1,
                    borderTopColor: colors.line,
                    paddingVertical: 10,
                    gap: 4,
                  }}>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
                      <Press group hoverStyle={{}} onPress={() => openTicket(id())} style={{ flex: 1, minWidth: 0 }}>
                        <Text class="group-hover:underline" style={{ fontSize: 13, lineHeight: 20, color: colors.text }}>
                          {title() || (isOpaqueIdentifier(id()) ? t('actionCenterOpenTicket') : id())}
                        </Text>
                      </Press>
                      <If when={!!task()}>
                        <Text style={{ fontSize: 12, color: colors.muted }}>
                          {t(TICKET_STATUS_META[task()!.status].label)}
                        </Text>
                      </If>
                      <If when={Boolean(task()?.needsHuman)}>
                        <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketStageNeedsHuman')}</Text>
                      </If>
                      <If when={Boolean(task()?.paused)}>
                        <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketStatusPaused')}</Text>
                      </If>
                    </View>
                    <If when={showTech()}>
                      <View style={{ gap: 4 }}>
                        <Press onPress={() => toggleTech(key())} style={{ alignSelf: 'flex-start' }}>
                          <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketTechnicalDetails')}</Text>
                        </Press>
                        <If when={!!expandedTech()[key()]}>
                          <View style={{ gap: 2 }}>
                            <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>
                              {`${t('ticketId')} · ${id()}`}
                            </Text>
                            <If when={!title() && !!task()?.title}>
                              <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>{task()!.title}</Text>
                            </If>
                          </View>
                        </If>
                      </View>
                    </If>
                  </View>
                )
              }}
            </Each>
          </View>
        </View>
      </If>
    </If>
  )
}
