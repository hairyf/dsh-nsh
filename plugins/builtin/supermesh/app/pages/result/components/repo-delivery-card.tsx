/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/result/components/repo-delivery-card.tsx */
import { signal, Text, View } from "nsh";
import type { GetApiSupermeshTicketidResultResponse } from "../../../apis/index.type";
import { GitBranchIcon } from "../../../components/icons";
import { Button, Icon, colors, smColor } from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";
import { REPO_STATUS_LABELS } from "../../ticket/model";
import { MergeMethodSelect } from "./merge-method-select";
import { RepositoryChecks } from "./repository-checks";

export type MergeMethod = 'merge' | 'squash' | 'pr'
export type ResultRepoItem = GetApiSupermeshTicketidResultResponse['repositories'][number]

export interface RepoConflictState {
  conflict: boolean
  conflictFiles: string[]
  error: string | null
}

export function isNoChangeRepo(repo: ResultRepoItem): boolean {
  return (repo.status === 'closed' && repo.mergeMethod === 'no_changes')
    || (repo.status !== 'merged' && !repo.mergeError && !repo.diff.error && !repo.diff.filesChanged && !repo.diff.aheadCommits && !repo.diff.uncommittedChanges && !repo.prUrl && repo.status !== 'pending')
}

export function RepoDeliveryCard(props: {
  repo: ResultRepoItem
  isTask?: boolean
  ticketClosed: boolean
  primary: boolean
  busy: boolean
  merging: boolean
  resolving: boolean
  conflictState?: RepoConflictState
  onMerge: (repositoryId: string, method: MergeMethod) => void
  onResolveConflict: (repositoryId: string, conflictFiles: string[], errorText: string | null) => void
}) {
  const { t } = useTranslation()
  const methods = (): MergeMethod[] => {
    const avail = props.repo.availableMergeMethods
    return avail.length > 0
      ? (['squash', 'merge', 'pr'] as const).filter(method => avail.includes(method))
      : ['squash', 'merge']
  }
  const defaultMethod = (): MergeMethod => {
    const m = methods()
    return m.includes('pr') ? 'pr' : m.includes('squash') ? 'squash' : m[0]!
  }
  const selectedMethod = signal<MergeMethod>(defaultMethod())
  const effectiveMethod = (): MergeMethod => (methods().includes(selectedMethod()) ? selectedMethod() : defaultMethod())

  const prUrl = () =>
    props.repo.prUrl && /^https?:\/\//i.test(props.repo.prUrl) ? props.repo.prUrl : null;
  const isNoChanges = () => isNoChangeRepo(props.repo);
  const git = () => props.repo.gitAvailable !== false;
  const status = () => {
    if (!git() && props.repo.status === "ready") return t("resultPageRepoPlainReady");
    return t(
      git() && isNoChanges() ? "resultPageRepoNoChanges" : REPO_STATUS_LABELS[props.repo.status],
    );
  };
  const canMerge = () =>
    git() &&
    props.repo.availableMergeMethods.length > 0 &&
    !props.isTask &&
    !isNoChanges() &&
    !props.ticketClosed &&
    props.repo.status !== "merged" &&
    props.repo.status !== "closed";
  const isPrDelivery = () => Boolean(prUrl() || props.repo.availableMergeMethods.includes("pr"));
  const conflictFiles = () => props.conflictState?.conflictFiles ?? [];
  const errorText = () => props.conflictState?.error ?? props.repo.mergeError;
  const hasConflictOrError = () =>
    !props.merging &&
    props.repo.status !== "merged" &&
    Boolean(props.conflictState?.conflict || conflictFiles().length > 0 || errorText());

  return (
    <View style={{ padding: 16, gap: 12, minWidth: 0 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1, minWidth: 220, gap: 4 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <If when={git()} else={<Icon name="folder" size={15} tint={colors.muted} />}>
              <GitBranchIcon size={15} tintColor={colors.muted} />
            </If>
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>{props.repo.repositoryName}</Text>
            <If when={git() && !prUrl()}>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {t(isPrDelivery() ? 'resultPageRepoKindPr' : 'resultPageRepoKindLocal')}
              </Text>
            </If>
            <RepositoryChecks checks={props.repo} />
            <View
              style={{
                height: 20,
                borderRadius: 6,
                backgroundColor: colors.raised,
                paddingHorizontal: 6,
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 11, color: colors.muted }}>{status()}</Text>
            </View>
          </View>
          <If when={!git()}>
            <Text class="text-xs text-muted-foreground">{t("resultPagePlainDirectoryHint")}</Text>
          </If>
          <If when={git() && Boolean(props.repo.branch || props.repo.baseBranch)}>
            <Text style={{ fontSize: 12, color: colors.muted, userSelect: 'text' }}>
              {[props.repo.branch, props.repo.baseBranch].filter(Boolean).join(' → ')}
            </Text>
          </If>
        </View>

        <If when={canMerge()}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
            <MergeMethodSelect
              scope={props.repo.repositoryName}
              methods={methods()}
              value={effectiveMethod()}
              disabled={props.busy}
              onChange={m => selectedMethod.set(m)}
            />
            <Button
              size="small"
              variant={props.primary && !hasConflictOrError() ? 'primary' : 'secondary'}
              disabled={props.busy}
              busy={props.merging}
              label={t(props.merging ? 'resultPageMerging' : 'resultPageMergeRepo')}
              onPress={() => props.onMerge(props.repo.repositoryId, effectiveMethod())}
            />
          </View>
        </If>
      </View>

      <If when={Boolean(props.repo.diff.uncommittedChanges)}>
        <Text style={{ fontSize: 12, color: colors.muted }}>{t('resultUncommitted')}</Text>
      </If>

      <If when={hasConflictOrError()}>
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12, gap: 8 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: smColor('red') }}>
              {t(props.conflictState?.conflict || conflictFiles().length > 0 ? 'resultPageConflictTitle' : 'resultPageMergeErrorTitle')}
            </Text>
            <If when={!props.ticketClosed}>
              <Button
                size="small"
                variant="primary"
                disabled={props.busy}
                busy={props.resolving}
                label={t(props.resolving ? 'resultPageResolvingConflict' : 'resultPageResolveConflict')}
                onPress={() => props.onResolveConflict(props.repo.repositoryId, conflictFiles(), errorText())}
              />
            </If>
          </View>

          <If when={conflictFiles().length > 0}>
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('resultPageConflictDesc')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                <Each of={conflictFiles()} key={f => f}>
                  {file => (
                    <Text style={{ fontSize: 12, color: colors.muted, userSelect: 'text' }}>{file()}</Text>
                  )}
                </Each>
              </View>
            </View>
          </If>

          <If when={!!errorText()}>
            <Text style={{ fontSize: 12, color: colors.muted, userSelect: 'text' }}>{errorText()!}</Text>
          </If>
        </View>
      </If>
    </View>
  )
}
