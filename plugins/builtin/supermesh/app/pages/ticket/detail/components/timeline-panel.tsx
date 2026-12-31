/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/timeline-panel.tsx */
import { signal, Text, View } from 'nsh'
import { createMutation, useQueryClient } from 'nsh-query'
import { postApiSupermeshTicketIdTimeline } from '../../../../apis'
import type { GetApiSupermeshTicketidResponse, PostApiSupermeshTicketidTimelineBody } from '../../../../apis/index.type'
import { Empty } from '../../../../components/empty'
import { InlineChoiceMenu } from '../../../../components/inline-choice-menu'
import {
  Button,
  colors,
  DropdownButton,
  Input,
  inputLook,
  Menu,
  MenuAction,
  menuPopup,
  Press,
  smColor,
} from '../../../../components/primitives'
import { refreshTickets } from '../../../../config/refresh'
import { useTranslation } from '../../../../hooks/use-translation'
import type { DshSupermeshKey } from '../../../../locale'
import { isOpaqueIdentifier } from '../../../../utils/display'
import { orderTimelineTasks } from '../../model'
import { Section } from './section'

type TimelineSnapshot = NonNullable<GetApiSupermeshTicketidResponse['timeline']>
type TimelineTask = TimelineSnapshot['tasks'][number]
type Control = NonNullable<TimelineSnapshot['annotations'][number]['control']>

const TASK_STATUS: Record<TimelineTask['status'], DshSupermeshKey> = {
  pending: 'ticketDetailTimelineTaskPending',
  active: 'ticketDetailTimelineTaskActive',
  done: 'ticketDetailTimelineTaskDone',
  paused: 'ticketDetailTimelineTaskPaused',
  blocked: 'ticketDetailTimelineTaskBlocked',
  retired: 'ticketDetailTimelineTaskRetired',
}

const CONTROL_STATUS: Record<Control['delivery'] | NonNullable<Control['outcome']>['status'], DshSupermeshKey> = {
  completed: 'ticketStatusDone',
  answered: 'ticketControlAnswered',
  applied: 'ticketControlApplied',
  unavailable: 'ticketControlUnavailable',
  superseded: 'ticketControlSuperseded',
  accepted: 'ticketControlAccepted',
  sending: 'ticketControlSending',
  unknown: 'ticketControlUnknown',
}

const PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const
const REPORT_SECTIONS = [
  ['progress', 'ticketDetailTimelineReportProgress'],
  ['uncertainties', 'ticketDetailTimelineReportUncertainties'],
  ['userActions', 'ticketDetailTimelineReportUserActions'],
] as const

export function TimelinePanel(props: {
  ticketId: string
  timeline: TimelineSnapshot | null
  closed: boolean
}) {
  const wide = signal(false)
  const { t } = useTranslation()
  const client = useQueryClient()
  const annotationText = signal('')
  const targetTaskId = signal('')
  const showAnnotate = signal(false)
  const showAnnotations = signal(false)
  const showReports = signal(false)
  const showTech = signal(false)

  const timelineMutation = createMutation(() => ({
    mutationFn: (body: PostApiSupermeshTicketidTimelineBody) =>
      postApiSupermeshTicketIdTimeline({ id: encodeURIComponent(props.ticketId) }, body),
    onSettled: () => refreshTickets(client),
  }))

  const tree = () => {
    const tl = props.timeline
    if (!tl) return undefined
    return tl.trees.find(item => item.id === tl.activeTreeId) ?? tl.trees.at(-1)
  }
  const treeId = () => tree()?.id ?? props.timeline?.activeTreeId ?? undefined
  const tasks = () => {
    const tl = props.timeline
    if (!tl) return []
    return orderTimelineTasks(tree()?.tasks ?? tl.tasks)
  }
  const done = () => props.timeline?.progress[0] ?? 0
  const total = () => props.timeline?.progress[1] ?? 0
  const interactive = () => Boolean(props.timeline?.available && !props.closed)
  const isEmpty = () => {
    const tl = props.timeline
    if (!tl) return true
    return !tasks().length && !total() && !tl.reports.length && !tl.annotations.length && !treeId() && !tl.error
  }

  const selectedTask = () => tasks().find(({ task }) => task.id === targetTaskId())?.task
  const missingTarget = () => Boolean(targetTaskId() && !selectedTask())
  const priorityItems = () => [
    ...PRIORITIES.map(priority => ({ id: priority, label: priority })),
    { id: 'clear', label: t('ticketDetailTimelinePriorityClear') },
  ]
  const controls = () => (props.timeline?.annotations ?? []).filter(item => item.control)
  const hasTechnical = () => Boolean(
    timelineMutation.error?.message
    || props.timeline?.error
    || controls().length
    || isOpaqueIdentifier(tree()?.title),
  )

  const submitAnnotation = () => {
    const text = annotationText().trim()
    if (!text || missingTarget() || timelineMutation.isPending) return
    const sel = selectedTask()
    timelineMutation.mutate({
      action: 'annotate',
      target: sel ? { kind: 'task', treeId: treeId(), taskId: sel.id } : { kind: 'tree', treeId: treeId() },
      text,
    }, { onSuccess: () => annotationText.set('') })
  }

  return (
    <If
      when={!!props.timeline && !isEmpty()}
      else={
        <Empty
          inline
          title={t(props.timeline && !props.timeline.available ? 'ticketDetailTimelineUnavailable' : 'ticketDetailTimelineEmpty')}
        />
      }
    >
      <Section
        title={t('ticketDetailTimelineTitle')}
        meta={
          <If when={total() > 0}>
            <Text style={{ fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] }}>
              {t('ticketBoardTimelineProgress', { done: done(), total: total() })}
            </Text>
          </If>
        }
      >
        <If when={total() > 0}>
          <View style={{ height: 4, width: '100%', borderRadius: 2, backgroundColor: colors.line, overflow: 'hidden' }}>
            <View style={{
              height: 4,
              width: `${Math.min(100, (done() / total()) * 100)}%`,
              borderRadius: 2,
              backgroundColor: colors.text,
            }} />
          </View>
        </If>

        <If when={Boolean(tree()?.title || (interactive() && treeId()))}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: '500', color: colors.text }}>
              {isOpaqueIdentifier(tree()?.title) ? t('ticketDetailTimelineTasks') : (tree()?.title ?? '')}
            </Text>
            <If when={interactive() && !!treeId()}>
              <Button
                size="small"
                variant="ghost"
                disabled={timelineMutation.isPending}
                label={t('ticketDetailTimelinePause')}
                onPress={() => timelineMutation.mutate({ action: 'control', target: { kind: 'tree', treeId: treeId() }, intent: 'pause' })}
              />
              <Button
                size="small"
                variant="ghost"
                disabled={timelineMutation.isPending}
                label={t('ticketDetailTimelineResume')}
                onPress={() => timelineMutation.mutate({ action: 'control', target: { kind: 'tree', treeId: treeId() }, intent: 'resume' })}
              />
            </If>
          </View>
        </If>

        <If when={!props.timeline!.available}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketDetailTimelineUnavailable')}</Text>
        </If>

        <If when={Boolean(timelineMutation.error || (props.timeline!.available && props.timeline!.error))}>
          <Text style={{ fontSize: 12, color: smColor('red') }}>{t('commonError')}</Text>
        </If>

        <If when={tasks().length > 0}>
          <View accessibilityLabel={t('ticketDetailTimelineTasks')}>
            <Each of={tasks()} key={entry => entry.task.id}>
              {(entry, idx) => {
                const task = () => entry().task
                const depth = () => entry().depth
                return (
                  <View style={{
                    borderTopWidth: idx() === 0 ? 0 : 1,
                    borderTopColor: colors.line,
                    paddingVertical: 8,
                    paddingLeft: depth() * 14,
                    gap: 4,
                  }}>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                      <Text style={{ fontSize: 12, color: task().status === 'blocked' ? smColor('red') : colors.muted }}>
                        {t(TASK_STATUS[task().status])}
                      </Text>
                      <Text style={{ flex: 1, minWidth: 160, fontSize: 13, color: colors.text }}>
                        {task().title}
                      </Text>
                      <If when={task().done[1] > 0}>
                        <Text style={{ fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] }}>
                          {`${task().done[0]}/${task().done[1]}`}
                        </Text>
                      </If>
                      <If
                        when={interactive()}
                        else={
                          <If when={!!task().priority}>
                            <Text style={{ fontSize: 12, color: colors.muted }}>{task().priority!}</Text>
                          </If>
                        }
                      >
                        <Menu
                          margin={8}
                          offset={4}
                          {...menuPopup()}
                          trigger={
                            <DropdownButton
                              size="small"
                              variant="ghost"
                              disabled={timelineMutation.isPending}
                              label={task().priority ?? t('ticketPriority')}
                              accessibilityLabel={`${task().title} · ${t('ticketPriority')}${task().priority ? `: ${task().priority}` : ''}`}
                            />
                          }
                        >
                          <Each of={priorityItems()} key={p => p.id}>
                            {item => (
                              <MenuAction
                                label={item().label}
                                checked={(task().priority ?? 'clear') === item().id}
                                onSelect={() => {
                                  const priority = PRIORITIES.find(p => p === item().id) ?? null
                                  if (!timelineMutation.isPending && priority !== (task().priority ?? null)) {
                                    timelineMutation.mutate({ action: 'priority', treeId: treeId(), taskId: task().id, priority })
                                  }
                                }}
                              />
                            )}
                          </Each>
                        </Menu>
                      </If>
                      <If when={interactive() && (task().status === 'active' || task().status === 'pending' || task().status === 'paused')}>
                        <Button
                          size="small"
                          variant="ghost"
                          disabled={timelineMutation.isPending}
                          label={t(task().status === 'paused' ? 'ticketDetailTimelineResume' : 'ticketDetailTimelinePause')}
                          onPress={() => timelineMutation.mutate({
                            action: 'control',
                            target: { kind: 'task', treeId: treeId(), taskId: task().id },
                            intent: task().status === 'paused' ? 'resume' : 'pause',
                          })}
                        />
                      </If>
                    </View>
                    <If when={!!task().note}>
                      <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{task().note!}</Text>
                    </If>
                  </View>
                )
              }}
            </Each>
          </View>
        </If>

        <If when={interactive()}>
          <View style={{ gap: 8 }}>
            <Press onPress={() => showAnnotate.update(v => !v)} style={{ alignSelf: 'flex-start' }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketDetailTimelineAnnotateSubmit')}</Text>
            </Press>
            <If when={showAnnotate()}>
              <View onLayout={({ bounds }) => wide.set(bounds.size.width >= 440)} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <View style={{ width: wide() ? 160 : '100%', minWidth: 0 }}>
                  <InlineChoiceMenu
                    label={t('ticketDetailTimelineTasks')}
                    disabled={timelineMutation.isPending}
                    value={targetTaskId()}
                    options={[
                      { id: '', label: t('ticketDetailTimelineAnnotateTargetTree') },
                      ...(missingTarget() ? [{ id: targetTaskId(), label: t('ticketControlUnavailable'), disabled: true }] : []),
                      ...tasks().map(({ task }) => ({ id: task.id, label: t('ticketDetailTimelineAnnotateTargetTask', { title: task.title }) })),
                    ]}
                    onChange={next => targetTaskId.set(next)}
                  />
                </View>
                <Input
                  {...inputLook({ style: { flex: 1, minWidth: 180 } })}
                  value={annotationText()}
                  placeholder={t('ticketDetailTimelineAnnotatePlaceholder')}
                  accessibilityLabel={t('ticketDetailTimelineAnnotatePlaceholder')}
                  disabled={timelineMutation.isPending}
                  onChange={({ value }) => annotationText.set(value)}
                  onSubmit={submitAnnotation}
                />
                <Button
                  size="small"
                  variant="secondary"
                  disabled={timelineMutation.isPending || missingTarget() || !annotationText().trim()}
                  label={t('ticketDetailTimelineAnnotateSubmit')}
                  onPress={submitAnnotation}
                />
              </View>
            </If>
          </View>
        </If>

        <If when={props.timeline!.annotations.length > 0}>
          <View style={{ gap: 8 }}>
            <Press onPress={() => showAnnotations.update(v => !v)} style={{ alignSelf: 'flex-start' }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {`${t('ticketDetailTimelineAnnotations')} · ${props.timeline!.annotations.length}`}
              </Text>
            </Press>
            <If when={showAnnotations()}>
              <View style={{ gap: 12 }}>
                <Each of={[...props.timeline!.annotations].reverse()} key={a => a.id}>
                  {item => {
                    const targetTask = () => {
                      const tg = item().target
                      return tg.kind === 'task' ? tasks().find(entry => entry.task.id === tg.task)?.task : null
                    }
                    const label = () => {
                      const c = item().control
                      if (!c) return item().text
                      return [
                        targetTask()?.title,
                        t(c.action === 'pause' ? 'ticketDetailTimelinePause' : 'ticketDetailTimelineResume'),
                        t(CONTROL_STATUS[c.outcome?.status ?? c.delivery]),
                      ].filter(Boolean).join(' · ')
                    }
                    return (
                      <View style={{ gap: 4 }}>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
                          <Text style={{ fontSize: 13, color: colors.text, flexShrink: 1 }}>{label()}</Text>
                          <Text style={{ fontSize: 12, color: colors.faint, fontVariant: ['tabular-nums'] }}>
                            {new Date(item().createdAt).toLocaleString()}
                          </Text>
                        </View>
                        <If when={!!item().reply}>
                          <View style={{ borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 12 }}>
                            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{item().reply!.text}</Text>
                          </View>
                        </If>
                      </View>
                    )
                  }}
                </Each>
              </View>
            </If>
          </View>
        </If>

        <If when={props.timeline!.reports.length > 0}>
          <View style={{ gap: 8 }}>
            <Press onPress={() => showReports.update(v => !v)} style={{ alignSelf: 'flex-start' }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {`${t('ticketDetailTimelineReports')} · ${props.timeline!.reports.length}`}
              </Text>
            </Press>
            <If when={showReports()}>
              <View style={{ gap: 16 }}>
                <Each of={[...props.timeline!.reports].reverse()} key={r => r.id}>
                  {report => (
                    <View style={{ gap: 6 }}>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                        <Text style={{ fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] }}>
                          {`${new Date(report().start).toLocaleString()} – ${new Date(report().end).toLocaleTimeString()}`}
                        </Text>
                        <Text style={{ fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] }}>
                          {t('ticketToolCount', { count: report().toolCount })}
                        </Text>
                      </View>
                      <Each of={[...REPORT_SECTIONS]} key={pair => pair[0]}>
                        {pair => {
                          const lines = () => report().summary[pair()[0]]
                          return (
                            <If when={lines().length > 0}>
                              <View style={{ gap: 4 }}>
                                <Text style={{ fontSize: 12, fontWeight: '500', color: colors.muted }}>{t(pair()[1])}</Text>
                                <View style={{ paddingLeft: 12, gap: 2 }}>
                                  <Each of={lines()} key={(_l, i) => `${report().id}:${pair()[0]}:${i}`}>
                                    {line => (
                                      <Text style={{ fontSize: 13, lineHeight: 20, color: colors.text }}>
                                        {`• ${line()}`}
                                      </Text>
                                    )}
                                  </Each>
                                </View>
                              </View>
                            </If>
                          )
                        }}
                      </Each>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </If>

        <If when={hasTechnical()}>
          <View style={{ gap: 4 }}>
            <Press onPress={() => showTech.update(v => !v)} style={{ alignSelf: 'flex-start' }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketTechnicalDetails')}</Text>
            </Press>
            <If when={showTech()}>
              <View style={{ gap: 4 }}>
                <If when={isOpaqueIdentifier(tree()?.title)}>
                  <Text style={{ fontSize: 12, color: colors.faint, userSelect: 'text' }}>{tree()?.title ?? ''}</Text>
                </If>
                <If when={!!props.timeline!.error}>
                  <Text style={{ fontSize: 12, color: colors.faint, userSelect: 'text' }}>{props.timeline!.error!}</Text>
                </If>
                <If when={!!timelineMutation.error}>
                  <Text style={{ fontSize: 12, color: colors.faint, userSelect: 'text' }}>{timelineMutation.error?.message ?? ''}</Text>
                </If>
                <Each of={controls()} key={c => c.id}>
                  {item => (
                    <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>
                      {`${new Date(item().createdAt).toLocaleString()} · ${[item().control?.action, item().control?.delivery, item().control?.outcome?.status, item().text].filter(Boolean).join(' · ')}`}
                    </Text>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </If>
      </Section>
    </If>
  )
}
