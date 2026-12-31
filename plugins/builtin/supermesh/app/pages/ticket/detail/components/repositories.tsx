/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/detail/components/repositories.tsx */
import { openUrl, Text, View } from 'nsh'
import type { GetApiSupermeshTicketidResponse } from '../../../../apis/index.type'
import { Empty } from '../../../../components/empty'
import { GitBranchIcon } from '../../../../components/icons'
import { colors, Icon, Press, smColor } from '../../../../components/primitives'
import { useTranslation } from '../../../../hooks/use-translation'
import { REPO_STATUS_LABELS } from '../../model'
import { Section } from './section'

const REPO_SOURCE_KEYS = {
  local: 'repoAddSourceLocal',
  clone: 'repoAddSourceClone',
  init: 'repoAddSourceInit',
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

export function Repositories(props: { repositories: GetApiSupermeshTicketidResponse['repositories'] }) {
  const { t } = useTranslation()
  return (
    <Section
      title={t('ticketDetailRepositoriesTitle')}
      meta={
        <If when={props.repositories.length > 0}>
          <Text style={{ fontSize: 12, color: colors.faint }}>{String(props.repositories.length)}</Text>
        </If>
      }
    >
      <If when={props.repositories.length > 0} else={<Empty inline title={t('ticketDetailRepositoriesEmpty')} />}>
        <View>
          <Each of={props.repositories} key={r => r.repositoryId}>
            {(repo, idx) => {
              const isNoChanges = () => repo().status === 'closed' && repo().mergeMethod === 'no_changes'
              const prUrl = () => (isSafeHttpUrl(repo().prUrl) ? repo().prUrl : null)
              return (
                <View style={{
                  borderTopWidth: idx() === 0 ? 0 : 1,
                  borderTopColor: colors.line,
                  paddingVertical: 12,
                  gap: 6,
                  minWidth: 0,
                }}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                    <GitBranchIcon size={13} tintColor={colors.muted} />
                    <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text }}>{repo().repositoryName}</Text>
                    <Text style={{ fontSize: 12, color: colors.muted }}>{t(REPO_SOURCE_KEYS[repo().sourceKind])}</Text>
                    <View style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      <Text style={{ fontSize: 12, color: repo().mergeError ? smColor('red') : colors.muted }}>
                        {t(repo().mergeError ? 'ticketBoardMergeErrorBadge' : isNoChanges() ? 'resultPageRepoNoChanges' : REPO_STATUS_LABELS[repo().status])}
                      </Text>
                      <If when={!!prUrl()}>
                        <Press group hoverStyle={{}}
                          onPress={() => { const u = prUrl(); if (u) void openUrl(u).catch(() => undefined) }}
                          style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}
                        >
                          <Text class="group-hover:underline" style={{ fontSize: 12, color: smColor('blue') }}>{t('overviewOpenPr')}</Text>
                          <Icon name="external" size={12} tint={smColor('blue')} />
                        </Press>
                      </If>
                    </View>
                  </View>
                  <If when={!!repo().branch}>
                    <Text style={{ fontSize: 11, color: colors.muted, userSelect: 'text' }}>
                      {repo().baseBranch ? `${repo().branch} → ${repo().baseBranch}` : repo().branch!}
                    </Text>
                  </If>
                  <If when={!!repo().mergeError}>
                    <Text style={{ fontSize: 11, color: smColor('red'), userSelect: 'text' }}>{repo().mergeError!}</Text>
                  </If>
                </View>
              )
            }}
          </Each>
        </View>
      </If>
    </Section>
  )
}
