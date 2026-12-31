/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/authorization.tsx */
import { signal, Text, View } from 'nsh'
import { createMutation, useQueryClient } from 'nsh-query'
import { postApiSupermeshTicketIdAuthorization } from '../../../../apis'
import type { GetApiSupermeshTicketidResponse } from '../../../../apis/index.type'
import { Button, colors, Press, smColor, Tag } from '../../../../components/primitives'
import { CHANNELS, isChannelKind } from '../../../../config/channels'
import { refreshTickets } from '../../../../config/refresh'
import { useTranslation } from '../../../../hooks/use-translation'
import type { DshSupermeshKey } from '../../../../locale'
import { parseAuthorizationScope, summarizeAuthorization } from '../../../../utils/authorization'
import { isOpaqueIdentifier } from '../../../../utils/display'
import { Section } from './section'

type AuthorizationRow = GetApiSupermeshTicketidResponse['authorizations'][number]

const BASIS_KEYS: Record<AuthorizationRow['basis'], DshSupermeshKey> = {
  admin_mention: 'authorizationBasisAdminMention',
  subscribed_follow: 'authorizationBasisSubscribedFollow',
  inferred: 'authorizationBasisInferred',
  approval: 'authorizationBasisApproval',
  self: 'authorizationBasisSelf',
  manual: 'authorizationBasisManual',
}

const REASON_KEYS: Record<string, DshSupermeshKey> = {
  administrator_removed: 'authorizationReasonAdministratorRemoved',
  permission_denied: 'authorizationReasonPermissionDenied',
  group_disabled: 'authorizationReasonGroupDisabled',
  inference_disabled: 'authorizationReasonInferenceDisabled',
  approval_invalid: 'authorizationReasonApprovalInvalid',
  trigger_missing: 'authorizationReasonTriggerMissing',
  actor_mismatch: 'authorizationReasonActorMismatch',
  source_unlinked: 'authorizationReasonSourceUnlinked',
}

function actorName(row: AuthorizationRow): string | null {
  return row.actorName !== row.actorId && !isOpaqueIdentifier(row.actorName) ? row.actorName : null
}

function FieldRow(props: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 16 }}>
      <Text style={{ width: 96, flexShrink: 0, fontSize: 12, color: colors.muted }}>{props.label}</Text>
      <Text style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 20, color: colors.text }}>{props.value}</Text>
    </View>
  )
}

export function Authorization(props: {
  ticketId: string
  authorizations: AuthorizationRow[]
  closed: boolean
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const showHistory = signal(false)
  const showTech = signal(false)

  const summary = () => summarizeAuthorization(props.authorizations)
  const confirm = createMutation(() => ({
    mutationFn: () => postApiSupermeshTicketIdAuthorization({ id: encodeURIComponent(props.ticketId) }, { confirm: true }),
    onSettled: () => refreshTickets(client),
  }))

  const reasonLabel = (value: string | null) => t((value && REASON_KEYS[value]) || 'authorizationReasonUnknown')
  const scope = () => {
    const cur = summary().current
    return cur ? parseAuthorizationScope(cur.scope) : null
  }
  const channel = () => summary().current?.channelId.split(':')[0]
  const recheckedAt = () => summary().latestRecheck?.recheckedAt ?? summary().latestRecheck?.createdAt
  const stateLabel = () => {
    const s = summary().state
    return s === 'allowed' ? t('authorizationStateAllowed') : s === 'denied' ? t('authorizationStateDenied') : t('authorizationStatePending')
  }
  const newestFirst = () => [...summary().history].reverse()

  const action = () => (
    <If when={!props.closed && !!summary().current && summary().state !== 'pending'}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Button
          size="small"
          variant={summary().state === 'denied' ? 'primary' : 'secondary'}
          disabled={confirm.isPending}
          busy={confirm.isPending}
          label={t(confirm.isPending ? 'authorizationReconfirming' : 'authorizationReconfirm')}
          onPress={() => confirm.mutate()}
        />
        <If when={confirm.isError}>
          <Text style={{ fontSize: 12, color: smColor('red') }}>{t('authorizationReconfirmFailed')}</Text>
        </If>
      </View>
    </If>
  )

  return (
    <If when={summary().history.length > 0}>
      <Section
        title={t('authorizationTitle')}
        meta={
          <If when={!!summary().current}>
            <View style={{ marginLeft: 'auto' }}>
              <Tag tone={summary().state === 'denied' ? 'danger' : summary().state === 'allowed' ? 'success' : 'quiet'}>
                {stateLabel()}
              </Tag>
            </View>
          </If>
        }
      >
        <If when={summary().state === 'denied'}>
          <View style={{ gap: 8, borderLeftWidth: 2, borderLeftColor: smColor('red'), paddingLeft: 12 }}>
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 13, fontWeight: '500', color: smColor('red') }}>{t('authorizationDeniedTitle')}</Text>
              <Text style={{ fontSize: 13, lineHeight: 20, color: colors.text }}>{reasonLabel(summary().reason)}</Text>
              <If when={!props.closed}>
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t('authorizationReconfirmHelp')}</Text>
              </If>
            </View>
            {action()}
          </View>
        </If>

        <If when={!!summary().current}>
          <View style={{ gap: 6 }}>
            <FieldRow label={t('authorizationBasis')} value={t(BASIS_KEYS[summary().current!.basis])} />
            <FieldRow label={t('authorizationActor')} value={actorName(summary().current!) || t('authorizationActorUnknown')} />
            <If when={!!channel() && isChannelKind(channel()!)}>
              <FieldRow label={t('ticketChannel')} value={t(CHANNELS[channel()! as keyof typeof CHANNELS].label)} />
            </If>
            <If when={!!scope()}>
              <FieldRow label={t('authorizationScope')} value={t('authorizationThreadCount', { count: scope()!.threadIds.length })} />
            </If>
            <If when={!!recheckedAt()}>
              <FieldRow label={t('authorizationLatestRecheck')} value={new Date(recheckedAt()!).toLocaleString()} />
            </If>
          </View>
        </If>

        <If when={summary().state === 'allowed'}>{action()}</If>

        <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 }}>
          <View style={{ gap: 6 }}>
            <Press onPress={() => showHistory.update(v => !v)} style={{ alignSelf: 'flex-start' }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {t('authorizationHistory', { count: summary().history.length })}
              </Text>
            </Press>
            <If when={showHistory()}>
              <View>
                <Each of={newestFirst()} key={r => r.id}>
                  {(row, idx) => {
                    const at = () => row().recheckedAt ?? row().createdAt
                    const denied = () => row().recheckResult === 'denied'
                    return (
                      <View style={{
                        borderTopWidth: idx() === 0 ? 0 : 1,
                        borderTopColor: colors.line,
                        paddingVertical: 8,
                        gap: 4,
                      }}>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                          <Text style={{ fontSize: 12, color: denied() ? smColor('red') : colors.text }}>
                            {row().recheckResult !== null
                              ? `${t('authorizationRecheckEvent')} · ${denied() ? t('authorizationStateDenied') : t('authorizationStateAllowed')}`
                              : [t('authorizationGrantEvent'), t(BASIS_KEYS[row().basis]), actorName(row())].filter(Boolean).join(' · ')}
                          </Text>
                          <Text style={{ fontSize: 12, color: colors.faint, fontVariant: ['tabular-nums'] }}>
                            {new Date(at()).toLocaleString()}
                          </Text>
                        </View>
                        <If when={denied()}>
                          <Text style={{ fontSize: 12, color: colors.muted }}>{reasonLabel(row().recheckReason)}</Text>
                        </If>
                      </View>
                    )
                  }}
                </Each>
              </View>
            </If>
          </View>

          <View style={{ gap: 6 }}>
            <Press onPress={() => showTech.update(v => !v)} style={{ alignSelf: 'flex-start' }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('ticketTechnicalDetails')}</Text>
            </Press>
            <If when={showTech()}>
              <View>
                <Each of={newestFirst()} key={r => `tech:${r.id}`}>
                  {(row, idx) => (
                    <View style={{
                      borderTopWidth: idx() === 0 ? 0 : 1,
                      borderTopColor: colors.line,
                      paddingVertical: 8,
                      gap: 4,
                    }}>
                      <Text style={{ fontSize: 12, color: colors.text, fontVariant: ['tabular-nums'] }}>
                        {new Date(row().recheckedAt ?? row().createdAt).toLocaleString()}
                      </Text>
                      <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>{row().id}</Text>
                      <Text style={{ fontSize: 11, color: colors.muted }}>{t('authorizationSource')}</Text>
                      <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>
                        {[row().channelId, row().triggerId, row().threadId].filter(Boolean).join(' · ')}
                      </Text>
                      <If when={Boolean(row().actorName || row().actorId)}>
                        <Text style={{ fontSize: 11, color: colors.muted }}>{t('authorizationActor')}</Text>
                        <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>
                          {[row().actorName, row().actorId].filter(Boolean).join(' · ')}
                        </Text>
                      </If>
                      <Text style={{ fontSize: 11, color: colors.muted }}>{t('authorizationScope')}</Text>
                      <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>{row().scope}</Text>
                      <Text style={{ fontSize: 11, color: colors.muted }}>{t('authorizationDigest')}</Text>
                      <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>{row().policyDigest}</Text>
                      <Text style={{ fontSize: 11, color: colors.faint, userSelect: 'text' }}>
                        {[row().basis, row().recheckResult, row().recheckReason].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </View>
      </Section>
    </If>
  )
}
