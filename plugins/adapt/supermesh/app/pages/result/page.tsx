/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/result/page.tsx */
import { signal, Text, View } from 'nsh'
import { createMutation, createQuery, useQueryClient } from 'nsh-query'
import {
  getApiSupermeshTicketIdResult,
  patchApiSupermeshTicketId,
  postApiSupermeshTicketIdAccept,
  postApiSupermeshTicketIdExport,
  postApiSupermeshTicketIdMerge,
  postApiSupermeshTicketIdReject,
} from '../../apis'
import { Empty } from '../../components/empty'
import { ArrowLeftIcon, SupermeshIcon } from '../../components/icons'
import { Button, colors, Input, inputLook, Modal, Press, smColor, smTint } from '../../components/primitives'
import { TicketHeader } from '../../components/ticket-header'
import { keys } from '../../config/query-keys'
import { refreshTickets } from '../../config/refresh'
import { useActions, useStore } from '../../hooks/use-store'
import { useTranslation } from '../../hooks/use-translation'
import { TimelinePanel } from '../ticket/detail/components/timeline-panel'
import { ArtifactList, DeliverableShowcase, ExportActions, getAttachments } from './components/deliverable-showcase'
import { DeliveryOverview } from './components/delivery-overview'
import { MergeMethodSelect } from './components/merge-method-select'
import { isNoChangeRepo, type MergeMethod, type RepoConflictState, RepoDeliveryCard } from './components/repo-delivery-card'
import { RepositoryChecks } from './components/repository-checks'

type ResultView = 'overview' | 'attachments' | 'process'

export function ResultPage() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { go, openTicket } = useActions()
  const ticketId = () => useStore(state => state.navigation.ticketId)
  const returnTo = () => useStore(state => state.navigation.returnTo)

  const resultQuery = createQuery(() => ({
    queryKey: keys.ticketResult(ticketId() ?? ''),
    queryFn: () => getApiSupermeshTicketIdResult({ id: encodeURIComponent(ticketId() ?? '') }),
    enabled: Boolean(ticketId()),
    staleTime: 0,
    refetchOnMount: 'always',
  }))

  const active = signal<ResultView>('overview')
  const bulkMethod = signal<'squash' | 'merge'>('squash')
  const conflictsByRepo = signal<Record<string, RepoConflictState>>({})
  const banner = signal<{ tone: 'success' | 'error'; text: string } | null>(null)
  const rejectOpen = signal(false)
  const rejectFeedback = signal('')
  const dismissModalOpen = signal(false)
  const mergingRepoId = signal<string | null>(null)
  const resolvingRepoId = signal<string | null>(null)

  const invalidateAll = () => refreshTickets(client)

  const mergeMutation = createMutation(() => ({
    mutationFn: (input: { repositoryId?: string; method?: MergeMethod }) =>
      postApiSupermeshTicketIdMerge({ id: encodeURIComponent(ticketId() ?? '') }, input),
    onSettled: invalidateAll,
  }))

  const rejectMutation = createMutation(() => ({
    mutationFn: (input: { feedback: string; repositoryIds?: string[]; resolveConflict?: boolean }) =>
      postApiSupermeshTicketIdReject({ id: encodeURIComponent(ticketId() ?? '') }, input),
    onSettled: invalidateAll,
  }))

  const acceptMutation = createMutation(() => ({
    mutationFn: () => postApiSupermeshTicketIdAccept({ id: encodeURIComponent(ticketId() ?? '') }),
    onSettled: invalidateAll,
  }))

  const dismissMutation = createMutation(() => ({
    mutationFn: () => patchApiSupermeshTicketId({ id: encodeURIComponent(ticketId() ?? '') }, { status: 'cancelled', reason: 'cancelled_by_user' }),
    onSettled: invalidateAll,
  }))

  const exportMutation = createMutation(() => ({
    mutationFn: () => postApiSupermeshTicketIdExport({ id: encodeURIComponent(ticketId() ?? '') }),
    onSettled: () => client.invalidateQueries({ queryKey: keys.ticketResult(ticketId() ?? '') }),
  }))

  const data = () => (resultQuery.data?.ticketId === ticketId() ? resultQuery.data : null)
  const isTask = () => data()?.deliveryMode === 'task'
  const ticketClosed = () => Boolean(data() && (data()!.status === 'done' || data()!.status === 'cancelled'))
  const canContinueTask = () => Boolean(data() && isTask() && data()!.status === 'done')
  const canReject = () => Boolean(data() && (!ticketClosed() || canContinueTask()))
  const unmergedRepos = () => (isTask()
    ? []
    : (data()?.repositories ?? []).filter(repo => repo.status !== 'merged' && repo.status !== 'closed' && !isNoChangeRepo(repo)))
  const hasLocalMergeableRepo = () => unmergedRepos().some(repo => repo.availableMergeMethods.includes('merge') || repo.availableMergeMethods.includes('squash'))
  const anyBusy = () => mergeMutation.isPending || rejectMutation.isPending || acceptMutation.isPending || dismissMutation.isPending

  const attachments = () => getAttachments(data())
  const hasIssue = () => unmergedRepos().some(repo => conflictsByRepo()[repo.repositoryId] || repo.mergeError)
  const attachmentCount = () => attachments().visuals.length
  const views = (): { id: ResultView; label: string; count?: number }[] => [
    { id: 'overview', label: t('resultOverviewTab') },
    { id: 'attachments', label: t('resultAttachmentsTab'), count: attachmentCount() || undefined },
    { id: 'process', label: t('resultProcessTab') },
  ]

  const applyMergeOutcome = (outcome: Awaited<ReturnType<typeof postApiSupermeshTicketIdMerge>>) => {
    const nextConflicts: Record<string, RepoConflictState> = {}
    for (const item of outcome.results) {
      if (!item.ok) {
        nextConflicts[item.repositoryId] = {
          conflict: item.conflict,
          conflictFiles: item.conflictFiles,
          error: item.error,
        }
      }
    }
    conflictsByRepo.update(current => ({ ...current, ...nextConflicts }))
    if (outcome.ok) {
      banner.set({ tone: 'success', text: t('resultPageMergedSuccess') })
    } else {
      const hasConflict = outcome.results.some(item => item.conflict)
      const firstError = outcome.results.find(item => !item.ok)?.error
      banner.set({
        tone: 'error',
        text: hasConflict ? t('resultPageConflictTitle') : (firstError ?? t('commonError')),
      })
    }
  }

  const handleMerge = async (repositoryId?: string, method?: MergeMethod) => {
    if (!ticketId()) return
    banner.set(null)
    mergingRepoId.set(repositoryId ?? '__all__')
    conflictsByRepo.update((current) => {
      if (!repositoryId) return {}
      const next = { ...current }
      delete next[repositoryId]
      return next
    })
    try {
      const input = repositoryId ? { repositoryId, method } : hasLocalMergeableRepo() ? { method: bulkMethod() } : {}
      const outcome = await mergeMutation.mutateAsync(input)
      applyMergeOutcome(outcome)
    } catch (reason) {
      banner.set({ tone: 'error', text: reason instanceof Error ? reason.message : t('commonError') })
    } finally {
      mergingRepoId.set(null)
    }
  }

  const handleResolveConflict = async (repositoryId: string, conflictFiles: string[], errorText: string | null) => {
    if (!ticketId()) return
    banner.set(null)
    resolvingRepoId.set(repositoryId)
    const feedbackLines = [
      'Please resolve the merge conflict against the target branch and push/update the branch so it merges cleanly.',
      conflictFiles.length > 0 ? `Conflicting files: ${conflictFiles.join(', ')}` : null,
      errorText ? `Error details: ${errorText}` : null,
    ].filter(Boolean)
    try {
      await rejectMutation.mutateAsync({
        resolveConflict: true,
        repositoryIds: [repositoryId],
        feedback: feedbackLines.join('\n'),
      })
      banner.set({ tone: 'success', text: t('resultPageFeedbackSent') })
      conflictsByRepo.update((current) => {
        const next = { ...current }
        delete next[repositoryId]
        return next
      })
    } catch (reason) {
      banner.set({ tone: 'error', text: reason instanceof Error ? reason.message : t('commonError') })
    } finally {
      resolvingRepoId.set(null)
    }
  }

  const handleRejectSubmit = async () => {
    const trimmed = rejectFeedback().trim()
    if (!ticketId() || !trimmed) return
    banner.set(null)
    try {
      await rejectMutation.mutateAsync({ feedback: trimmed })
      banner.set({ tone: 'success', text: t('resultPageFeedbackSent') })
      conflictsByRepo.set({})
      rejectFeedback.set('')
      rejectOpen.set(false)
    } catch (reason) {
      banner.set({ tone: 'error', text: reason instanceof Error ? reason.message : t('commonError') })
    }
  }

  const handleAccept = async () => {
    if (!ticketId()) return
    banner.set(null)
    try {
      await acceptMutation.mutateAsync()
      banner.set({ tone: 'success', text: t('ticketStatusDone') })
    } catch (reason) {
      banner.set({ tone: 'error', text: reason instanceof Error ? reason.message : t('commonError') })
    }
  }

  const handleDismiss = async () => {
    if (!ticketId()) return
    banner.set(null)
    try {
      await dismissMutation.mutateAsync()
      banner.set({ tone: 'success', text: t('ticketStatusCancelled') })
      dismissModalOpen.set(false)
    } catch (reason) {
      banner.set({ tone: 'error', text: reason instanceof Error ? reason.message : t('commonError') })
    }
  }

  const handleExport = async () => {
    if (!ticketId()) return
    banner.set(null)
    try {
      await exportMutation.mutateAsync()
      banner.set({ tone: 'success', text: t('resultPageExportSuccess') })
    } catch (reason) {
      banner.set({ tone: 'error', text: reason instanceof Error ? reason.message : t('commonError') })
    }
  }

  return (
    <View accessibilityLabel={t('resultPageTitle')} style={{ minWidth: 0, gap: 20, paddingBottom: 40 }}>
      <View style={{ alignSelf: 'flex-start' }}>
        <Press
          onPress={() => go(returnTo())}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8 }}
        >
          <ArrowLeftIcon size={16} tintColor={colors.muted} />
          <Text style={{ fontSize: 13, fontWeight: '500', color: colors.muted }}>{t('resultPageBack')}</Text>
        </Press>
      </View>

      <If when={resultQuery.isPending && !resultQuery.data}>
        <Text style={{ fontSize: 12, color: colors.muted }}>{t('commonLoading')}</Text>
      </If>

      <If when={!!resultQuery.error}>
        <Text style={{ fontSize: 12, color: smColor('red') }}>
          {resultQuery.error instanceof Error ? resultQuery.error.message : t('resultPageLoadFailed')}
        </Text>
      </If>

      <If when={!data() && !resultQuery.isPending && !resultQuery.error}>
        <Empty
          title={t('ticketNotFound')}
          description={t('ticketNotFoundDescription')}
          icon={<SupermeshIcon size={28} tintColor={colors.faint} />}
        />
      </If>

      <If when={!!data()}>
        <View style={{ gap: 20, minWidth: 0 }}>
          <View style={{ gap: 12, minWidth: 0 }}>
            <TicketHeader
              ticketId={data()!.ticketId}
              ticket={data()!}
              pr={data()!.prUrl ? data()! : (data()!.repositories.find(repo => repo.prUrl) ?? data()!)}
              sessionId={data()!.latestWorkerId}
              actions={ticketClosed() || rejectOpen()
                ? []
                : [
                    ...(unmergedRepos().length > 0 && active() !== 'overview' ? [{ id: 'review', label: t(hasIssue() ? 'resultReviewConflict' : 'resultReviewRepos'), run: () => active.set('overview') }] : []),
                    ...(unmergedRepos().length > 0 ? [{ id: 'accept', label: t(acceptMutation.isPending ? 'resultPageAccepting' : 'resultPageAcceptComplete'), disabled: anyBusy(), run: () => void handleAccept() }] : []),
                    { id: 'cancel', label: t('resultPageDismissButton'), disabled: anyBusy(), danger: true, run: () => dismissModalOpen.set(true) },
                  ]}
            >
              <If when={Boolean(data()!.ciState && !data()!.repositories.some(repo => repo.ciState))}>
                <RepositoryChecks checks={{ prUrl: null, prState: null, ciState: data()!.ciState }} />
              </If>
              <Button
                variant={ticketClosed() && !canContinueTask() ? 'primary' : 'secondary'}
                size="small"
                label={t('resultPageOpenDetail')}
                onPress={() => openTicket(data()!.ticketId)}
              />
              <If when={canReject() && !rejectOpen()}>
                <If when={!ticketClosed() && unmergedRepos().length === 0}>
                  <Button
                    size="small"
                    variant="primary"
                    disabled={anyBusy()}
                    busy={acceptMutation.isPending}
                    label={t(acceptMutation.isPending ? 'resultPageAccepting' : 'resultPageAcceptComplete')}
                    onPress={() => void handleAccept()}
                  />
                </If>
                <Button
                  size="small"
                  variant={canContinueTask() ? 'primary' : 'secondary'}
                  disabled={anyBusy()}
                  label={t(isTask() ? 'resultPageContinueWorkButton' : 'resultPageRejectButton')}
                  onPress={() => {
                    banner.set(null)
                    rejectOpen.set(true)
                  }}
                />
              </If>
            </TicketHeader>

            <If when={canContinueTask()}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t('resultPageTaskDoneBanner')}</Text>
            </If>

            <If when={banner()?.tone === 'success'}>
              <View style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: smColor('green'),
                backgroundColor: smTint('green', 0.1),
                paddingHorizontal: 12,
                paddingVertical: 8,
              }}>
                <Text style={{ fontSize: 12, color: smColor('green') }}>{banner()!.text}</Text>
                <Press onPress={() => banner.set(null)}>
                  <Text style={{ fontSize: 12, color: colors.muted }}>×</Text>
                </Press>
              </View>
            </If>

            <If when={banner()?.tone === 'error'}>
              <Text style={{ fontSize: 13, color: smColor('red') }}>{banner()!.text}</Text>
            </If>

            <If when={rejectOpen() && canReject()}>
              <View style={{
                minWidth: 0,
                gap: 12,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                padding: 16,
              }}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: colors.text }}>
                  {t(isTask() ? 'resultPageContinueWorkTitle' : 'resultPageRejectTitle')}
                </Text>
                <Input
                  {...inputLook({ multiline: true, style: { width: '100%', minHeight: 96, textAlignVertical: 'top' } })}
                  multiline
                  autoFocus
                  value={rejectFeedback()}
                  disabled={anyBusy()}
                  placeholder={t(isTask() ? 'resultPageContinueWorkPlaceholder' : 'resultPageRejectPlaceholder')}
                  accessibilityLabel={t(isTask() ? 'resultPageContinueWorkTitle' : 'resultPageRejectTitle')}
                  onChange={({ value }) => rejectFeedback.set(value)}
                />
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
                  <Button
                    size="small"
                    variant="ghost"
                    disabled={anyBusy()}
                    label={t('commonCollapse')}
                    onPress={() => rejectOpen.set(false)}
                  />
                  <Button
                    size="small"
                    variant="primary"
                    disabled={anyBusy() || !rejectFeedback().trim()}
                    busy={rejectMutation.isPending}
                    label={t(rejectMutation.isPending ? 'resultPageRejecting' : isTask() ? 'resultPageContinueSubmit' : 'resultPageRejectSubmit')}
                    onPress={() => void handleRejectSubmit()}
                  />
                </View>
              </View>
            </If>
          </View>

          <View style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            borderBottomWidth: 1,
            borderBottomColor: colors.line,
          }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 20 }}>
              <Each of={views()} key={v => v.id}>
                {item => {
                  const selected = () => item().id === active()
                  return (
                    <Press
                      onPress={() => active.set(item().id)}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        paddingVertical: 10,
                        borderBottomWidth: 2,
                        borderBottomColor: selected() ? colors.text : 'transparent',
                      }}
                    >
                      <Text style={{ fontSize: 13, fontWeight: selected() ? '600' : '400', color: selected() ? colors.text : colors.muted }}>
                        {item().label}
                      </Text>
                      <If when={!!item().count}>
                        <Text style={{ fontSize: 12, color: colors.muted }}>{String(item().count)}</Text>
                      </If>
                      <If when={item().id === 'overview' && active() !== 'overview' && hasIssue()}>
                        <Text style={{ fontSize: 12, color: smColor('red') }}>{t('resultPageMergeErrorTitle')}</Text>
                      </If>
                    </Press>
                  )
                }}
              </Each>
            </View>
            <ExportActions deliverables={data()!.deliverables} exporting={exportMutation.isPending} onExport={() => void handleExport()} />
          </View>

          <If when={active() === 'overview'}>
            <DeliveryOverview
              data={data()!}
              reports={
                attachments().artifacts.length > 0
                  ? <ArtifactList artifacts={attachments().artifacts} />
                  : false
              }
            >
              <If when={data()!.repositories.length > 0}>
                <View
                  accessibilityLabel={t('resultPageReposTitle')}
                  style={{
                    minWidth: 0,
                    borderRadius: 16,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                    overflow: 'hidden',
                  }}
                >
                  <Each of={data()!.repositories} key={r => r.repositoryId}>
                    {(repo, idx) => (
                      <View style={{ borderTopWidth: idx() === 0 ? 0 : 1, borderTopColor: colors.line }}>
                        <RepoDeliveryCard
                          repo={repo()}
                          isTask={isTask()}
                          ticketClosed={ticketClosed()}
                          busy={anyBusy()}
                          primary={!hasIssue() && unmergedRepos().length === 1}
                          merging={mergeMutation.isPending && (mergingRepoId() === repo().repositoryId || mergingRepoId() === '__all__')}
                          resolving={rejectMutation.isPending && resolvingRepoId() === repo().repositoryId}
                          conflictState={conflictsByRepo()[repo().repositoryId]}
                          onMerge={(repositoryId, method) => void handleMerge(repositoryId, method)}
                          onResolveConflict={(repositoryId, files, err) => void handleResolveConflict(repositoryId, files, err)}
                        />
                      </View>
                    )}
                  </Each>
                  <If when={!ticketClosed() && unmergedRepos().length > 1}>
                    <View style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      gap: 8,
                      borderTopWidth: 1,
                      borderTopColor: colors.line,
                      paddingHorizontal: 16,
                      paddingVertical: 12,
                    }}>
                      <If when={hasLocalMergeableRepo()}>
                        <MergeMethodSelect
                          scope={t('resultPageMergeAll')}
                          methods={['squash', 'merge']}
                          value={bulkMethod()}
                          disabled={anyBusy()}
                          onChange={next => bulkMethod.set(next)}
                        />
                      </If>
                      <Button
                        size="small"
                        variant={hasIssue() ? 'secondary' : 'primary'}
                        disabled={anyBusy()}
                        busy={mergingRepoId() === '__all__'}
                        label={t(mergingRepoId() === '__all__' ? 'resultPageMerging' : 'resultPageMergeAll')}
                        onPress={() => void handleMerge()}
                      />
                    </View>
                  </If>
                </View>
              </If>
            </DeliveryOverview>
          </If>

          <If when={active() === 'attachments'}>
            <If
              when={attachmentCount() > 0}
              else={<Empty inline title={t('resultAttachmentsEmpty')} />}
            >
              <DeliverableShowcase visuals={attachments().visuals} />
            </If>
          </If>

          <If when={active() === 'process'}>
            <TimelinePanel ticketId={data()!.ticketId} timeline={data()!.timeline} closed />
          </If>
        </View>
      </If>

      <Modal
        open={dismissModalOpen()}
        onClose={() => dismissModalOpen.set(false)}
        title={t('ticketCancelTitle')}
        closeLabel={t('ticketCancelDismiss')}
        description={t('ticketCancelDescription')}
        footer={
          <>
            <Button variant="secondary" disabled={dismissMutation.isPending} label={t('ticketCancelDismiss')} onPress={() => dismissModalOpen.set(false)} />
            <Button
              variant="danger"
              disabled={dismissMutation.isPending}
              busy={dismissMutation.isPending}
              label={t(dismissMutation.isPending ? 'ticketCancelling' : 'ticketCancelConfirm')}
              onPress={() => void handleDismiss()}
            />
          </>
        }
      />
    </View>
  )
}
