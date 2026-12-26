/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/result/components/delivery-overview.tsx */
import { Text, View, type JSX } from 'nsh'
import type { GetApiSupermeshTicketidResultResponse } from '../../../apis/index.type'
import { Empty } from '../../../components/empty'
import { colors, SmMarkdown } from '../../../components/primitives'
import { useTranslation } from '../../../hooks/use-translation'
import { ChangeOverview } from './change-overview'

export function DeliveryOverview(props: {
  data: GetApiSupermeshTicketidResultResponse
  reports?: JSX.Element | false
  children?: JSX.Element
}) {
  const { t } = useTranslation()
  const deliverables = () => props.data.deliverables
  const summary = () => props.data.resultSummary?.trim() || props.data.latestWorkerReport?.trim() || ''
  const headline = () => deliverables()?.headline.trim()
  const title = () => {
    const h = headline()
    return h && h !== props.data.title ? h : ''
  }
  const highlights = () => [
    ...new Set(
      (deliverables()?.highlights ?? [])
        .map(item => item.trim())
        .filter(item => item && item !== title() && item !== props.data.title),
    ),
  ]
  const brief = () => props.data.deliveryMode === 'code' && highlights().length > 0
  const metrics = () => (deliverables()?.metrics ?? []).filter(item => item.label.trim() && item.value.trim())
  const steps = () => (deliverables()?.steps ?? []).filter(item => item.title.trim())
  const overview = () => deliverables()?.changeOverview
  const hasChanges = () => Boolean(
    steps().length
    || overview()?.dimensions.length
    || overview()?.modules.length
    || overview()?.verifications.length,
  )
  const hasSummary = () => Boolean(title() || summary() || highlights().length)
  const summaryHeading = () => (
    title() && (brief() || !summary().includes(title()))
      ? title()
      : t(hasSummary() ? 'resultPageSummaryTitle' : 'resultPageMetricsTitle')
  )

  return (
    <ChangeOverview overview={overview()} steps={steps()} reports={props.reports}>
      {props.children}
      <If when={hasSummary() || metrics().length > 0}>
        <View style={{
          minWidth: 0,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          padding: 16,
          gap: 10,
        }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>{summaryHeading()}</Text>
          <If when={hasSummary()}>
            <SmMarkdown
              text={brief() || !summary()
                ? highlights().map(point => `- ${point}`).join('\n')
                : summary()}
            />
          </If>
          <If when={metrics().length > 0}>
            <View
              accessibilityLabel={t('resultPageMetricsTitle')}
              style={{
                gap: 6,
                ...(hasSummary() ? { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12 } : {}),
              }}
            >
              <Each of={metrics()} key={(m, i) => `${i}:${m.label}`}>
                {item => (
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 16 }}>
                    <Text style={{ width: 120, flexShrink: 0, fontSize: 13, color: colors.muted }}>{item().label}</Text>
                    <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 6 }}>
                      <If when={!!item().before}>
                        <Text style={{ fontSize: 13, color: colors.muted, fontVariant: ['tabular-nums'] }}>{`${item().before} →`}</Text>
                      </If>
                      <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] }}>{item().value}</Text>
                      <If when={!!item().delta}>
                        <Text style={{ fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'] }}>{item().delta!}</Text>
                      </If>
                    </View>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>
      </If>
      <If when={!hasSummary() && !metrics().length && !hasChanges() && !props.data.repositories.length && !props.reports}>
        <Empty inline title={t('resultPageSummaryEmpty')} />
      </If>
    </ChangeOverview>
  )
}
