/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/pr-status.tsx */
import { openUrl, Text, View } from 'nsh'
import type { GetApiSupermeshTicketidResponse } from '../../../../apis/index.type'
import { PullRequestClosedIcon, PullRequestIcon, PullRequestMergedIcon } from '../../../../components/icons'
import { colors, Press, smColor } from '../../../../components/primitives'
import { useTranslation } from '../../../../hooks/use-translation'
import { parseThreadTarget } from '../../../../utils/display'

const CHECKS = {
  passing: 'resultPageVerifyStatusPassed',
  failing: 'resultPageVerifyStatusFailed',
  running: 'ticketStatusRunning',
  pending: 'resultPageStepStatusPending',
} as const

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url || !/^https?:\/\//i.test(url)) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

export function PrStatus(props: {
  prSummary: Pick<GetApiSupermeshTicketidResponse['prSummary'], 'prUrl' | 'prState' | 'ciState'>
  compact?: boolean
}) {
  const { t } = useTranslation()
  const validUrl = () => (isSafeHttpUrl(props.prSummary.prUrl) ? props.prSummary.prUrl : null)
  const blocked = () => props.prSummary.prState === 'open' && props.prSummary.ciState === 'failing'
  const appearance = () => {
    const key = blocked() ? 'blocked' : (props.prSummary.prState ?? 'unknown')
    switch (key) {
      case 'open': return { Icon: PullRequestIcon, color: smColor('green'), label: 'ticketPrOpen' as const }
      case 'blocked': return { Icon: PullRequestIcon, color: smColor('amber'), label: 'ticketPrBlocked' as const }
      case 'merged': return { Icon: PullRequestMergedIcon, color: smColor('purple'), label: 'ticketPrMerged' as const }
      case 'closed': return { Icon: PullRequestClosedIcon, color: smColor('red'), label: 'ticketPrClosed' as const }
      default: return { Icon: PullRequestIcon, color: colors.faint, label: null }
    }
  }
  const ref = () => {
    const u = validUrl()
    if (!u) return 'PR'
    const target = parseThreadTarget({ url: u })
    const pull = target.type === 'forge' && target.kind === 'pull' ? target : null
    return pull ? `${props.compact ? pull.repo : pull.symbol === '!' ? 'MR ' : 'PR '}${pull.symbol}${pull.number}` : 'PR'
  }
  const description = () => [
    ref(),
    appearance().label ? t(appearance().label!) : '',
    props.prSummary.ciState ? `CI ${t(CHECKS[props.prSummary.ciState])}` : '',
  ].filter(Boolean).join(' · ')

  return (
    <If when={!!validUrl()}>
      <Press
        accessibilityLabel={description()}
        onPress={() => {
          const u = validUrl()
          if (u) void openUrl(u).catch(() => undefined)
        }}
        style={{
          height: 20,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          borderRadius: 6,
          backgroundColor: colors.well,
          paddingHorizontal: 6,
          maxWidth: '100%',
          flexShrink: 0,
        }}
      >
        {appearance().Icon({ size: 12, tintColor: appearance().color })}
        <Text style={{ fontSize: 11, fontWeight: '500', color: colors.text, fontVariant: ['tabular-nums'], numberOfLines: 1 }}>
          {ref()}
        </Text>
        <If when={!props.compact && !!appearance().label}>
          <Text style={{ fontSize: 11, fontWeight: '400', color: blocked() ? smColor('amber') : colors.muted }}>
            {t(appearance().label!)}
          </Text>
        </If>
      </Press>
    </If>
  )
}
