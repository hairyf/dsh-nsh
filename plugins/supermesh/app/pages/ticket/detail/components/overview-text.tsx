/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/overview-text.tsx */
import { View } from 'nsh'
import { More } from '../../../../components/more'
import { SmMarkdown } from '../../../../components/primitives'
import { Section } from './section'

export function OverviewText(props: { title: string; text: string }) {
  return (
    <Section title={props.title}>
      <More height={168}>
        <View style={{ minWidth: 0 }}>
          <SmMarkdown text={props.text} />
        </View>
      </More>
    </Section>
  )
}
