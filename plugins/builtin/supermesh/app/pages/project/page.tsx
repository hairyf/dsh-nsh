import { useDshContext } from "../../hooks/use-dsh-context";
import { reportFailure } from "../../failure";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/project/page.tsx */
import { Image, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  getApiSupermeshChannel,
  getApiSupermeshMainAgent,
  getApiSupermeshProject,
  postApiSupermeshProjectSync,
} from "../../apis";
import type { GetApiSupermeshProjectResponse } from "../../apis/index.type";
import { Empty } from "../../components/empty";
import { Layers2Icon } from "../../components/icons";
import {
  Button,
  buttonLabel,
  buttonLook,
  colors,
  Input,
  Segmented,
  smColor,
  Spinner,
  Tag,
} from "../../components/primitives";
import { keys } from "../../config/query-keys";
import { useTranslation } from "../../hooks/use-translation";
import { AddRepositoryModal } from "./components/add-repository-modal";
import { EditRepositoryModal } from "./components/edit-repository-modal";
import { ProjectCard } from "./components/project-card";
import { ProjectModal } from "./components/project-modal";

type ProjectItem = GetApiSupermeshProjectResponse[number];
type RepoItem = ProjectItem["repositories"][number];

const SVG_REFRESH = `data:image/svg+xml,${encodeURIComponent(
  "<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#000000\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/><path d=\"M21 3v5h-5\"/><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/><path d=\"M8 16H3v5\"/></svg>",
)}`;

export function Project() {
  const ctx = useDshContext();
  const { t } = useTranslation();
  const client = useQueryClient();
  const projectsQuery = createQuery(() => ({ queryKey: keys.project, queryFn: () => getApiSupermeshProject() }));
  const channelsQuery = createQuery(() => ({ queryKey: keys.channel, queryFn: () => getApiSupermeshChannel() }));
  const mainAgentsQuery = createQuery(() => ({ queryKey: keys.mainAgent, queryFn: () => getApiSupermeshMainAgent() }));

  const view = signal<"repositories" | "groups">("repositories");
  const grouped = () => view() === "groups";
  const query = signal("");
  const syncNotice = signal<string | null>(null);
  const projectModalState = signal<{ open: boolean; project: ProjectItem | null }>({ open: false, project: null });
  const addRepoOpen = signal(false);
  const editRepoTarget = signal<{ repo: RepoItem; project: ProjectItem | null } | null>(null);

  const syncMutation = createMutation(() => ({
    mutationFn: () => postApiSupermeshProjectSync(),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.project }),
      client.invalidateQueries({ queryKey: keys.repository }),
      client.invalidateQueries({ queryKey: keys.ticket }),
      client.invalidateQueries({ queryKey: keys.pending }),
      client.invalidateQueries({ queryKey: keys.topic }),
      client.invalidateQueries({ queryKey: keys.thread }),
    ]),
  }));

  const handleSync = async () => {
    syncNotice.set(null);
    try {
      await syncMutation.mutateAsync();
      syncNotice.set(t("projectSyncSuccess"));
    } catch (reason) {
      reportFailure(reason instanceof Error ? reason.message : t("projectSyncFailed"));
    }
  };

  const allProjects = () => projectsQuery.data ?? [];
  const groups = () => allProjects().filter(project => project.isGroup === 1);
  const repoMap = () => {
    const map = new Map<string, { repo: RepoItem; groups: ProjectItem[] }>();
    for (const project of allProjects()) {
      for (const repo of project.repositories) {
        const entry = map.get(repo.id);
        if (!entry) map.set(repo.id, { repo, groups: project.isGroup ? [project] : [] });
        else if (project.isGroup) entry.groups.push(project);
      }
    }
    return map;
  };
  const candidates = () => [...repoMap().values()];
  const normalized = () => query().trim().toLocaleLowerCase();
  const matchesRepo = (repo: RepoItem) =>
    [repo.name, repo.slug, repo.directory, repo.remoteUrl ?? ""].join(" ").toLocaleLowerCase().includes(normalized());
  const visibleGroups = () =>
    groups().filter(project => project.name.toLocaleLowerCase().includes(normalized()) || project.repositories.some(matchesRepo));
  const visibleRepos = () => {
    const map = repoMap();
    return allProjects().filter(project => !project.isGroup).flatMap(project =>
      project.repositories
        .filter(repo => !map.get(repo.id)?.groups.length && matchesRepo(repo))
        .map(repo => ({ repo, project })),
    );
  };
  const entries = (): { key: string; project: ProjectItem; repo: RepoItem | null }[] =>
    grouped()
      ? visibleGroups().map(project => ({ key: `group:${project.id}`, project, repo: null }))
      : visibleRepos().map(({ project, repo }) => ({ key: `repo:${repo.id}`, project, repo }));
  const empty = () => grouped() ? visibleGroups().length === 0 : visibleRepos().length === 0;

  const gitlabHost = () => channelsQuery.data?.find(channel => channel.id === "gitlab")?.host ?? "https://gitlab.com";
  const mainAgents = () => mainAgentsQuery.data ?? [];

  const syncLookOpts = { size: () => "small" as const, disabled: () => syncMutation.isPending, busy: () => syncMutation.isPending };
  const syncLook = buttonLook(() => "secondary", syncLookOpts);

  return (
    <View style={{ minWidth: 0, gap: 20, paddingBottom: 40 }} accessibilityLabel={t("tabProjects")}>
      <View style={{
        overflow: "hidden",
        borderRadius: 16,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}>
        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingHorizontal: 20,
          paddingVertical: 12,
        }}>
          <View style={{ flex: 1, minWidth: 180, gap: 4 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("projectPageTitle")}</Text>
              <Tag tone="quiet">{t("projectCountBadge", { projects: groups().length, repos: repoMap().size })}</Tag>
            </View>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>{t("projectPageDescription")}</Text>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Button
              size="small"
              variant="primary"
              icon="plus"
              label={t(grouped() ? "projectCreateButton" : "projectAddRepoButton")}
              onPress={() => grouped() ? projectModalState.set({ open: true, project: null }) : addRepoOpen.set(true)}
            />
            <BaseButton
              onPress={() => { if (!syncMutation.isPending) void handleSync(); }}
              disabled={syncMutation.isPending}
              accessibilityLabel={t(syncMutation.isPending ? "projectSyncing" : "projectSyncButton")}
              {...syncLook}
            >
              <If when={syncMutation.isPending} else={
                <Image src={SVG_REFRESH} style={{ width: 13, height: 13, tintColor: colors.text, pointerEvents: "none" }} />
              }>
                <Spinner size={12} tint={colors.muted} />
              </If>
              <Text style={buttonLabel(() => "secondary", syncLookOpts)}>
                {t(syncMutation.isPending ? "projectSyncing" : "projectSyncButton")}
              </Text>
            </BaseButton>
          </View>
        </View>

        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 10,
          borderTopWidth: 1,
          borderTopColor: colors.line,
          paddingHorizontal: 20,
          paddingVertical: 12,
        }}>
          <Input
            value={query()}
            placeholder={t(grouped() ? "projectSearchPlaceholder" : "projectRepoSearchPlaceholder")}
            accessibilityLabel={t(grouped() ? "projectSearchPlaceholder" : "projectRepoSearchPlaceholder")}
            style={{
              flex: 1,
              minWidth: 208,
              maxWidth: ctx.contentWidth() >= 640 ? 384 : undefined,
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
            onChange={({ value }) => query.set(value)}
          />
          <If when={!!query()}>
            <Button size="small" variant="ghost" label={t("settingClearSearch")} onPress={() => query.set("")} />
          </If>
          <If when={!!syncNotice()}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{syncNotice()!}</Text>
          </If>
          <View style={{ marginLeft: "auto", flexShrink: 0 }}>
            <Segmented
              size="small"
              value={view()}
              onChange={(next) => {
                view.set(next);
                query.set("");
              }}
              options={[
                { value: "repositories", label: t("projectRepositoriesTab") },
                { value: "groups", label: t("projectGroupsTab") },
              ]}
            />
          </View>
        </View>

        <If when={!!projectsQuery.error}>
          <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 12 }}>
            <Text style={{ fontSize: 12, color: smColor("red") }}>
              {(projectsQuery.error instanceof Error ? projectsQuery.error.message : t("commonError"))}
            </Text>
          </View>
        </If>

        <If when={!(projectsQuery.error && !projectsQuery.data)}>
          <If when={!projectsQuery.isLoading} else={
            <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 16 }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t("commonLoading")}</Text>
            </View>
          }>
            <If when={!empty()} else={
              <Empty
                style={{ borderTopWidth: 1, borderTopColor: colors.line }}
                title={t(normalized() ? "settingNoMatchingProjects" : grouped() ? "projectEmptyTitle" : "projectEmptyRepos")}
                description={t(normalized() ? "settingNoMatchingProjectsHelp" : grouped() ? "projectEmptyDesc" : "projectAddRepoDesc")}
                icon={<Layers2Icon width={28} height={28} tintColor={colors.muted} />}
              >
                <If when={!!normalized()} else={
                  <If when={grouped()} else={
                    <Button size="small" variant="primary" label={t("projectAddRepoButton")} onPress={() => addRepoOpen.set(true)} />
                  }>
                    <Button size="small" variant="primary" label={t("projectCreateButton")} onPress={() => projectModalState.set({ open: true, project: null })} />
                  </If>
                }>
                  <Button size="small" variant="secondary" label={t("settingClearSearch")} onPress={() => query.set("")} />
                </If>
              </Empty>
            }>
              <View>
                <Each of={entries()} key={item => item.key}>
                  {item => (
                    <ProjectCard
                      repository={item().repo}
                      repositories={candidates()}
                      project={item().project}
                      mainAgents={mainAgents()}
                      gitlabHost={gitlabHost()}
                      onEditProject={proj => projectModalState.set({ open: true, project: proj })}
                      onEditRepository={target => editRepoTarget.set({ repo: target, project: item().repo ? item().project : null })}
                    />
                  )}
                </Each>
              </View>
            </If>
          </If>
        </If>
      </View>

      <ProjectModal
        open={projectModalState().open}
        project={projectModalState().project}
        agentsLoading={mainAgentsQuery.isFetching}
        agentsError={mainAgentsQuery.error ? (mainAgentsQuery.error instanceof Error ? mainAgentsQuery.error.message : t("commonError")) : null}
        reloadAgents={() => { void mainAgentsQuery.refetch(); }}
        mainAgents={mainAgents()}
        onClose={() => projectModalState.set({ open: false, project: null })}
      />

      <If when={addRepoOpen()}>
        <AddRepositoryModal
          gitlabHost={gitlabHost()}
          onClose={() => addRepoOpen.set(false)}
          onAdded={() => {
            addRepoOpen.set(false);
            syncNotice.set(t("settingRepositoryCreated"));
          }}
        />
      </If>

      <EditRepositoryModal
        open={Boolean(editRepoTarget())}
        repository={editRepoTarget()?.repo ?? null}
        project={editRepoTarget()?.project ?? null}
        onClose={() => editRepoTarget.set(null)}
      />
    </View>
  );
}
