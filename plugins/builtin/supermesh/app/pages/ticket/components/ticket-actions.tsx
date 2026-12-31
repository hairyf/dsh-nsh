/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/components/ticket-actions.tsx */
import { openUrl, View } from 'nsh'
import type { GetApiSupermeshTicketResponse } from '../../../apis/index.type'
import { Button } from '../../../components/primitives'
import { useDshContext } from '../../../hooks/use-dsh-context'
import { useActions } from '../../../hooks/use-store'
import { useTicketSessions } from '../../../hooks/use-ticket-sessions'
import { useTranslation } from '../../../hooks/use-translation'
import { ticketPrimaryPrUrl } from '../model'

export function TicketActions(props: {
  task: GetApiSupermeshTicketResponse['data'][number]
  board?: boolean
}) {
  const { t } = useTranslation()
  const ctx = useDshContext()
  const { openResult } = useActions()
  const sessions = useTicketSessions()
  const sessionId = () => sessions().get(props.task.activeSessionId ?? props.task.latestWorkerId ?? '')
  const prUrl = () => ticketPrimaryPrUrl(props.task.repositories)
  const hasResult = () => props.task.status === 'ready' || props.task.status === 'done'
  const variant = () => (props.board ? 'ghost' : 'secondary')
  const visible = () => Boolean(prUrl() || sessionId() || hasResult())

  return (
    <If when={visible()}>
      <View style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        flexShrink: 0,
        gap: props.board ? 4 : 6,
        paddingLeft: props.board || ctx.contentWidth() >= 760 ? 0 : 24,
      }}>
        <If when={!!prUrl()}>
          <Button
            size="small"
            variant={variant()}
            label={t('overviewOpenPr')}
            onPress={() => {
              const url = prUrl()
              if (url) void openUrl(url).catch(() => undefined)
            }}
          />
        </If>
        <If when={!!sessionId()}>
          <Button
            size="small"
            variant={variant()}
            label={t('overviewOpenSession')}
            onPress={() => {
              const id = sessionId()
              if (id) ctx.uiWorkspace.openSession(id)
            }}
          />
        </If>
        <If when={hasResult()}>
          <Button
            size="small"
            variant={props.board ? 'ghost' : 'primary'}
            label={t('ticketBoardOpenResult')}
            onPress={() => openResult(props.task.id)}
          />
        </If>
      </View>
    </If>
  )
}
