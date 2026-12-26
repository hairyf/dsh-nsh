/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/pending-ask-panel.tsx */
import { signal, Text, View } from 'nsh'
import { createMutation, useQueryClient } from 'nsh-query'
import { postApiSupermeshAskIdAnswer } from '../../../../apis'
import type { GetApiSupermeshTicketidResponse, PostApiSupermeshAskidAnswerBody } from '../../../../apis/index.type'
import { Button, colors, Input, inputLook, smColor, SmMarkdown, Tag } from '../../../../components/primitives'
import { refreshAnswer } from '../../../../config/refresh'
import { useTranslation } from '../../../../hooks/use-translation'

type InboxMessage = GetApiSupermeshTicketidResponse['inbox'][number]

export function PendingAskPanel(props: { asks: readonly InboxMessage[] }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const drafts = signal<Record<string, string>>({})

  const answerMutation = createMutation(() => ({
    mutationFn: async ({ id, body }: { id: string, body: PostApiSupermeshAskidAnswerBody }) => {
      const result = await postApiSupermeshAskIdAnswer({ id: encodeURIComponent(id) }, body)
      if (!result || result.id !== id || (!result.answeredBy && !result.answeredAt))
        throw new Error(t('askSubmitFailed'))
      if (result.repoAction && !result.repoAction.ok)
        throw new Error(t('repoAddFailed', { error: result.repoAction.error ?? t('commonError') }))
      return id
    },
    onSuccess: (id: string) => {
      drafts.update((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    },
    onSettled: () => refreshAnswer(client),
  }))

  const errorText = () => (answerMutation.error ? (answerMutation.error.message || t('askSubmitFailed')) : null)
  const submitDraft = (id: string) => {
    const text = (drafts()[id] ?? '').trim()
    if (!text || answerMutation.isPending) return
    answerMutation.mutate({ id, body: { answer: text } })
  }

  return (
    <If
      when={props.asks.length > 0}
      else={
        <If when={!!errorText()}>
          <Text style={{ fontSize: 12, color: smColor('red') }}>{errorText()!}</Text>
        </If>
      }
    >
      <View
        accessibilityLabel={t('ticketDetailPendingAskTitle')}
        style={{
          gap: 8,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          padding: 16,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>{t('ticketDetailPendingAskTitle')}</Text>
          <If when={props.asks.length > 1}>
            <Tag tone="quiet">{String(props.asks.length)}</Tag>
          </If>
        </View>

        <If when={!!errorText() && !props.asks.some(ask => ask.id === answerMutation.variables?.id)}>
          <Text style={{ fontSize: 12, color: smColor('red') }}>{errorText()!}</Text>
        </If>

        <View>
          <Each of={[...props.asks]} key={a => a.id}>
            {(ask, idx) => {
              const isRepoAdd = () => ask().actionKind === 'repo_add'
              const selected = () => answerMutation.variables?.id === ask().id
              return (
                <View style={{
                  borderTopWidth: idx() === 0 ? 0 : 1,
                  borderTopColor: colors.line,
                  paddingTop: idx() === 0 ? 0 : 12,
                  paddingBottom: idx() === props.asks.length - 1 ? 0 : 12,
                  gap: 10,
                }}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                    <View style={{ flex: 1, minWidth: 220, gap: 6 }}>
                      <If when={isRepoAdd()}>
                        <Tag tone="info">{t('repoAddBadge')}</Tag>
                      </If>
                      <If when={!!ask().title}>
                        <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>{ask().title!}</Text>
                      </If>
                      <SmMarkdown text={ask().message} />
                    </View>
                    <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ['tabular-nums'] }}>
                      {new Date(ask().createdAt).toLocaleString()}
                    </Text>
                  </View>

                  <If
                    when={isRepoAdd()}
                    else={
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <Input
                          {...inputLook({ style: { flex: 1, minWidth: 192 } })}
                          value={drafts()[ask().id] ?? ''}
                          accessibilityLabel={t('askInputLabel')}
                          placeholder={t('askInputLabel')}
                          disabled={selected() && answerMutation.isPending}
                          onChange={({ value }) => drafts.update(prev => ({ ...prev, [ask().id]: value }))}
                          onSubmit={() => submitDraft(ask().id)}
                        />
                        <Button
                          size="small"
                          variant="primary"
                          disabled={answerMutation.isPending || !(drafts()[ask().id] ?? '').trim()}
                          busy={selected() && answerMutation.isPending}
                          label={t('askSubmit')}
                          onPress={() => submitDraft(ask().id)}
                        />
                      </View>
                    }
                  >
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      <Button
                        size="small"
                        variant="primary"
                        disabled={answerMutation.isPending}
                        label={t('repoAddApproveButton')}
                        onPress={() => answerMutation.mutate({ id: ask().id, body: { decision: 'approve', answer: '批准' } })}
                      />
                      <Button
                        size="small"
                        variant="secondary"
                        disabled={answerMutation.isPending}
                        label={t('repoAddRejectButton')}
                        onPress={() => answerMutation.mutate({ id: ask().id, body: { decision: 'reject', answer: '拒绝' } })}
                      />
                    </View>
                  </If>

                  <If when={selected() && !!errorText()}>
                    <Text style={{ fontSize: 12, color: smColor('red') }}>{errorText()!}</Text>
                  </If>
                </View>
              )
            }}
          </Each>
        </View>
      </View>
    </If>
  )
}
