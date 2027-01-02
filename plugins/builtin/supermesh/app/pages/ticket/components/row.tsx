/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/components/row.tsx */
import { useDshContext } from "../../../hooks/use-dsh-context";
import { openUrl, Text, View } from 'nsh'
import type { GetApiSupermeshTicketResponse } from '../../../apis/index.type'
import { GitBranchIcon, TasksIcon } from '../../../components/icons'
import { colors, Press, smColor, Tag, type SmTone } from '../../../components/primitives'
import { useActions } from '../../../hooks/use-store'
import { useTranslation } from '../../../hooks/use-translation'
import { sanitizeChatTitle } from '../../../utils/display'
import {
  formatTicketDuration,
  formatTicketTriggerSource,
  inactiveRunningBadge,
  pickLatestReportHighlight,
  TICKET_DELIVERY_MODE_META,
  TICKET_STATUS_META,
} from '../model'
import { TicketLastProgress } from './last-progress'
import { TicketActions } from './ticket-actions'

const MAX_REPO_CHIPS = 4

function toSmTone(tone: 'info' | 'warning' | 'success' | 'quiet' | 'danger' | 'neutral'): SmTone {
  return tone === 'warning' ? 'warn' : tone
}

export function Row(props: {
  task: GetApiSupermeshTicketResponse['data'][number]
  refreshedAt: string | null
  queue?: GetApiSupermeshTicketResponse['queue']
}) {
  const ctx = useDshContext();
  const wide = () => ctx.contentWidth() >= 760
  const { t } = useTranslation()
  const { openTicket } = useActions()
  const task = () => props.task
  const statusMeta = () => TICKET_STATUS_META[task().status]
  const deliveryMeta = () => TICKET_DELIVERY_MODE_META[task().deliveryMode]
  const source = () => formatTicketTriggerSource(task(), t)
  const title = () => sanitizeChatTitle(task().title, task().title)
  const duration = () => formatTicketDuration(task(), props.refreshedAt)
  const hasMergeError = () => task().repositories.some(repo => Boolean(repo.mergeError))
  const lifecycleBadge = () => inactiveRunningBadge(task())
  const lastProgress = () => pickLatestReportHighlight(task().timeline?.latestReport)
  const visibleRepos = () => task().repositories.slice(0, MAX_REPO_CHIPS)
  const hiddenRepos = () => task().repositories.slice(MAX_REPO_CHIPS)

  return (
    <View
      class="transition-colors duration-150 ease-out motion-reduce:transition-none"
      hoverStyle={{ backgroundColor: colors.raised }}
      style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 10 }}
    >
      <View
        style={{
          flexDirection: wide() ? "row" : "column",
          alignItems: wide() ? "flex-start" : "stretch",
          justifyContent: "space-between",
          gap: wide() ? 20 : 12,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            gap: 10,
            flex: wide() ? 1 : undefined,
            minWidth: 0,
          }}
        >
          <View style={{ marginTop: 2, flexShrink: 0 }}>
            <TasksIcon size={16} tintColor={colors.faint} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 }}>
              <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ['tabular-nums'], flexShrink: 0 }}>
                {task().id}
              </Text>
              <Press onPress={() => openTicket(task().id)} style={{ flexShrink: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: '500', color: colors.text }}>
                  {title()}
                </Text>
              </Press>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <Tag tone={toSmTone(statusMeta().tone)}>{t(statusMeta().label)}</Tag>
              <Tag tone={toSmTone(deliveryMeta().tone)}>{t(deliveryMeta().label)}</Tag>
              <If when={!lifecycleBadge() && task().needsHuman && !task().prepareError}>
                <Tag tone="warn">{t('ticketStageNeedsHuman')}</Tag>
              </If>
              <If when={!!lifecycleBadge()}>
                <Tag tone={toSmTone(lifecycleBadge()!.tone)}>{t(lifecycleBadge()!.label)}</Tag>
              </If>
              <If when={Boolean(task().paused)}>
                <Tag tone="warn">{t('ticketStatusPaused')}</Tag>
              </If>
              <If when={hasMergeError()}>
                <Tag tone="danger">{t('ticketBoardMergeErrorBadge')}</Tag>
              </If>
              <If when={!!task().prepareError}>
                <Text style={{ fontSize: 12, color: smColor('red') }}>{task().prepareError!}</Text>
                <Text style={{ fontSize: 12, color: colors.faint }}>·</Text>
              </If>
              <Text style={{ fontSize: 12, color: colors.muted }}>{`${t('overviewSource')}: ${task().channelName ?? task().channelId}`}</Text>
              <If when={visibleRepos().length > 0}>
                <Text style={{ fontSize: 12, color: colors.faint }}>·</Text>
              </If>
              <Each of={visibleRepos()} key={(r) => r.repositoryId}>
                {(repo) => (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      maxWidth: "100%",
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.raised,
                      paddingHorizontal: 6,
                      paddingVertical: 2,
                    }}
                  >
                    <GitBranchIcon size={11} tintColor={colors.faint} />
                    <Text style={{ fontSize: 11, lineHeight: 15, color: colors.muted, numberOfLines: 1, flexShrink: 1 }}>
                      {repo().repositoryName}
                    </Text>
                  </View>
                )}
              </Each>
              <If when={hiddenRepos().length > 0}>
                <View
                  style={{
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.raised,
                    paddingHorizontal: 6,
                    paddingVertical: 2,
                  }}
                >
                  <Text style={{ fontSize: 10, lineHeight: 15, color: colors.faint }}>
                    {t('ticketBoardMoreRepos', { count: hiddenRepos().length })}
                  </Text>
                </View>
              </If>
              <If when={!!source()}>
                <Text style={{ fontSize: 12, color: colors.faint }}>·</Text>
                <If
                  when={!!source()!.href}
                  else={<Text style={{ fontSize: 12, color: colors.muted }}>{source()!.text}</Text>}
                >
                  <Press group hoverStyle={{}} onPress={() => { const h = source()?.href; if (h) void openUrl(h).catch(() => undefined) }}>
                    <Text class="group-hover:underline" style={{ fontSize: 12, color: smColor('blue') }}>{source()!.text}</Text>
                  </Press>
                </If>
              </If>
              <If when={task().status === 'queued' && task().queuePosition !== null}>
                <Text style={{ fontSize: 12, color: colors.faint }}>·</Text>
                <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ['tabular-nums'] }}>
                  {`${t('ticketQueueWaiting')} · ${t('ticketQueuePosition', { position: task().queuePosition!, queued: props.queue?.queued ?? task().queuePosition! })}`}
                </Text>
              </If>
              <If when={Boolean(duration() || task().status === 'queued')}>
                <Text style={{ fontSize: 12, color: colors.faint }}>·</Text>
                <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ['tabular-nums'] }}>
                  {`${t(task().status === 'queued' ? 'ticketWaitDuration' : 'ticketExecutionDuration')}: ${duration() ?? t('ticketDurationUnknown')}`}
                </Text>
              </If>
            </View>
          </View>
        </View>
        <TicketActions task={task()} />
      </View>

      <If when={!!lastProgress()}>
        <View style={{ paddingLeft: 26 }}>
          <TicketLastProgress highlight={lastProgress()} />
        </View>
      </If>
    </View>
  )
}
