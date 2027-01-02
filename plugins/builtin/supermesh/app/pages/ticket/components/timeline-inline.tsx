import { reportFailure } from "../../../failure";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/components/timeline-inline.tsx */
import { computed, signal, Text, View } from 'nsh'
import { createMutation, useQueryClient } from 'nsh-query'
import { postApiSupermeshTicketIdTimeline } from '../../../apis'
import type { PostApiSupermeshTicketidTimelineBody } from '../../../apis/index.type'
import {
  alpha,
  Button,
  colors,
  DropdownButton,
  Icon,
  Input,
  inputLook,
  Menu,
  MenuAction,
  menuPopup,
  Press,
  smColor,
  Tag,
} from '../../../components/primitives'
import { refreshTickets } from '../../../config/refresh'
import { useTranslation } from '../../../hooks/use-translation'
import type { DshSupermeshKey } from '../../../locale'
import {
  orderTimelineTasks,
  pickLatestReportHighlight,
  type TicketTimelineSummary,
  type TicketTimelineTask,
  timelineTrackTasks,
} from '../model'

type PriorityValue = 'P0' | 'P1' | 'P2' | 'P3' | null

const STATUS_META: Record<TicketTimelineTask['status'], {
  label: DshSupermeshKey
  color: () => string
}> = {
  pending: { label: 'ticketDetailTimelineTaskPending', color: () => colors.faint },
  active: { label: 'ticketDetailTimelineTaskActive', color: () => smColor('blue') },
  done: { label: 'ticketDetailTimelineTaskDone', color: () => smColor('green') },
  paused: { label: 'ticketDetailTimelineTaskPaused', color: () => smColor('amber') },
  blocked: { label: 'ticketDetailTimelineTaskBlocked', color: () => smColor('red') },
  retired: { label: 'ticketDetailTimelineTaskRetired', color: () => alpha(colors.text, 0.16) },
}

export function TimelineInline(props: {
  ticketId: string
  timeline: TicketTimelineSummary
  closed: boolean
  compact?: boolean
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const expanded = signal(false)
  const annotationText = signal('')

  const timelineMutation = createMutation(() => ({
    mutationFn: (body: PostApiSupermeshTicketidTimelineBody) =>
      postApiSupermeshTicketIdTimeline({ id: encodeURIComponent(props.ticketId) }, body),
    onSettled: () => refreshTickets(client),
  }))

  const trackTasks = computed(() => timelineTrackTasks(props.timeline.tasks))
  const orderedTasks = computed(() => orderTimelineTasks(props.timeline.tasks))
  const highlight = computed(() => pickLatestReportHighlight(props.timeline.latestReport))

  const doneCount = () => props.timeline.progress[0]
  const totalCount = () => props.timeline.progress[1]
  const progressPct = () => (totalCount() > 0 ? Math.min(100, Math.round((doneCount() / totalCount()) * 100)) : 0)
  const interactive = () => Boolean(props.timeline.available && !props.closed)
  const treeId = () => props.timeline.activeTreeId ?? undefined

  const priorityItems = () => [
    { id: 'P0', label: 'P0' },
    { id: 'P1', label: 'P1' },
    { id: 'P2', label: 'P2' },
    { id: 'P3', label: 'P3' },
    { id: '__clear__', label: t('ticketDetailTimelinePriorityClear') },
  ]

  const runAction = async (body: PostApiSupermeshTicketidTimelineBody): Promise<boolean> => {
    try {
      await timelineMutation.mutateAsync(body)
      return true
    } catch (reason) {
      reportFailure(reason instanceof Error ? reason.message : t('commonError'))
      return false
    }
  }

  const handleAnnotate = async (): Promise<void> => {
    const trimmed = annotationText().trim()
    if (!trimmed) return
    const ok = await runAction({
      action: 'annotate',
      target: { kind: 'tree', treeId: treeId() },
      text: trimmed,
    })
    if (ok) annotationText.set('')
  }

  const highlightColor = () => {
    const h = highlight()
    if (!h) return colors.faint
    return h.kind === 'uncertainty' ? smColor('amber') : h.kind === 'action' ? smColor('blue') : colors.faint
  }
  const highlightPrefix = () => {
    const h = highlight()
    if (!h) return ''
    return t(
      h.kind === 'uncertainty'
        ? 'ticketTimelineReportUncertaintyPrefix'
        : h.kind === 'action'
          ? 'ticketTimelineReportActionPrefix'
          : 'ticketTimelineReportProgressPrefix',
    )
  }

  return (
    <View
      style={{
        gap: 6,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: alpha(colors.raised, 0.55),
        paddingHorizontal: 10,
        paddingVertical: 8,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
          <Text
            style={{
              fontSize: 11,
              fontWeight: "500",
              color: colors.muted,
              fontVariant: ["tabular-nums"],
            }}
          >
            {`${doneCount()}/${totalCount()}`}
          </Text>
          <If when={!!props.timeline.activeTask?.priority}>
            <Tag tone="info">{props.timeline.activeTask!.priority!}</Tag>
          </If>
        </View>
        <If when={props.timeline.tasks.length > 0}>
          <Press
            onPress={() => expanded.update(v => !v)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <Text style={{ fontSize: 11, fontWeight: '500', color: colors.muted }}>
              {expanded()
                ? t('ticketTimelineCollapse')
                : t('ticketTimelineExpand', { count: props.timeline.tasks.length })}
            </Text>
            <Icon name={expanded() ? 'chevron-up' : 'chevron-down'} size={12} tint={colors.muted} />
          </Press>
        </If>
      </View>

      <If
        when={trackTasks().length > 0}
        else={
          <If when={totalCount() > 0}>
            <View style={{ height: 6, width: '100%', borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden' }}>
              <View style={{ height: 6, width: `${progressPct()}%`, borderRadius: 3, backgroundColor: smColor('blue') }} />
            </View>
          </If>
        }
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, width: '100%' }}>
          <Each of={trackTasks()} key={task => task.id}>
            {task => (
              <View
                style={{
                  flex: 1,
                  minWidth: 5,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: STATUS_META[task().status].color(),
                }}
              />
            )}
          </Each>
        </View>
      </If>

      <If when={!!props.timeline.activeTask}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <View style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            flexShrink: 0,
            backgroundColor: STATUS_META[props.timeline.activeTask!.status].color(),
          }} />
          <Text style={{ fontSize: 11, lineHeight: 16, color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
            {props.timeline.activeTask!.title}
          </Text>
        </View>
      </If>

      <If when={!!highlight()}>
        <Text style={{ fontSize: 11, lineHeight: 16, color: highlightColor(), numberOfLines: 1 }}>
          <Text style={{ fontWeight: '600', color: highlightColor() }}>{`${highlightPrefix()}: `}</Text>
          {highlight()!.text}
        </Text>
      </If>

      <If when={expanded() && orderedTasks().length > 0}>
        <View style={{ gap: 8, marginTop: 4, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 }}>
          <If when={interactive() && !!treeId()}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6 }}>
              <Button
                size="small"
                variant="secondary"
                disabled={timelineMutation.isPending}
                label={t('ticketTimelineTreePause')}
                onPress={() => void runAction({ action: 'control', target: { kind: 'tree', treeId: treeId() }, intent: 'pause' })}
              />
              <Button
                size="small"
                variant="secondary"
                disabled={timelineMutation.isPending}
                label={t('ticketTimelineTreeResume')}
                onPress={() => void runAction({ action: 'control', target: { kind: 'tree', treeId: treeId() }, intent: 'resume' })}
              />
            </View>
          </If>

          <If when={!props.timeline.available}>
            <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>
              {t('ticketDetailTimelineUnavailable')}
            </Text>
          </If>

          <View style={{ gap: 4 }}>
            <Each of={orderedTasks()} key={entry => entry.task.id}>
              {entry => {
                const task = () => entry().task
                const depth = () => entry().depth
                const meta = () => STATUS_META[task().status]
                const isPaused = () => task().status === 'paused'
                const canControl = () => interactive() && (task().status === 'active' || task().status === 'pending' || task().status === 'paused')
                const struck = () => task().status === 'done' || task().status === 'retired'
                return (
                  <View style={{ paddingLeft: depth() * 12, gap: 2 }}>
                    <View style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                    }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, flexShrink: 0, backgroundColor: meta().color() }} />
                        <Text style={{
                          fontSize: 11,
                          color: struck() ? colors.faint : colors.text,
                          textDecorationLine: struck() ? 'line-through' : 'none',
                          numberOfLines: 1,
                          flexShrink: 1,
                        }}>
                          {task().title}
                        </Text>
                        <If when={task().done[1] > 0}>
                          <Text style={{ fontSize: 10, color: colors.faint, fontVariant: ['tabular-nums'], flexShrink: 0 }}>
                            {`${task().done[0]}/${task().done[1]}`}
                          </Text>
                        </If>
                        <If when={!interactive() && !!task().priority}>
                          <Tag tone="info">{task().priority!}</Tag>
                        </If>
                      </View>

                      <If when={interactive()}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                          <Menu
                            margin={8}
                            offset={4}
                            {...menuPopup()}
                            trigger={
                              <DropdownButton
                                size="small"
                                variant="ghost"
                                disabled={timelineMutation.isPending}
                                label={task().priority ?? 'P?'}
                              />
                            }
                          >
                            <Each of={priorityItems()} key={p => p.id}>
                              {item => (
                                <MenuAction
                                  label={item().label}
                                  checked={(task().priority ?? '__clear__') === item().id}
                                  onSelect={() => {
                                    const priority: PriorityValue = item().id === '__clear__' ? null : item().id as 'P0' | 'P1' | 'P2' | 'P3'
                                    void runAction({ action: 'priority', treeId: treeId(), taskId: task().id, priority })
                                  }}
                                />
                              )}
                            </Each>
                          </Menu>
                          <If when={canControl()}>
                            <Button
                              size="small"
                              variant="ghost"
                              disabled={timelineMutation.isPending}
                              label={t(isPaused() ? 'ticketDetailTimelineResume' : 'ticketDetailTimelinePause')}
                              onPress={() => void runAction({
                                action: 'control',
                                target: { kind: 'task', treeId: treeId(), taskId: task().id },
                                intent: isPaused() ? 'resume' : 'pause',
                              })}
                            />
                          </If>
                        </View>
                      </If>
                    </View>
                    <If when={!!task().note}>
                      <Text style={{ paddingLeft: 12, fontSize: 10, lineHeight: 15, color: colors.faint, numberOfLines: 2 }}>
                        {task().note!}
                      </Text>
                    </If>
                  </View>
                )
              }}
            </Each>
          </View>

          <If when={interactive()}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Input
                {...inputLook({ style: { flex: 1, minWidth: 0, height: 28, fontSize: 11 } })}
                value={annotationText()}
                placeholder={t('ticketTimelineAnnotateShortPlaceholder')}
                accessibilityLabel={t('ticketTimelineAnnotateShortPlaceholder')}
                disabled={timelineMutation.isPending}
                onChange={({ value }) => annotationText.set(value)}
                onSubmit={() => void handleAnnotate()}
              />
              <Button
                size="small"
                variant="secondary"
                disabled={timelineMutation.isPending || !annotationText().trim()}
                label={t('ticketDetailTimelineAnnotateSubmit')}
                onPress={() => void handleAnnotate()}
              />
            </View>
          </If>

        </View>
      </If>
    </View>
  )
}
