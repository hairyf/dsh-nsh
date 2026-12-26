/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/issues.tsx */
import { openUrl, signal, Text, View } from 'nsh'
import type { GetApiSupermeshTicketidResponse } from '../../../../apis/index.type'
import { Empty } from '../../../../components/empty'
import { IssueClosedIcon, IssueOpenIcon } from '../../../../components/icons'
import { colors, Press, smColor } from '../../../../components/primitives'
import { useTranslation } from '../../../../hooks/use-translation'
import { isOpaqueIdentifier, parseThreadTarget } from '../../../../utils/display'
import { sourceHref } from '../../../trigger/model'
import { Section } from './section'

export function Issues(props: { issues: GetApiSupermeshTicketidResponse['topics'] }) {
  const { t } = useTranslation()
  const expandedIds = signal<Record<string, boolean>>({})
  const toggle = (id: string) => expandedIds.update(prev => ({ ...prev, [id]: !prev[id] }))

  return (
    <Section title={t('ticketIssues')}>
      <If when={props.issues.length > 0} else={<Empty inline title={t('ticketIssuesEmpty')} />}>
        <View>
          <Each of={props.issues} key={i => i.id}>
            {(issue, idx) => {
              const target = () => parseThreadTarget(issue())
              const ref = () => {
                const tg = target()
                return tg.type === 'forge' ? `${tg.symbol}${tg.number}` : null
              }
              const href = () => sourceHref(issue().channelId, issue().url ?? undefined)
              const iconColor = () => (issue().issueState === 'closed' ? smColor('purple') : issue().issueState === 'open' ? smColor('green') : colors.muted)
              const title = () => (!issue().title || isOpaqueIdentifier(issue().title) ? t('ticketIssueUntitled') : issue().title.trim())
              const label = () => {
                const r = ref()
                return r && !title().startsWith(r) ? `${r} ${title()}` : title()
              }
              const showTech = () => !ref() || isOpaqueIdentifier(issue().title)
              const row = () => (
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                  <View style={{ marginTop: 2, flexShrink: 0 }}>
                    {issue().issueState === 'closed'
                      ? <IssueClosedIcon size={16} tintColor={iconColor()} />
                      : <IssueOpenIcon size={16} tintColor={iconColor()} />}
                  </View>
                  <Text class={href() ? "group-hover:underline" : undefined} style={{ fontSize: 13, lineHeight: 20, fontWeight: '500', color: href() ? smColor('blue') : colors.text, flex: 1, minWidth: 0 }}>
                    {label()}
                  </Text>
                </View>
              )
              return (
                <View style={{
                  borderTopWidth: idx() === 0 ? 0 : 1,
                  borderTopColor: colors.line,
                  paddingVertical: 10,
                  gap: 6,
                }}>
                  <If when={!!href()} else={row()}>
                    <Press group hoverStyle={{}} onPress={() => { const h = href(); if (h) void openUrl(h).catch(() => undefined) }}>
                      {row()}
                    </Press>
                  </If>
                  <If when={showTech()}>
                    <View style={{ gap: 4 }}>
                      <Press onPress={() => toggle(issue().id)} style={{ alignSelf: 'flex-start' }}>
                        <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketTechnicalDetails')}</Text>
                      </Press>
                      <If when={!!expandedIds()[issue().id]}>
                        <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>
                          {[issue().refId, isOpaqueIdentifier(issue().title) && issue().title].filter(Boolean).join(' · ')}
                        </Text>
                      </If>
                    </View>
                  </If>
                </View>
              )
            }}
          </Each>
        </View>
      </If>
    </Section>
  )
}
