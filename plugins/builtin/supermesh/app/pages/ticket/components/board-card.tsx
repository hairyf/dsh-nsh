/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/components/board-card.tsx */
import { Text, View } from 'nsh'
import type { GetApiSupermeshTicketResponse } from '../../../apis/index.type'
import { GitBranchIcon } from '../../../components/icons'
import { colors, Press, smColor, Tag, type SmTone } from '../../../components/primitives'
import { channelMeta } from '../../../config/channels'
import { useActions } from '../../../hooks/use-store'
import { useTranslation } from '../../../hooks/use-translation'
import { sanitizeChatTitle } from '../../../utils/display'
import { formatTicketDuration, inactiveRunningBadge, pickLatestReportHighlight, TICKET_DELIVERY_MODE_META } from '../model'
import { TicketLastProgress } from './last-progress'
import { TicketActions } from './ticket-actions'

type TicketItem = GetApiSupermeshTicketResponse['data'][number]

const MAX_REPO_CHIPS = 3

function toSmTone(tone: 'info' | 'warning' | 'success' | 'quiet' | 'danger' | 'neutral'): SmTone {
  return tone === 'warning' ? 'warn' : tone
}

export function BoardCard(props: { task: TicketItem; refreshedAt: string | null }) {
  const { t } = useTranslation()
  const { openTicket } = useActions()
  const task = () => props.task
  const title = () => sanitizeChatTitle(task().title, task().title)
  const isReady = () => task().status === 'ready'
  const hasMergeError = () => task().repositories.some(repo => Boolean(repo.mergeError))
  const lifecycleBadge = () => inactiveRunningBadge(task())
  const needsAttention = () => Boolean(task().prepareError || hasMergeError() || lifecycleBadge()?.tone === 'danger')
  const needsHumanAttention = () => Boolean(task().needsHuman || lifecycleBadge()?.tone === 'warning')
  const duration = () => formatTicketDuration(task(), props.refreshedAt)
  const deliveryMeta = () => TICKET_DELIVERY_MODE_META[task().deliveryMode]
  const lastProgress = () => pickLatestReportHighlight(task().timeline?.latestReport)
  const visibleRepos = () => task().repositories.slice(0, MAX_REPO_CHIPS)
  const hiddenRepos = () => task().repositories.slice(MAX_REPO_CHIPS)
  const hasDuplicateProjectTag = () => task().repositories.some(repo =>
    repo.repositoryName.trim().toLocaleLowerCase() === task().projectName?.trim().toLocaleLowerCase(),
  )

  const accentColor = () => {
    if (needsAttention()) return smColor('red')
    if (isReady() || needsHumanAttention()) return smColor('amber')
    if (task().status === 'running') return smColor('blue')
    return undefined
  }

  return (
    <View
      style={{
        gap: 10,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.border,
        borderLeftWidth: accentColor() ? 2 : 1,
        borderLeftColor: accentColor() ?? colors.border,
        backgroundColor: colors.surface,
        padding: 12,
      }}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0, flexShrink: 1 }}>
          <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ['tabular-nums'], flexShrink: 0 }}>{task().id}</Text>
          <If when={!!duration()}>
            <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ['tabular-nums'], numberOfLines: 1, flexShrink: 1 }}>
              {duration()!}
            </Text>
          </If>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
          <Tag tone={toSmTone(deliveryMeta().tone)}>{t(deliveryMeta().label)}</Tag>
          <If when={!!lifecycleBadge()}>
            <Tag tone={toSmTone(lifecycleBadge()!.tone)}>{t(lifecycleBadge()!.label)}</Tag>
          </If>
          <If when={Boolean(task().paused)}>
            <Tag tone="warn">{t('ticketStatusPaused')}</Tag>
          </If>
          <If when={!!task().prepareError}>
            <Tag tone="danger">{t('ticketPrepareFailedTitle')}</Tag>
          </If>
          <If when={!lifecycleBadge() && task().needsHuman && !task().prepareError}>
            <Tag tone="warn">{t('ticketStageNeedsHuman')}</Tag>
          </If>
          <If when={hasMergeError()}>
            <Tag tone="danger">{t('ticketBoardMergeErrorBadge')}</Tag>
          </If>
        </View>
      </View>

      <Press group hoverStyle={{}} onPress={() => openTicket(task().id)} style={{ alignSelf: 'flex-start', maxWidth: '100%' }}>
        <Text class="group-hover:underline" style={{
          fontSize: 13,
          lineHeight: 19,
          fontWeight: '500',
          color: colors.text,
          numberOfLines: 2,
        }}>
          {title()}
        </Text>
      </Press>

      <If when={Boolean(task().projectName || task().repositories.length > 0)}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <If when={Boolean(task().projectName && !hasDuplicateProjectTag())}>
            <Tag tone="outline">{task().projectName!}</Tag>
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
        </View>
      </If>

      <TicketLastProgress highlight={lastProgress()} />

      <If when={task().status === 'queued' && task().queuePosition !== null}>
        <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ['tabular-nums'] }}>
          {t('ticketQueuePosition', { position: task().queuePosition!, queued: task().queuePosition! })}
        </Text>
      </If>

      <View style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        borderTopWidth: 1,
        borderTopColor: colors.line,
        paddingTop: 8,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0, flexShrink: 1 }}>
          {channelMeta(task().channelId).icon({ size: 12, tintColor: colors.faint })}
          <Text style={{ fontSize: 11, color: colors.faint, numberOfLines: 1, flexShrink: 1 }}>
            {task().channelName ?? task().channelId}
          </Text>
        </View>
        <TicketActions task={task()} board />
      </View>
    </View>
  )
}
