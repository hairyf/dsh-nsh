/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/project/components/project-card.tsx */
import { PathLabel } from "../../../../../../../client/components/native/path-label";
import { Image, openUrl, Scroll, signal, Text, View } from "nsh";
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
  alpha,
  Button,
  colors,
  Input,
  Modal,
  Press,
  smColor,
  smTint,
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
  const search = signal("");
  const error = signal<string | null>(null);

  const membership = createMutation(() => ({
    mutationFn: ({ id, action }: { id: string; action: "add" | "remove" }) => patchApiSupermeshRepositoryId(
      { id: encodeURIComponent(id) },
      action === "add" ? { addProjectId: props.project.id } : { removeProjectId: props.project.id },
    ),
    onError: (reason: unknown) => error.set(reason instanceof Error ? reason.message : t("commonError")),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.project }),
      client.invalidateQueries({ queryKey: keys.repository }),
    ]),
  }));

  const candidates = () => {
    if (!moveOpen()) return [];
    const q = search().trim().toLocaleLowerCase();
    return props.repositories.filter(({ repo, groups }) =>
      !groups.some(group => group.id === props.project.id)
      && [repo.name, repo.slug, repo.directory, ...groups.map(group => group.name)].join(" ").toLocaleLowerCase().includes(q),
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
    onMutate: () => error.set(null),
    onError: (reason: unknown) => error.set(reason instanceof Error ? reason.message : t("openManagerSessionFailed")),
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
            <Button
              size="small"
              variant="secondary"
              disabled={membership.isPending}
              label={t("projectMoveIn")}
              onPress={() => {
                search.set("");
                moveOpen.set(true);
              }}
            />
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
                error.set(null);
                toggleProject.mutate(enabled, {
                  onError: (reason: unknown) => error.set(reason instanceof Error ? reason.message : t("projectEditFailed")),
                });
              }}
            />
          </View>
        </View>
      </If>

      <If when={!!error()}>
        <View style={{
          borderTopWidth: 1,
          borderTopColor: colors.line,
          backgroundColor: smTint("red", 0.06),
          paddingHorizontal: 20,
          paddingVertical: 10,
        }}>
          <Text style={{ fontSize: 12, color: smColor("red") }}>{error()!}</Text>
        </View>
      </If>

      <If when={props.project.repositories.length > 0} else={
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 12 }}>
          <Text style={{ fontSize: 12, color: colors.faint }}>{t("projectNoRepos")}</Text>
        </View>
      }>
        <Each of={visibleRepos()} key={r => r.id}>
          {repo => {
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
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                    <GitBranchIcon width={14} height={14} tintColor={colors.faint} />
                    <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                      {repo().name}
                    </Text>
                    <If when={!!props.repository && props.project.uiVideoDemo !== null && props.project.uiVideoDemo !== undefined}>
                      <Tag tone={props.project.uiVideoDemo ? "info" : "neutral"} style={{ height: 18, paddingHorizontal: 6 }}>
                        {t(props.project.uiVideoDemo ? "projectUiVideoDemoBadgeOn" : "projectUiVideoDemoBadgeOff")}
                      </Tag>
                    </If>
                    <Text style={{ fontSize: 11, color: colors.faint }}>{repo().slug}</Text>
                    <Tag tone="neutral" style={{ height: 18, paddingHorizontal: 6 }}>
                      {t(SOURCE_LABELS[repo().sourceKind])}
                    </Tag>
                    <If when={!!repo().defaultBranch}>
                      <Tag tone="outline" style={{ height: 18, paddingHorizontal: 6 }}>{repo().defaultBranch!}</Tag>
                    </If>
                    <If when={!repo().remoteUrl}>
                      <Tag tone="quiet" style={{ height: 18, paddingHorizontal: 6 }}>{t("projectRepoLocalOnly")}</Tag>
                    </If>
                    <If when={repo().available === false}>
                      <Tag tone="danger" style={{ height: 18, paddingHorizontal: 6 }}>{t("projectRepoUnavailable")}</Tag>
                    </If>
                  </View>

                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
                    <PathLabel path={repo().directory} />
                    <If when={!!remoteHref()} else={
                      <If when={!!repo().remoteUrl}>
                        <Text style={{ fontSize: 11, color: colors.faint, numberOfLines: 1 }}>{repo().remoteUrl!}</Text>
                      </If>
                    }>
                      <Press group hoverStyle={{}}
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
                        error.set(null);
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
                      error.set(null);
                      toggleRepo.mutate({ id: repo().id, enabled }, {
                        onError: (reason: unknown) => error.set(reason instanceof Error ? reason.message : t("commonError")),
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
        open={moveOpen()}
        onClose={() => moveOpen.set(false)}
        title={t("projectMoveIn")}
        width={420}
        footer={<Button size="small" variant="secondary" label={t("commonCancel")} onPress={() => moveOpen.set(false)} />}
      >
        <View style={{ gap: 10 }}>
          <Input
            value={search()}
            placeholder={t("projectRepoSearchPlaceholder")}
            accessibilityLabel={t("projectMoveIn")}
            style={{
              height: 32,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              paddingHorizontal: 10,
              fontSize: 12,
              color: colors.text,
              placeholderColor: colors.faint,
            }}
            onChange={({ value }) => search.set(value)}
          />
          <Scroll style={{ maxHeight: 260 }}>
            <If when={candidates().length > 0} else={
              <View style={{ paddingVertical: 16, alignItems: "center" }}>
                <Text style={{ fontSize: 12, color: colors.faint }}>{t("projectMoveEmpty")}</Text>
              </View>
            }>
              <View style={{ borderRadius: 10, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
                <Each of={candidates()} key={item => item.repo.id}>
                  {(item, idx) => (
                    <Press
                      disabled={membership.isPending}
                      onPress={() => {
                        moveOpen.set(false);
                        error.set(null);
                        membership.mutate({ id: item().repo.id, action: "add" });
                      }}
                      hoverStyle={{ backgroundColor: alpha(colors.text, 0.05) }}
                      style={{
                        borderTopWidth: idx() === 0 ? 0 : 1,
                        borderTopColor: colors.line,
                        paddingHorizontal: 12,
                        paddingVertical: 9,
                        gap: 2,
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{item().repo.name}</Text>
                      <Text style={{ fontSize: 11, color: colors.faint, numberOfLines: 1 }}>{item().repo.slug}</Text>
                    </Press>
                  )}
                </Each>
              </View>
            </If>
          </Scroll>
        </View>
      </Modal>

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
                error.set(null);
                deleteProject.mutate(undefined, {
                  onSuccess: () => deleteProjectOpen.set(false),
                  onError: (reason: unknown) => {
                    deleteProjectOpen.set(false);
                    error.set(reason instanceof Error ? reason.message : t("projectDeleteFailed"));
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
