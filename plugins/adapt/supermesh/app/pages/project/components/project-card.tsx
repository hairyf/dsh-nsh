import { reportFailure } from "../../../failure";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/project/components/project-card.tsx */
import { PathLabel } from "../../../../../../../client/components/native/path-label";
import { Image, openUrl, signal, Text, View, windowSize } from "nsh";
import { Popover } from "nsh/base";
import { ChoiceCommand } from "../../../components/choice-command";
import { createMutation, useQueryClient } from "nsh-query";
import {
  deleteApiSupermeshProjectId,
  patchApiSupermeshProjectId,
  patchApiSupermeshRepositoryId,
  putApiSupermeshProjectIdSession,
} from "../../../apis";
import type { GetApiSupermeshMainAgentResponse, GetApiSupermeshProjectResponse } from "../../../apis/index.type";
import { GitBranchIcon } from "../../../components/icons";
import {
  Button,
  Icon,
  colors,
  Modal,
  dialogCard,
  Press,
  smColor,
  SmSwitch,
  Tag,
} from "../../../components/primitives";
import { keys } from "../../../config/query-keys";
import { useDshContext } from "../../../hooks/use-dsh-context";
import { useTranslation } from "../../../hooks/use-translation";
import type { T } from "../../../locale";
import { parseRepositoryRemote } from "../../../utils/repository";

type ProjectItem = GetApiSupermeshProjectResponse[number];
type RepoItem = ProjectItem["repositories"][number];
type MainAgentItem = GetApiSupermeshMainAgentResponse[number];

const SVG_ARROW_UP_RIGHT = `data:image/svg+xml,${encodeURIComponent(
  "<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#000000\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M7 7h10v10\"/><path d=\"M7 17 17 7\"/></svg>",
)}`;

const SOURCE_LABELS = {
  local: "repoAddSourceLocal",
  clone: "repoAddSourceClone",
  init: "repoAddSourceInit",
} as const;

const COLLECTION_REASONS: Record<string, Parameters<T>[0]> = {
  repository_mismatch: "settingCollectionReasonRepositoryMismatch",
  invalid_channel_host: "settingCollectionReasonInvalidHost",
  not_logged_in: "settingCollectionReasonNotLoggedIn",
  forbidden: "settingCollectionReasonForbidden",
  not_found: "settingCollectionReasonNotFound",
  rate_limited: "settingCollectionReasonRateLimited",
  channel_disabled: "settingCollectionReasonChannelDisabled",
  unknown_repository: "settingCollectionReasonUnknownRepository",
  account_mismatch: "settingCollectionReasonAccountMismatch",
  environment_identity_changed: "settingCollectionReasonIdentityChanged",
  invalid_response: "settingCollectionReasonInvalidResponse",
  remote_rejected: "settingCollectionReasonRemoteRejected",
};

function collectionReason(t: T, code: string): string {
  if (code.startsWith("transport_unknown")) return t("settingCollectionReasonTransport");
  const key = COLLECTION_REASONS[code];
  return key ? t(key) : code;
}

function transient(code: string): boolean {
  return code.startsWith("transport_unknown") || code === "interrupted";
}

function collectionFailure(collection: { ok: boolean; reasons: string[] }): string[] {
  if (collection.ok) return [];
  const reasons = collection.reasons.filter(code => !transient(code));
  return [...new Set(reasons)];
}

export function ProjectCard(props: {
  project: ProjectItem;
  repository: RepoItem | null;
  repositories: readonly { repo: RepoItem; groups: ProjectItem[] }[];
  mainAgents: readonly MainAgentItem[];
  gitlabHost: string;
  onEditProject: (project: ProjectItem) => void;
  onEditRepository: (repo: RepoItem) => void;
}) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const client = useQueryClient();
  const deleteProjectOpen = signal(false);
  const moveOpen = signal(false);

  const membership = createMutation(() => ({
    mutationFn: ({ id, action }: { id: string; action: "add" | "remove" }) => patchApiSupermeshRepositoryId(
      { id: encodeURIComponent(id) },
      action === "add" ? { addProjectId: props.project.id } : { removeProjectId: props.project.id },
    ),
    onError: (reason: unknown) => reportFailure(reason instanceof Error ? reason.message : t("commonError")),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.project }),
      client.invalidateQueries({ queryKey: keys.repository }),
    ]),
  }));

  const candidates = () => {
    if (!moveOpen()) return [];
    return props.repositories.filter(({ groups }) =>
      !groups.some(group => group.id === props.project.id),
    );
  };

  const toggleProject = createMutation(() => ({
    mutationFn: (enabled: boolean) => patchApiSupermeshProjectId({ id: encodeURIComponent(props.project.id) }, { enabled }),
    onSettled: () => client.invalidateQueries({ queryKey: keys.project }),
  }));

  const deleteProject = createMutation(() => ({
    mutationFn: () => deleteApiSupermeshProjectId({ id: encodeURIComponent(props.project.id) }),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.project }),
      client.invalidateQueries({ queryKey: keys.sessionRole }),
      client.invalidateQueries({ queryKey: keys.node }),
      client.invalidateQueries({ queryKey: keys.status }),
    ]),
  }));

  const toggleRepo = createMutation(() => ({
    mutationFn: async (input: { id: string; enabled: boolean }) => {
      const updated = await patchApiSupermeshRepositoryId({ id: encodeURIComponent(input.id) }, { enabled: input.enabled });
      if (input.enabled && !props.project.isGroup && !props.project.enabled && updated.projectId === props.project.id) {
        await patchApiSupermeshProjectId({ id: encodeURIComponent(props.project.id) }, { enabled: true });
      }
    },
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.project }),
      client.invalidateQueries({ queryKey: keys.repository }),
    ]),
  }));

  const openManager = createMutation(() => ({
    mutationFn: async () => {
      const navigation = ctx.layout.beginNavigation();
      const result = await putApiSupermeshProjectIdSession({ id: encodeURIComponent(props.project.id) });
      if (!result || typeof result.sessionId !== "string" || !result.sessionId.trim()) {
        throw new Error(t("openManagerSessionFailed"));
      }
      if (!navigation.aborted) {
        ctx.uiWorkspace.openSession(result.sessionId);
      }
    },
    onError: (reason: unknown) => reportFailure(reason instanceof Error ? reason.message : t("openManagerSessionFailed")),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.project }),
      client.invalidateQueries({ queryKey: keys.sessionRole }),
      client.invalidateQueries({ queryKey: keys.node }),
      client.invalidateQueries({ queryKey: keys.status }),
    ]),
  }));

  const agentName = () => props.project.defaultMainAgentId
    ? (props.mainAgents.find(item => item.id === props.project.defaultMainAgentId)?.name ?? props.project.defaultMainAgentId)
    : null;
  const failure = () => props.project.collection ? collectionFailure(props.project.collection) : [];
  const collectionStatus = () => {
    const col = props.project.collection;
    if (!col || (!col.ok && failure().length === 0)) return null;
    return col.ok
      ? t("settingCollectionOk", { time: new Date(col.collectedAt).toLocaleTimeString() })
      : t("settingCollectionFailed", {
          reasons: failure().map(code => collectionReason(t, code)).join("、"),
          time: new Date(col.collectedAt).toLocaleTimeString(),
        });
  };
  const visibleRepos = () => props.repository ? [props.repository] : props.project.repositories;

  return (
    <View style={{ borderTopWidth: 1, borderTopColor: colors.line }}>
      <If when={!props.repository}>
        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingHorizontal: 20,
          paddingVertical: 12,
        }}>
          <View style={{ flex: 1, minWidth: 180, gap: 3 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                {props.project.name}
              </Text>
              <Tag tone="quiet">{props.project.repositories.length}</Tag>
              <If when={!!agentName()}>
                <Tag tone="outline">{agentName()!}</Tag>
              </If>
              <If when={props.project.uiVideoDemo !== null && props.project.uiVideoDemo !== undefined}>
                <Tag tone={props.project.uiVideoDemo ? "info" : "neutral"}>
                  {t(props.project.uiVideoDemo ? "projectUiVideoDemoBadgeOn" : "projectUiVideoDemoBadgeOff")}
                </Tag>
              </If>
            </View>
            <If when={!!collectionStatus()}>
              <Text style={{
                fontSize: 11,
                lineHeight: 16,
                color: props.project.collection?.ok ? colors.faint : smColor("red"),
                numberOfLines: 1,
              }}>
                {collectionStatus()!}
              </Text>
            </If>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Button
              size="small"
              variant="secondary"
              busy={openManager.isPending}
              disabled={openManager.isPending}
              label={t("projectOpenManager")}
              onPress={() => openManager.mutate()}
            />
            <Popover placement="bottom" align="start" margin={8} offset={4} open={moveOpen()}
              onOpenChange={({ open }) => moveOpen.set(open && !membership.isPending)}
              popupStyle={{ ...dialogCard(), padding: 6, width: Math.min(320, windowSize().width - 16) }}
              trigger={<Button size="small" variant="secondary" disabled={membership.isPending} label={t("projectMoveIn")} onPress={() => {}} />}>
              <If when={moveOpen()}>
                <ChoiceCommand placeholder={t("projectMoveIn")} empty={t("projectMoveEmpty")} noMatch={t("projectMoveEmpty")}
                  match={(item, query) => [item.label, ...(item.keywords ?? [])].join(" ").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())}
                  items={candidates().map(({ repo, groups }) => ({ id: repo.id, label: repo.name,
                    keywords: [repo.slug, repo.directory ?? "", ...groups.map(group => group.name)] }))}
                  onCancel={() => moveOpen.set(false)} onSelect={id => {
                    if (membership.isPending || !candidates().some(({repo}) => repo.id === id)) return;
                    moveOpen.set(false);
                    membership.mutate({ id, action: "add" });
                  }} />
              </If>
            </Popover>
            <Button
              size="small"
              variant="ghost"
              label={t("commonEdit")}
              onPress={() => props.onEditProject(props.project)}
            />
            <Button
              size="small"
              variant="ghost"
              disabled={props.project.repositories.length > 0 || membership.isPending}
              label={t("commonDelete")}
              onPress={() => deleteProjectOpen.set(true)}
            />
            <SmSwitch
              checked={Boolean(props.project.enabled)}
              disabled={toggleProject.isPending}
              label={t("settingSelectProject", { name: props.project.name })}
              onChange={(enabled) => {
                toggleProject.mutate(enabled, {
                  onError: (reason: unknown) => reportFailure(reason instanceof Error ? reason.message : t("projectEditFailed")),
                });
              }}
            />
          </View>
        </View>
      </If>


      <If when={props.project.repositories.length > 0} else={
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 12 }}>
          <Text style={{ fontSize: 12, color: colors.faint }}>{t("projectNoRepos")}</Text>
        </View>
      }>
        <Each of={visibleRepos()} key={r => r.id}>
          {repo => {
            const plain = () => repo().available !== false && repo().gitAvailable === false;
            const parsedRemote = () => {
              const url = repo().remoteUrl;
              if (!url) return null;
              try {
                return parseRepositoryRemote(url, props.gitlabHost);
              } catch {
                return null;
              }
            };
            const remoteHref = () => {
              const parsed = parsedRemote();
              if (parsed?.webUrl) return parsed.webUrl;
              const url = repo().remoteUrl;
              return url && /^https?:\/\//i.test(url) ? url : null;
            };
            const remoteLabel = () => {
              const parsed = parsedRemote();
              return parsed ? `${parsed.platform}:${parsed.owner}/${parsed.name}` : (repo().remoteUrl ?? "");
            };

            return (
              <View style={{
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                paddingHorizontal: 20,
                paddingVertical: 12,
                borderTopWidth: props.repository ? 0 : 1,
                borderTopColor: colors.line,
              }}>
                <View style={{ flex: 1, minWidth: 220, gap: 4 }}>
                  <View
                    style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}
                  >
                    <If
                      when={plain()}
                      else={<GitBranchIcon width={14} height={14} tintColor={colors.faint} />}
                    >
                      <Icon name="folder" size={14} tint={colors.faint} />
                    </If>
                    <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                      {repo().name}
                    </Text>
                    <If when={!!props.repository && props.project.uiVideoDemo !== null && props.project.uiVideoDemo !== undefined}>
                      <Tag tone={props.project.uiVideoDemo ? "info" : "neutral"} style={{ height: 18, paddingHorizontal: 6 }}>
                        {t(props.project.uiVideoDemo ? "projectUiVideoDemoBadgeOn" : "projectUiVideoDemoBadgeOff")}
                      </Tag>
                    </If>
                    <If when={!plain()} else={<Tag>{t("projectRepoPlainDirectory")}</Tag>}>
                      <Text style={{ fontSize: 11, color: colors.faint }}>{repo().slug}</Text>
                      <Tag tone="neutral" style={{ height: 18, paddingHorizontal: 6 }}>
                        {t(SOURCE_LABELS[repo().sourceKind])}
                      </Tag>
                      <If when={!!repo().defaultBranch}>
                        <Tag tone="outline" style={{ height: 18, paddingHorizontal: 6 }}>
                          {repo().defaultBranch!}
                        </Tag>
                      </If>
                      <If when={!repo().remoteUrl}>
                        <Tag tone="quiet" style={{ height: 18, paddingHorizontal: 6 }}>
                          {t("projectRepoLocalOnly")}
                        </Tag>
                      </If>
                    </If>
                    <If when={repo().available === false}>
                      <Tag tone="danger" style={{ height: 18, paddingHorizontal: 6 }}>{t("projectRepoUnavailable")}</Tag>
                    </If>
                  </View>

                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
                    <PathLabel path={repo().directory} />
                    <If when={plain()}>
                      <Text class="text-xs text-muted-foreground">{t("projectRepoPlainHint")}</Text>
                    </If>
                    <If
                      when={!!remoteHref()}
                      else={
                        <If when={!!repo().remoteUrl}>
                          <Text style={{ fontSize: 11, color: colors.faint, numberOfLines: 1 }}>
                            {repo().remoteUrl!}
                          </Text>
                        </If>
                      }
                    >
                      <Press
                        group
                        hoverStyle={{}}
                        role="link"
                        onPress={() => {
                          const href = remoteHref();
                          if (href) void openUrl(href).catch(e => console.warn(String(e)));
                        }}
                        style={{ flexDirection: "row", alignItems: "center", gap: 3 }}
                      >
                        <Text class="group-hover:underline" style={{ fontSize: 11, color: smColor("blue"), numberOfLines: 1 }}>{remoteLabel()}</Text>
                        <Image
                          src={SVG_ARROW_UP_RIGHT}
                          style={{ width: 11, height: 11, tintColor: smColor("blue"), pointerEvents: "none" }}
                        />
                      </Press>
                    </If>
                  </View>
                </View>

                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                  <If when={!!props.repository && !!collectionStatus()}>
                    <Text style={{
                      fontSize: 11,
                      color: props.project.collection?.ok ? colors.faint : smColor("red"),
                      maxWidth: 180,
                      numberOfLines: 1,
                    }}>
                      {collectionStatus()!}
                    </Text>
                  </If>
                  <If when={!!props.repository} else={
                    <Button
                      size="small"
                      variant="secondary"
                      disabled={membership.isPending}
                      label={t("projectMoveOut")}
                      onPress={() => {
                        membership.mutate({ id: repo().id, action: "remove" });
                      }}
                    />
                  }>
                    <Button
                      size="small"
                      variant="secondary"
                      busy={openManager.isPending}
                      disabled={openManager.isPending}
                      label={t("projectOpenManager")}
                      onPress={() => openManager.mutate()}
                    />
                  </If>
                  <Button
                    size="small"
                    variant="ghost"
                    label={t("commonEdit")}
                    onPress={() => props.onEditRepository(repo())}
                  />
                  <SmSwitch
                    checked={Boolean(repo().enabled && (props.project.isGroup || props.project.enabled))}
                    disabled={toggleRepo.isPending}
                    label={repo().name}
                    onChange={(enabled) => {
                      toggleRepo.mutate({ id: repo().id, enabled }, {
                        onError: (reason: unknown) => reportFailure(reason instanceof Error ? reason.message : t("commonError")),
                      });
                    }}
                  />
                </View>
              </View>
            );
          }}
        </Each>
      </If>


      <Modal
        open={deleteProjectOpen()}
        onClose={() => { if (!deleteProject.isPending) deleteProjectOpen.set(false); }}
        title={t("projectDeleteTitle", { name: props.project.name })}
        description={t("projectDeleteDesc")}
        closeLabel={t("commonCancel")}
        footer={
          <>
            <Button
              size="small"
              variant="secondary"
              disabled={deleteProject.isPending}
              label={t("commonCancel")}
              onPress={() => deleteProjectOpen.set(false)}
            />
            <Button
              size="small"
              variant="danger"
              busy={deleteProject.isPending}
              disabled={deleteProject.isPending}
              label={t(deleteProject.isPending ? "commonDeleting" : "commonDelete")}
              onPress={() => {
                deleteProject.mutate(undefined, {
                  onSuccess: () => deleteProjectOpen.set(false),
                  onError: (reason: unknown) => {
                    deleteProjectOpen.set(false);
                    reportFailure(reason instanceof Error ? reason.message : t("projectDeleteFailed"));
                  },
                });
              }}
            />
          </>
        }
      />
    </View>
  );
}
