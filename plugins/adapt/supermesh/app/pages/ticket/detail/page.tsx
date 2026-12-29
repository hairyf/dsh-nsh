/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/page.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  getApiSupermeshChannel,
  getApiSupermeshTicketId,
  patchApiSupermeshTicketId,
  postApiSupermeshTicketIdRetry,
} from "../../../apis";
import { ConfirmAction } from "../../../components/confirm-action";
import { Subscriptions } from "./components/subscriptions";
import { Empty } from "../../../components/empty";
import {
  ActivityIcon,
  ArrowLeftIcon,
  ChannelsIcon,
  GitBranchIcon,
  GitHubIcon,
  SupermeshIcon,
} from "../../../components/icons";
import { InputImages } from "../../../components/input-images";
import { Button, colors, Modal, Press, smColor, Tag } from "../../../components/primitives";
import { TicketHeader } from "../../../components/ticket-header";
import { keys } from "../../../config/query-keys";
import { refreshTickets } from "../../../config/refresh";
import { useActions, useStore } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import { executionAwaitingReport, executionFailure, latestExecution } from "../model";
import { Arrivals } from "./components/arrivals";
import { Authorization } from "./components/authorization";
import { Contexts } from "./components/contexts";
import { Executions } from "./components/executions";
import { Issues } from "./components/issues";
import { Metric } from "./components/metric";
import { OverviewText } from "./components/overview-text";
import { PendingAskPanel } from "./components/pending-ask-panel";
import { Relations } from "./components/relations";
import { Repositories } from "./components/repositories";
import { Section } from "./components/section";

export function TicketDetail() {
  const metricsWidth = signal(0)
  const metricWidth = () => {
    const columns = metricsWidth() >= 820 ? 4 : metricsWidth() >= 460 ? 2 : 1
    return Math.max(0, (metricsWidth() + 12) / columns - 12)
  }
  const wide = signal(false)
  const { t } = useTranslation()
  const { go, openResult } = useActions()
  const ticketId = () => useStore(state => state.navigation.ticketId)
  const returnTo = () => useStore(state => state.navigation.returnTo)
  const confirming = signal(false)

  const detailQuery = createQuery(() => ({
    queryKey: keys.ticketDetail(ticketId() ?? ''),
    queryFn: () => getApiSupermeshTicketId({ id: encodeURIComponent(ticketId() ?? '') }),
    enabled: Boolean(ticketId()),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
  }))
  const channelsQuery = createQuery(() => ({
    queryKey: keys.channel,
    queryFn: () => getApiSupermeshChannel(),
  }))

  const client = useQueryClient()
  const pause = createMutation(() => ({
    mutationFn: (paused: boolean) => patchApiSupermeshTicketId(
      { id: encodeURIComponent(ticketId() ?? '') },
      { paused, reason: paused ? 'paused_by_user' : 'resumed_by_user' },
    ),
    onSettled: () => refreshTickets(client),
  }))
  const cancel = createMutation(() => ({
    mutationFn: () => patchApiSupermeshTicketId(
      { id: encodeURIComponent(ticketId() ?? '') },
      { status: 'cancelled', reason: 'cancelled_by_user' },
    ),
    onSettled: () => refreshTickets(client),
  }));
  const retryTarget = signal<string | null>(null);
  const retry = createMutation(() => ({
    mutationFn: (id: string) => postApiSupermeshTicketIdRetry({ id: encodeURIComponent(id) }),
    onSuccess: () => retryTarget.set(null),
    onSettled: () => refreshTickets(client),
  }));
  const updating = () => pause.isPending || cancel.isPending || retry.isPending;

  const confirmCancel = () => {
    cancel.reset()
    confirming.set(true)
  }

  const detail = () => (detailQuery.data?.ticket?.id === ticketId() ? detailQuery.data : null)
  const task = () => detail()?.ticket
  const unavailable = () => detailQuery.data !== undefined && !detail()
  const latest = () => latestExecution(detail()?.executions ?? [])
  const failure = () => executionFailure(latest())
  const closed = () => Boolean(task() && (task()!.status === 'done' || task()!.status === 'cancelled'))
  const active = () => Boolean(task() && !closed())
  const pendingAsks = () => (detail()?.inbox ?? []).filter(message => message.kind === 'ask' && message.status === 'pending')
  const inputImages = () => (detail()?.media ?? []).filter(item => item.role === 'input' && item.kind === 'image' && item.url.startsWith('/api/supermesh/'))
  const hasResultView = () => Boolean(
    task() && (
      task()!.status === 'ready'
      || task()!.status === 'done'
      || Boolean(task()!.resultSummary?.trim())
      || Boolean(detail()?.prSummary?.prUrl)
      || (detail()?.media ?? []).some(item => item.role === 'output')
    ),
  )
  const channel = () => channelsQuery.data?.find(item => item.id === task()?.channelId)
  const durationText = () => {
    const tk = task()
    if (!tk) return null
    const start = tk.status === 'queued' ? tk.createdAt : tk.startedAt
    const end = tk.status === 'queued' ? null : (tk.endedAt ?? latest()?.endedAt)
    if (!start) return null
    const seconds = Math.max(0, Math.floor(((end ? Date.parse(end) : Date.now()) - Date.parse(start)) / 1000))
    if (seconds >= 3600) return t('ticketHourMinute', { hours: Math.floor(seconds / 3600), minutes: Math.floor(seconds / 60) % 60 })
    if (seconds >= 60) return t('ticketMinuteSecond', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })
    return t('ticketSeconds', { seconds })
  }
  const branches = () => [...new Set(detail()?.repositories.flatMap(repo => (repo.branch ? [repo.branch] : [])) ?? [])]

  return (
    <View accessibilityLabel={t('ticketDetail')} style={{ minWidth: 0, gap: 20, paddingBottom: 40 }}>
      <View style={{ alignSelf: 'flex-start' }}>
        <Press
          onPress={() => go(returnTo())}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8 }}
        >
          <ArrowLeftIcon size={16} tintColor={colors.muted} />
          <Text style={{ fontSize: 13, fontWeight: '500', color: colors.muted }}>{t('ticketBack')}</Text>
        </Press>
      </View>

      <If when={detailQuery.isPending && !detailQuery.data}>
        <Text style={{ fontSize: 12, color: colors.muted }}>{t('commonLoading')}</Text>
      </If>

      <If when={Boolean(detailQuery.error || unavailable())}>
        <Text style={{ fontSize: 12, color: smColor('red') }}>
          {detailQuery.error instanceof Error ? detailQuery.error.message : t('ticketNotFoundDescription')}
        </Text>
      </If>

      <If when={!task() && !detailQuery.isPending && !detailQuery.error && !unavailable()}>
        <Empty
          title={t('ticketNotFound')}
          description={t('ticketNotFoundDescription')}
          icon={<SupermeshIcon size={28} tintColor={colors.faint} />}
        />
      </If>

      <If when={!!task() && !!detail()}>
        <View style={{ gap: 16, minWidth: 0 }}>
          <TicketHeader
            ticketId={task()!.id}
            ticket={task()!}
            pr={detail()!.prSummary}
            sessionId={latest()?.status === 'running' || latest()?.startedAt ? latest()!.id : null}
            actions={active()
              ? [
                  { id: 'pause', label: t(task()!.paused ? 'ticketResume' : 'ticketPause'), disabled: updating(), run: () => pause.mutate(!task()!.paused) },
                  { id: 'cancel', label: t('ticketCancel'), danger: true, disabled: updating(), run: confirmCancel },
                ]
              : []}
            badges={
              <>
                <If when={detail()!.needsHuman && !pendingAsks().length}>
                  <Tag tone="quiet">{t('ticketStageNeedsHuman')}</Tag>
                </If>
                <If when={Boolean(task()!.paused)}>
                  <Tag tone="warn">{t('ticketStatusPaused')}</Tag>
                </If>
              </>
            }
          >
            <If when={detail()!.canRetry}>
              <Button
                variant="secondary"
                size="small"
                label={t("ticketRetry")}
                disabled={updating()}
                onPress={() => {
                  retry.reset();
                  retryTarget.set(task()!.id);
                }}
              />
            </If>
            <If when={hasResultView()}>
              <Button
                variant="primary"
                size="small"
                label={t(task()!.deliveryMode === 'code' && !closed() ? 'ticketDetailViewResult' : 'ticketBoardOpenResult')}
                onPress={() => openResult(task()!.id)}
              />
            </If>
          </TicketHeader>

          <PendingAskPanel asks={pendingAsks()} />
          <If when={!!retry.data && retry.data.ticketId === ticketId()}>
            <Text class="text-xs" style={{ color: smColor("green") }}>
              {t(retry.data?.already ? "ticketRetryAlready" : "ticketRetrySuccess")}
            </Text>
          </If>
          <If when={!closed() && !pendingAsks().length && executionAwaitingReport(latest())}>
            <View
              class="gap-1 rounded-xl border px-4 py-3"
              style={{ borderColor: smColor("amber") }}
            >
              <Text class="text-xs font-medium text-foreground">
                {t("ticketExecutionIdleTitle")}
              </Text>
              <Text class="text-xs text-muted-foreground">{t("ticketExecutionIdleHelp")}</Text>
            </View>
          </If>

          <If when={!!task()!.prepareError}>
            <View style={{
              gap: 4,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: smColor('red'),
              paddingHorizontal: 16,
              paddingVertical: 12,
            }}>
              <Text style={{ fontSize: 12, fontWeight: '500', color: smColor('red') }}>{t('ticketPrepareFailedTitle')}</Text>
              <Text style={{ fontSize: 12, color: smColor('red'), userSelect: 'text' }}>{task()!.prepareError!}</Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketPrepareFailedHelp')}</Text>
            </View>
          </If>

          <If when={!!pause.error}>
            <Text style={{ fontSize: 12, color: smColor('red') }}>{t('ticketPauseFailed')}</Text>
          </If>

          <If when={task()!.status === 'queued' && detail()!.queue.position !== null && !task()!.paused && !task()!.prepareError}>
            <View style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              paddingHorizontal: 16,
              paddingVertical: 12,
            }}>
              <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text }}>{t('ticketQueueWaiting')}</Text>
              <Text style={{ fontSize: 12, color: colors.faint }}>·</Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {t('ticketQueueOccupied', { running: detail()!.queue.running, capacity: detail()!.queue.capacity, reserved: detail()!.queue.humanReservedSlots })}
              </Text>
              <Text style={{ fontSize: 12, color: colors.faint }}>·</Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {t('ticketQueuePosition', { position: detail()!.queue.position!, queued: detail()!.queue.queued })}
              </Text>
            </View>
          </If>

          <If when={!!failure() && !closed()}>
            <View style={{
              gap: 4,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: smColor('red'),
              paddingHorizontal: 16,
              paddingVertical: 12,
            }}>
              <Text style={{ fontSize: 12, fontWeight: '500', color: smColor('red') }}>{t('ticketExecutionFailedTitle')}</Text>
              <Text style={{ fontSize: 12, color: smColor('red'), userSelect: 'text' }}>
                {failure()!.report || t('ticketExecutionFailedNoReport')}
              </Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketExecutionFailedHelp')}</Text>
            </View>
          </If>

          <View onLayout={({ bounds }) => metricsWidth.set(bounds.size.width)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, minWidth: 0 }}>
            <Metric width={metricWidth()} label={t('ticketProject')} icon={<SupermeshIcon size={17} tintColor={colors.muted} />}>
              <If when={!!detail()!.project} else={<Empty inline title={t('ticketProjectEmpty')} />}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <If when={task()!.channelId === 'github'}>
                    <GitHubIcon size={14} tintColor={colors.muted} />
                  </If>
                  <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
                    {detail()!.project!.name}
                  </Text>
                </View>
              </If>
            </Metric>

            <Metric width={metricWidth()} label={t('ticketChannel')} icon={<ChannelsIcon size={17} tintColor={colors.muted} />}>
              <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>
                {channel()?.name ?? task()!.channelId}
              </Text>
              <If when={!!channel()}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: channel()!.status === 'online' ? smColor('green') : colors.faint,
                  }} />
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {t(channel()!.status === 'online' ? 'ticketChannelConnected' : 'overviewDisconnected')}
                  </Text>
                </View>
              </If>
            </Metric>

            <Metric
              width={metricWidth()}
              label={t(task()!.status === 'queued' ? 'ticketWaitDuration' : 'ticketExecutionDuration')}
              icon={<ActivityIcon size={17} tintColor={colors.muted} />}
            >
              <If when={!!durationText()} else={<Empty inline title={t('ticketDurationUnknown')} />}>
                <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text, fontVariant: ['tabular-nums'] }}>
                  {durationText()!}
                </Text>
              </If>
            </Metric>

            <Metric width={metricWidth()} label={t('ticketExecutionBranch')} icon={<GitBranchIcon size={17} tintColor={colors.muted} />}>
              <If
                when={!(!detail()!.repositories.length && task()!.deliveryMode === 'task')}
                else={<Empty inline title={t('ticketDetailRepositoriesEmpty')} />}
              >
                <If when={branches().length > 0} else={<Empty inline title={t('ticketBranchPending')} />}>
                  <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
                    {branches().length === 1 ? branches()[0]! : t('ticketBranches', { count: branches().length })}
                  </Text>
                </If>
              </If>
            </Metric>
          </View>

          <View onLayout={({ bounds }) => wide.set(bounds.size.width >= 740)}
            style={{ flexDirection: wide() ? 'row' : 'column', alignItems: wide() ? 'flex-start' : 'stretch', gap: 16, minWidth: 0 }}>
            <View style={{ flex: wide() ? 1.6 : undefined, minWidth: 0, gap: 16 }}>
              <Issues issues={detail()!.topics.filter(topic => topic.kind === 'issue')} />
              <If when={Boolean(task()!.description?.trim())}>
                <OverviewText title={t('ticketDetailDescriptionTitle')} text={task()!.description!} />
              </If>
              <If
                when={Boolean(task()!.resultSummary?.trim())}
                else={
                  <If when={task()!.status === 'ready'}>
                    <Section title={t('ticketDetailResultSummaryTitle')}>
                      <Empty inline title={t('actionCenterNoSummary')} />
                    </Section>
                  </If>
                }
              >
                <OverviewText title={t('ticketDetailResultSummaryTitle')} text={task()!.resultSummary!} />
              </If>
              <Subscriptions detail={detail()!} />
              <Section title={t('ticketDependencies')}>
                <Relations links={detail()!.dependencies.filter(link => link.kind === 'depends')} ticketId={task()!.id} empty={t('ticketDependenciesEmpty')} clear />
              </Section>
              <Section title={t('ticketRelatedTasks')}>
                <Relations links={detail()!.dependencies.filter(link => link.kind === 'relates')} ticketId={task()!.id} empty={t('ticketRelatedTasksEmpty')} />
              </Section>
              <If when={inputImages().length > 0}>
                <Section
                  title={t('ticketDetailInputMediaTitle')}
                  meta={<Text style={{ fontSize: 12, color: colors.muted }}>{String(inputImages().length)}</Text>}
                >
                  <InputImages images={inputImages()} />
                </Section>
              </If>
            </View>

            <View style={{ flex: wide() ? 1 : undefined, minWidth: 0, gap: 16 }}>
              <Contexts contexts={detail()!.contexts} />
              <Authorization ticketId={task()!.id} authorizations={detail()!.authorizations} closed={closed()} />
              <Arrivals triggers={detail()!.triggers} inbox={detail()!.inbox} followups={detail()!.followups} />
              <If when={detail()!.repositories.length > 1}>
                <Repositories repositories={detail()!.repositories} />
              </If>
              <Executions
                executions={detail()!.executions}
                waitingForAnswer={pendingAsks().length > 0}
                closed={closed()}
              />
            </View>
          </View>
        </View>
      </If>

      <ConfirmAction
        open={!!retryTarget() && retryTarget() === ticketId()}
        title={t("ticketRetryTitle")}
        description={t("ticketRetryDescription")}
        dismiss={t("ticketRetryDismiss")}
        confirm={t(retry.isPending ? "ticketRetrying" : "ticketRetryConfirm")}
        pending={retry.isPending}
        disabled={!active() || !detail()?.canRetry}
        error={retry.error}
        onClose={() => retryTarget.set(null)}
        onConfirm={() => retry.mutate(retryTarget()!)}
      />
      <Modal
        open={confirming()}
        onClose={() => { if (!cancel.isPending) confirming.set(false) }}
        title={t('ticketCancelTitle')}
        closeLabel={t('ticketCancelDismiss')}
        description={t('ticketCancelDescription')}
        footer={
          <>
            <Button variant="secondary" disabled={cancel.isPending} label={t('ticketCancelDismiss')} onPress={() => confirming.set(false)} />
            <Button
              variant="danger"
              disabled={cancel.isPending || !active()}
              busy={cancel.isPending}
              label={t(cancel.isPending ? 'ticketCancelling' : 'ticketCancelConfirm')}
              onPress={() => cancel.mutate(undefined, { onSuccess: () => confirming.set(false) })}
            />
          </>
        }
      >
        <If when={!!cancel.error}>
          <Text style={{ fontSize: 12, color: smColor('red') }}>{cancel.error?.message || t('commonError')}</Text>
        </If>
      </Modal>
    </View>
  )
}
