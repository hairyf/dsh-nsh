/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/arrivals.tsx */
import { signal, Text, View } from 'nsh'
import type { GetApiSupermeshTicketidResponse } from '../../../../apis/index.type'
import { Empty } from '../../../../components/empty'
import { FollowupStateText } from '../../../../components/followup'
import { More } from '../../../../components/more'
import { Pagination } from '../../../../components/pagination'
import { colors, Press, smColor, SmMarkdown } from '../../../../components/primitives'
import { useActions } from '../../../../hooks/use-store'
import { useTranslation } from '../../../../hooks/use-translation'
import { isOpaqueIdentifier, sanitizeChatText } from '../../../../utils/display'
import { Section } from './section'

const PAGE_SIZE = 3
const PR_STATES = { open: 'ticketPrOpen', merged: 'ticketPrMerged', closed: 'ticketPrClosed' } as const
const CI_STATES = { passing: 'resultPageVerifyStatusPassed', failing: 'resultPageVerifyStatusFailed', running: 'ticketStatusRunning', pending: 'resultPageStepStatusPending' } as const

type Records = Pick<GetApiSupermeshTicketidResponse, 'triggers' | 'inbox' | 'followups'>

interface Arrival {
  id: string
  threadId: string | null
  message: string
  at: string
  actor?: string | null
  kind?: Records['triggers'][number]['kind']
  messages: Records['inbox']
}

function collectRecords({ triggers, inbox, followups }: Records): Arrival[] {
  const rows = new Map<string, Arrival>()
  for (const trigger of triggers) {
    rows.set(`trigger:${trigger.id}`, { id: `trigger:${trigger.id}`, threadId: trigger.threadId, message: trigger.text, at: trigger.at, actor: trigger.actorName, kind: trigger.kind, messages: [] })
  }
  const messages = new Map(inbox.map(item => [item.id, item]))
  for (const item of followups)
    messages.set(item.id, item)
  for (const item of messages.values()) {
    const id = item.triggerId ? `trigger:${item.triggerId}` : `inbox:${item.id}`
    const row = rows.get(id)
    if (row) {
      row.threadId ??= item.threadId
      row.messages.push(item)
      if (!row.message.trim())
        row.message = item.message
    }
    else {
      rows.set(id, { id, threadId: item.threadId, message: item.message, at: item.createdAt, messages: [item] })
    }
  }
  return [...rows.values()].sort((a, b) => b.at.localeCompare(a.at))
}

function reviewMarkdown(text: string): string {
  return sanitizeChatText(text)
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g)
    .map((part, index) => index % 2
      ? part
      : part
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/<picture\b[^>]*>[\s\S]*?<\/picture>/gi, '')
          .replace(/<\/?(?:summary|details|br|hr|dl|dt|dd)\b[^>]*>/gi, '\n\n')
          .replace(/<\/?(?:img|source|sub|sup|a|div|span|p)\b[^>]*>/gi, '')
          .replace(/&nbsp;/gi, ' '))
    .join('')
    .trim()
}

export function Arrivals(props: Records) {
  const { t } = useTranslation()
  const { openThread } = useActions()
  const current = signal(1)

  const renderMessage = (message: string): string => {
    const text = reviewMarkdown(message)
    const pr = /^(PR #\d+): (open|merged|closed), CI (passing|failing|running|pending)$/.exec(text)
    if (pr) {
      const state = PR_STATES[pr[2] as keyof typeof PR_STATES]
      const ci = CI_STATES[pr[3] as keyof typeof CI_STATES]
      return `${pr[1]} ${t(state)} · CI ${t(ci)}`
    }
    const match =
      /^Worker (.+?) (paused waiting for an answer\. It will automatically resume once answered\.|ended its turn without reporting\. The ticket is still open and the worker can receive follow-up messages\.|finished\. It cannot receive follow-up messages\.|was stopped before it finished\.|failed before it finished\.)(?:\s+Its closing message:|\s+It left no closing message\.|$)/.exec(
        text,
      );
    if (!match) return text;
    const name = match[1]!;
    const action = match[2]!.split(" ")[0];
    const label =
      action === "paused"
        ? "ticketWorkerWaiting"
        : action === "ended"
          ? "ticketWorkerUnreported"
          : action === "finished."
            ? "ticketWorkerFinished"
            : action === "was"
              ? "ticketWorkerStopped"
              : "ticketWorkerFailed";
    const messageBody = text.slice(match[0].length).trim();
    const status = t(label, { name: isOpaqueIdentifier(name) ? "" : name });
    return messageBody ? `${status}\n\n${messageBody}` : status;
  };

  const arrivals = () => collectRecords({ triggers: props.triggers, inbox: props.inbox, followups: props.followups })
  const followups = () => new Map(props.followups.map(item => [item.id, item.followup]))
  const count = () => Math.ceil(arrivals().length / PAGE_SIZE)
  const page = () => Math.min(current(), Math.max(count(), 1))
  const visible = () => arrivals().slice((page() - 1) * PAGE_SIZE, page() * PAGE_SIZE)

  return (
    <Section
      title={t('ticketArrivals')}
      meta={
        <If when={arrivals().length > 0}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{String(arrivals().length)}</Text>
        </If>
      }
    >
      <If when={arrivals().length > 0} else={<Empty inline title={t('ticketArrivalsEmpty')} />}>
        <View style={{ gap: 12 }}>
          <Each of={visible()} key={r => r.id}>
            {(row, idx) => {
              const original = () => [...new Set([row().message, ...row().messages.flatMap(item => [item.message, item.answer])].filter((text): text is string => Boolean(text)))]
              const body = () => [...new Set(original().map(renderMessage).filter(Boolean))]
              const date = () => new Date(row().at)
              const source = () => row().actor?.trim() || t(row().kind === 'ci' ? 'triggerKindCi' : row().kind ? 'triggerAutomated' : 'ticketOtherMessages')
              const followup = () => {
                const map = followups()
                const states = row().messages.map(item => map.get(item.id))
                return states.find(item => item?.needsAction) ?? states.find(Boolean)
              }
              return (
                <View style={{
                  borderTopWidth: idx() === 0 ? 0 : 1,
                  borderTopColor: colors.line,
                  paddingTop: idx() === 0 ? 0 : 12,
                  gap: 6,
                  minWidth: 0,
                }}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <Text style={{ fontSize: 12, fontWeight: '500', color: colors.muted, numberOfLines: 1, flexShrink: 1 }}>
                      {source()}
                    </Text>
                    <If when={!!followup()}>
                      <FollowupStateText followup={followup()!} />
                    </If>
                    <Text style={{ marginLeft: 'auto', fontSize: 11, color: colors.faint, fontVariant: ['tabular-nums'], flexShrink: 0 }}>
                      {date().toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}
                    </Text>
                    <If when={!!row().threadId}>
                      <Press group hoverStyle={{}} onPress={() => { const tid = row().threadId; if (tid) openThread(tid) }}>
                        <Text class="group-hover:underline" style={{ fontSize: 12, color: smColor('blue') }}>{t('triggerOpenTopic')}</Text>
                      </Press>
                    </If>
                  </View>
                  <More>
                    <View style={{ gap: 8, minWidth: 0 }}>
                      <Each of={body()} key={(_t, i) => `${row().id}:${i}`}>
                        {text => <SmMarkdown text={text()} />}
                      </Each>
                    </View>
                  </More>
                </View>
              )
            }}
          </Each>
        </View>
      </If>
      <Pagination page={page()} pageCount={count()} onChange={next => current.set(next)} />
    </Section>
  )
}
