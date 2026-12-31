// Adapted from DS Bot e818174f1 src/client/turn-error.js and cells.js (Apache-2.0).
// Copyright 2026 Fei2411 and the DS Bot contributors. NSH: gallery disclosures.
import { cleanup, Clipboard, signal, Text, View } from "nsh";
import { Button as Trigger, Collapsible } from "nsh/base";
import {
  alpha,
  Button,
  Card,
  colors,
  DisclosureChevron,
  Status,
} from "../../../../../client/components/gallery-ui";
import type { Translate } from "../contracts";
import { failureReport, type SystemMessage } from "./system-message";

type Failure = Extract<SystemMessage, { facts: unknown }>

function TechnicalDetails(p: { failure: Failure; t: Translate }) {
  const open = signal(false), copied = signal(false)
  let timer: number | undefined, disposed = false
  cleanup(() => { disposed = true; clearTimeout(timer) })
  const copy = async () => {
    const report = failureReport(p.failure.facts)
    const result = await Clipboard.writeText(report).catch(() => 'failed')
    if (disposed || result !== 'written' || report !== failureReport(p.failure.facts)) return
    copied.set(true)
    clearTimeout(timer)
    timer = setTimeout(() => copied.set(false), 1000)
  }
  const label = () => p.failure.kind === 'failure' ? p.t('技术详情', 'Technical details')
    : open() ? p.t('收起详情', 'Hide details') : p.t('详情', 'Details')
  return <Collapsible open={open()} content={
    <View style={{ gap: 2, marginTop: 6 }}>
      <Each of={p.failure.facts} key={fact => fact[0]}>{fact => (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Text style={{ color: colors.faint, fontSize: 12, lineHeight: 17 }}>{fact()[1]}</Text>
          <Text style={{ flex: 1, color: colors.muted, fontSize: 12, lineHeight: 17, userSelect: 'text' }}>{fact()[2]}</Text>
        </View>
      )}</Each>
      <View style={{ alignSelf: 'flex-start', marginTop: 4 }}>
        <Button testID="bot-failure-copy" variant="ghost" size="small" icon={copied() ? 'check' : 'copy'}
          label={copied() ? p.t('已复制', 'Copied') : p.t('复制', 'Copy')} onPress={copy} />
      </View>
    </View>
  }>
    <Trigger testID="bot-failure-details" accessibilityLabel={label()} accessibilityState={{ expanded: open() }}
      style={{ alignSelf: 'flex-start', flexDirection: 'row', gap: 6, alignItems: 'center', minHeight: 17 }}
      activeStyle={{ opacity: 0.7 }} onPress={() => open.set(!open())}>
      <DisclosureChevron open={open()} />
      <Text style={{ color: colors.faint, fontSize: 12, lineHeight: 17 }}>{label()}</Text>
    </Trigger>
  </Collapsible>
}

export function SystemNotice(p: { notice: SystemMessage; t: Translate }) {
  if (p.notice.kind === 'clock' || p.notice.kind === 'schedule') {
    const clock = p.notice.kind === 'clock'
    return <View style={{ justifyContent: 'center', height: clock ? 28 : 24, marginTop: clock ? 10 : 0, marginBottom: clock ? 4 : 0 }}>
      <Text testID={clock ? 'bot-clock' : 'bot-schedule'}
        style={{ textAlign: 'center', numberOfLines: 1, color: colors.muted, fontSize: 12, lineHeight: 16 }}>{p.notice.text}</Text>
    </View>
  }
  const failure = () => p.notice as Failure
  const member = p.notice.kind === 'group-failure'
  return <View style={{ alignSelf: member ? 'center' : 'flex-start', maxWidth: member ? '92%' : '86%' }}>
    <Card flush style={{ maxWidth: member ? 580 : 550 }}>
      <View testID="bot-turn-failure" style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, gap: 4,
        backgroundColor: alpha(colors.danger, 0.05), borderColor: alpha(colors.danger, 0.2), borderWidth: 0.5 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 2 }}>
          <Status tone="danger" label="" />
          <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 18, color: colors.muted }}>{p.notice.text}</Text>
        </View>
        <If when={!!failure().detail}>
          <Text style={{ marginLeft: 15, fontSize: 12, lineHeight: 16, color: colors.faint, userSelect: 'text' }}>{failure().detail}</Text>
        </If>
        <If when={failure().facts.length > 0}>
          <View style={{ marginLeft: 15 }}><TechnicalDetails failure={failure()} t={p.t} /></View>
        </If>
      </View>
    </Card>
  </View>
}
