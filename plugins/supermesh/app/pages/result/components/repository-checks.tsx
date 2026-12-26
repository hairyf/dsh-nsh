/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/result/components/repository-checks.tsx */
import { Text } from 'nsh'
import type { GetApiSupermeshTicketidResultResponse } from '../../../apis/index.type'
import { smColor } from '../../../components/primitives'
import { useTranslation } from '../../../hooks/use-translation'
import { PrStatus } from '../../ticket/detail/components/pr-status'

type Checks = Pick<GetApiSupermeshTicketidResultResponse, 'prUrl' | 'prState' | 'ciState'>

export function RepositoryChecks(props: { checks: Checks }) {
  const { t } = useTranslation()
  return (
    <>
      <PrStatus prSummary={props.checks} />
      <If when={props.checks.ciState === 'failing' && (!props.checks.prUrl || props.checks.prState !== 'open')}>
        <Text style={{ fontSize: 12, color: smColor('red') }}>
          {`CI ${t('resultPageVerifyStatusFailed')}`}
        </Text>
      </If>
    </>
  )
}
