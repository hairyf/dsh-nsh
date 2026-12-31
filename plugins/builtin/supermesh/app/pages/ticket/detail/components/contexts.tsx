/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/contexts.tsx */
import { openUrl, signal, Text, View } from 'nsh'
import type { GetApiSupermeshTicketidResponse } from '../../../../apis/index.type'
import { Empty } from '../../../../components/empty'
import { colors, Press, smColor, SmMarkdown } from '../../../../components/primitives'
import { useActions } from '../../../../hooks/use-store'
import { useTranslation } from '../../../../hooks/use-translation'
import { isOpaqueIdentifier, parseThreadTarget, sanitizeChatText, sanitizeChatTitle } from '../../../../utils/display'
import { sourceHref, THREAD_KINDS } from '../../../trigger/model'
import { Section } from './section'

export function Contexts(props: { contexts: GetApiSupermeshTicketidResponse['contexts'] }) {
  const { t } = useTranslation()
  const { openThread } = useActions()
  const expandedTech = signal<Record<string, boolean>>({})
  const toggleTech = (id: string) => expandedTech.update(prev => ({ ...prev, [id]: !prev[id] }))

  return (
    <Section
      title={t('ticketContexts')}
      meta={
        <If when={props.contexts.length > 0}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{String(props.contexts.length)}</Text>
        </If>
      }
    >
      <If
        when={props.contexts.length > 0}
        else={
          <Empty
            inline
            title={t('ticketContextsEmpty')}
            icon={<View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.faint }} />}
          />
        }
      >
        <View style={{ gap: 12 }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t('ticketContextsHint')}</Text>
          <View>
            <Each of={props.contexts} key={c => c.thread.id}>
              {(item, idx) => {
                const thread = () => item().thread
                const triggers = () => item().triggers
                const target = () => parseThreadTarget(thread())
                const href = () => sourceHref(thread().channelId, thread().url ?? undefined)
                const title = () => sanitizeChatTitle(thread().title)
                const kind = () => t(THREAD_KINDS[thread().kind])
                const fallback = () => {
                  const tg = target()
                  return tg.type === 'forge' ? `${tg.repo}${tg.symbol}${tg.number}` : kind()
                }
                const display = () => {
                  const ti = title()
                  return ti && !isOpaqueIdentifier(ti) && ti !== thread().refId ? ti : fallback()
                }
                return (
                  <View style={{
                    borderTopWidth: idx() === 0 ? 0 : 1,
                    borderTopColor: colors.line,
                    paddingVertical: 12,
                    gap: 8,
                    minWidth: 0,
                  }}>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
                      <If when={display() !== kind()}>
                        <Text style={{ fontSize: 12, color: colors.muted }}>{kind()}</Text>
                      </If>
                      <Press group hoverStyle={{}} onPress={() => openThread(thread().id)} style={{ flex: 1, minWidth: 0 }}>
                        <Text class="group-hover:underline" style={{ fontSize: 13, lineHeight: 20, fontWeight: '500', color: colors.text }}>
                          {display()}
                        </Text>
                      </Press>
                      <If when={!!href()}>
                        <Press group hoverStyle={{}} onPress={() => { const h = href(); if (h) void openUrl(h).catch(() => undefined) }}>
                          <Text class="group-hover:underline" style={{ fontSize: 12, color: smColor('blue') }}>{t('triggerOpenEvent')}</Text>
                        </Press>
                      </If>
                    </View>

                    <Text style={{ fontSize: 12, color: colors.muted }}>
                      {t('ticketContextMessages', { count: triggers().length })}
                    </Text>

                    <If when={triggers().length > 0} else={<Empty inline title={t('contextNoMessages')} />}>
                      <View style={{ gap: 12, marginTop: 4 }}>
                        <Each of={triggers()} key={tr => tr.id}>
                          {trigger => (
                            <View style={{ borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 12, gap: 4, minWidth: 0 }}>
                              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
                                <Text style={{ fontSize: 12, color: colors.muted }}>
                                  {trigger().actorName && !isOpaqueIdentifier(trigger().actorName)
                                    ? trigger().actorName!
                                    : t(trigger().human ? 'triggerUser' : 'triggerAutomated')}
                                </Text>
                                <Text style={{ fontSize: 12, color: colors.faint, fontVariant: ['tabular-nums'] }}>
                                  {new Date(trigger().at).toLocaleString()}
                                </Text>
                              </View>
                              <SmMarkdown text={sanitizeChatText(trigger().text)} />
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>

                    <If when={display() !== title() && !!title()}>
                      <View style={{ gap: 4 }}>
                        <Press onPress={() => toggleTech(thread().id)} style={{ alignSelf: 'flex-start' }}>
                          <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketTechnicalDetails')}</Text>
                        </Press>
                        <If when={!!expandedTech()[thread().id]}>
                          <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>{title()}</Text>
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
    </Section>
  )
}
