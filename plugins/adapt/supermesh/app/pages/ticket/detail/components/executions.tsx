/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/executions.tsx */
import { signal, Text, View } from 'nsh'
import type { GetApiSupermeshTicketidResponse } from '../../../../apis/index.type'
import { Empty } from '../../../../components/empty'
import { Button, colors, Press, smColor } from '../../../../components/primitives'
import { useDshContext } from '../../../../hooks/use-dsh-context'
import { useTicketSessions } from '../../../../hooks/use-ticket-sessions'
import { useTranslation } from '../../../../hooks/use-translation'
import type { DshSupermeshKey } from '../../../../locale'
import { Section } from './section'

type Execution = GetApiSupermeshTicketidResponse['executions'][number]

const STATUS: Record<Execution['status'], DshSupermeshKey> = {
  queued: 'ticketStatusQueued',
  running: 'ticketStatusRunning',
  ended: 'ticketEnded',
}

const OUTCOME: Record<
  NonNullable<Execution["endedReason"] | Execution["reportState"]>,
  DshSupermeshKey
> = {
  completed: "ticketStatusDone",
  idle: "ticketWorkerIdle",
  stopped: "ticketStopped",
  restarted: "ticketRestarted",
  failed: "resultPageVerifyStatusFailed",
  ready: "ticketReported",
  dropped: "ticketDropped",
};

export function Executions(props: {
  executions: Execution[];
  waitingForAnswer: boolean;
  closed: boolean;
}) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const sessions = useTicketSessions();
  const expandedTech = signal<Record<string, boolean>>({});
  const toggleTech = (id: string) => expandedTech.update((prev) => ({ ...prev, [id]: !prev[id] }));

  const sorted = () => [...props.executions].sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  return (
    <Section
      title={t('ticketDetailExecutionsTitle')}
      meta={
        <If when={props.executions.length > 0}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{String(props.executions.length)}</Text>
        </If>
      }
    >
      <If when={props.executions.length > 0} else={<Empty inline title={t('ticketDetailExecutionsEmpty')} />}>
        <View>
          <Each of={sorted()} key={e => e.id}>
            {(exec, idx) => {
              const start = () => exec().startedAt ?? exec().createdAt
              const sessionId = () => sessions().get(exec().id)
              const state = () => {
                const { endedReason, reportState, status } = exec();
                if (
                  endedReason === "idle" ||
                  (!props.closed && endedReason === "completed" && !reportState)
                )
                  return props.waitingForAnswer ? "ticketWorkerWaitingHuman" : "ticketWorkerIdle";
                return endedReason ? OUTCOME[endedReason] : STATUS[status];
              };
              const report = () => (exec().reportState ? OUTCOME[exec().reportState!] : null);
              const failed = () =>
                exec().reportState === "failed" || exec().endedReason === "failed";
              const timeRange = () => {
                const s = start()
                const sDate = new Date(s)
                const e = exec().endedAt
                if (!e) return sDate.toLocaleString()
                const eDate = new Date(e)
                const endStr = sDate.toDateString() === eDate.toDateString() ? eDate.toLocaleTimeString() : eDate.toLocaleString()
                return `${sDate.toLocaleString()} – ${endStr}`
              }
              return (
                <View style={{
                  borderTopWidth: idx() === 0 ? 0 : 1,
                  borderTopColor: colors.line,
                  paddingVertical: 12,
                  gap: 6,
                }}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 10, minWidth: 0, flexShrink: 1 }}>
                      <Text style={{ fontSize: 13, fontWeight: '500', color: failed() ? smColor('red') : colors.text }}>
                        {`${t(state())}${report() && report() !== state() ? ` · ${t(report()!)}` : ''}`}
                      </Text>
                      <Text style={{ fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] }}>
                        {timeRange()}
                      </Text>
                    </View>
                    <If when={!!sessionId()}>
                      <Button
                        size="small"
                        variant="secondary"
                        label={t('overviewOpenSession')}
                        onPress={() => {
                          const sid = sessionId()
                          if (sid) ctx.uiWorkspace.openSession(sid)
                        }}
                      />
                    </If>
                  </View>

                  <View style={{ gap: 4 }}>
                    <Press onPress={() => toggleTech(exec().id)} style={{ alignSelf: 'flex-start' }}>
                      <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketTechnicalDetails')}</Text>
                    </Press>
                    <If when={!!expandedTech()[exec().id]}>
                      <View style={{ gap: 2 }}>
                        <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>
                          {`${t('ticketSessionId')} · ${exec().id}`}
                        </Text>
                        <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>
                          {[exec().status, exec().endedReason, exec().reportState].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                    </If>
                  </View>
                </View>
              )
            }}
          </Each>
        </View>
      </If>
    </Section>
  )
}
