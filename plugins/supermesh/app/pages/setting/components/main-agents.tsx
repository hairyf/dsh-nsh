/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/setting/components/main-agents.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  deleteApiSupermeshMainAgentId,
  getApiSupermeshAgentModelCatalog,
  getApiSupermeshMainAgent,
  getApiSupermeshMainAgentIdMemory,
  patchApiSupermeshMainAgentId,
  postApiSupermeshMainAgent,
  putApiSupermeshSessionOrchestrator,
} from "../../../apis";
import type {
  GetApiSupermeshAgentModelCatalogResponse,
  GetApiSupermeshMainAgentResponse,
  PatchApiSupermeshMainAgentidBody,
} from "../../../apis/index.type";
import {
  Button,
  colors,
  Input,
  ModelSelect,
  type ModelSelectionValue,
  smColor,
  SmSwitch,
  Tag,
} from "../../../components/primitives";
import { keys } from "../../../config/query-keys";
import { useDshContext } from "../../../hooks/use-dsh-context";
import { useTranslation } from "../../../hooks/use-translation";
import { MainAgentMemory } from "./main-agent-memory";

type MainAgentItem = GetApiSupermeshMainAgentResponse[number];

function MainAgentBasicFields(props: {
  name: string;
  description: string;
  persona: string;
  multilinePersona?: boolean;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onPersonaChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const fieldStyle = {
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    fontSize: 12,
    color: colors.text,
    placeholderColor: colors.faint,
  };
  const multi = () => props.multilinePersona !== false;
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 180, gap: 4 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("settingMainAgentName")}</Text>
          <Input
            value={props.name}
            maxLength={60}
            placeholder={t("settingMainAgentNamePlaceholder")}
            accessibilityLabel={t("settingMainAgentName")}
            style={fieldStyle}
            onChange={({ value }) => props.onNameChange(value)}
          />
        </View>
        <View style={{ flex: 1, minWidth: 180, gap: 4 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("settingMainAgentDescLabel")}</Text>
          <Input
            value={props.description}
            maxLength={400}
            placeholder={t("settingMainAgentDescPlaceholder")}
            accessibilityLabel={t("settingMainAgentDescLabel")}
            style={fieldStyle}
            onChange={({ value }) => props.onDescriptionChange(value)}
          />
        </View>
      </View>

      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("settingMainAgentPersonaLabel")}</Text>
        <Input
          multiline={multi()}
          value={props.persona}
          maxLength={2000}
          placeholder={t("settingMainAgentPersonaPlaceholder")}
          accessibilityLabel={t("settingMainAgentPersonaLabel")}
          style={multi()
            ? {
                minHeight: 60,
                width: "100%",
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                paddingHorizontal: 10,
                paddingVertical: 6,
                fontSize: 12,
                lineHeight: 18,
                color: colors.text,
                placeholderColor: colors.faint,
              }
            : fieldStyle}
          onChange={({ value }) => props.onPersonaChange(value)}
        />
      </View>
    </View>
  );
}

function MainAgentCard(props: {
  agent: MainAgentItem;
  catalogue?: GetApiSupermeshAgentModelCatalogResponse;
  catalogueFetching: boolean;
  catalogueError: string | null;
  onReloadCatalog: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const client = useQueryClient();

  // Replaces React Query's useQueries so each card reactively loads & caches its own MEMORY.md stats.
  const memoryQuery = createQuery(() => ({
    queryKey: keys.mainAgentMemory(props.agent.id),
    queryFn: () => getApiSupermeshMainAgentIdMemory({ id: encodeURIComponent(props.agent.id) }),
  }));

  const memoryOpen = signal(false);
  const editing = signal(false);
  const confirmDelete = signal(false);
  const name = signal(props.agent.name);
  const description = signal(props.agent.description);
  const persona = signal(props.agent.persona);
  const receptionOverride = signal<ModelSelectionValue | null>(props.agent.modelOverrides?.reception ?? null);
  const mainOverride = signal<ModelSelectionValue | null>(props.agent.modelOverrides?.orchestrator ?? null);
  const error = signal<string | null>(null);
  const showError = (reason: unknown) => error.set(reason instanceof Error ? reason.message : t("settingSaveFailed"));

  const patchMutation = createMutation(() => ({
    mutationFn: (body: PatchApiSupermeshMainAgentidBody) =>
      patchApiSupermeshMainAgentId({ id: encodeURIComponent(props.agent.id) }, body),
    onMutate: () => error.set(null),
    onError: showError,
    onSettled: () => client.invalidateQueries({ queryKey: keys.mainAgent, exact: true }),
  }));

  const deleteMutation = createMutation(() => ({
    mutationFn: () => deleteApiSupermeshMainAgentId({ id: encodeURIComponent(props.agent.id) }),
    onMutate: () => error.set(null),
    onError: showError,
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.mainAgent, exact: true }),
      client.invalidateQueries({ queryKey: keys.channel }),
      client.invalidateQueries({ queryKey: keys.project }),
      client.invalidateQueries({ queryKey: keys.sessionRole }),
    ]),
  }));

  const openSession = createMutation(() => ({
    mutationFn: async (role: "reception" | "orchestrator") => {
      const navigation = ctx.layout.beginNavigation();
      const res = await putApiSupermeshSessionOrchestrator({ mainAgentId: props.agent.id, role });
      if (!res?.sessionId) throw new Error(t("settingSaveFailed"));
      if (!navigation.aborted) ctx.uiWorkspace.openSession(res.sessionId);
    },
    onMutate: () => error.set(null),
    onError: showError,
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.mainAgent, exact: true }),
      client.invalidateQueries({ queryKey: keys.sessionRole }),
      client.invalidateQueries({ queryKey: keys.node }),
      client.invalidateQueries({ queryKey: keys.status }),
    ]),
  }));

  const handleSave = () => {
    if (!name().trim() || patchMutation.isPending) return;
    patchMutation.mutate(
      {
        name: name().trim(),
        description: description().trim(),
        persona: persona().trim(),
        modelOverrides: {
          reception: receptionOverride(),
          orchestrator: mainOverride(),
        },
      },
      {
        onSuccess: () => {
          editing.set(false);
          props.onSaved();
        },
      },
    );
  };

  const memory = () => memoryQuery.data;
  const memoryError = () => memoryQuery.error?.message;

  return (
    <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 200, gap: 4 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>{props.agent.name}</Text>
            <If when={props.agent.isDefault}>
              <Tag tone="info">{t("settingMainAgentDefaultTag")}</Tag>
            </If>
            <Tag tone="quiet">{t("settingMainAgentChannelsCount", { count: props.agent.channelIds.length })}</Tag>
          </View>
          <If when={!!props.agent.description}>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{props.agent.description}</Text>
          </If>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Button
            size="small"
            variant="ghost"
            label={t(editing() ? "settingCancel" : "settingMainAgentEdit")}
            onPress={() => {
              name.set(props.agent.name);
              description.set(props.agent.description);
              persona.set(props.agent.persona);
              receptionOverride.set(props.agent.modelOverrides?.reception ?? null);
              mainOverride.set(props.agent.modelOverrides?.orchestrator ?? null);
              editing.set(!editing());
              error.set(null);
            }}
          />
          <Button
            size="small"
            variant="secondary"
            disabled={openSession.isPending}
            label={t("openReceptionSession")}
            onPress={() => openSession.mutate("reception")}
          />
          <Button
            size="small"
            variant="secondary"
            disabled={openSession.isPending}
            label={t("openOrchestratorSession")}
            onPress={() => openSession.mutate("orchestrator")}
          />
          <If when={!props.agent.isDefault}>
            <SmSwitch
              checked={props.agent.enabled}
              disabled={patchMutation.isPending}
              label={props.agent.name}
              onChange={enabled => patchMutation.mutate({ enabled })}
            />
          </If>
          <If when={!props.agent.isDefault}>
            <If when={confirmDelete()} else={
              <Button
                size="small"
                variant="ghost"
                disabled={deleteMutation.isPending}
                label={t("settingMainAgentDelete")}
                onPress={() => confirmDelete.set(true)}
              />
            }>
              <Button
                size="small"
                variant="danger"
                busy={deleteMutation.isPending}
                disabled={deleteMutation.isPending}
                label={t("settingMainAgentDeleteConfirm")}
                onPress={() => deleteMutation.mutate()}
              />
            </If>
          </If>
        </View>
      </View>

      <If when={!!error()}>
        <Text style={{ fontSize: 12, color: smColor("red") }}>{error()!}</Text>
      </If>

      <If when={editing()}>
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 14, gap: 12 }}>
          <MainAgentBasicFields
            name={name()}
            description={description()}
            persona={persona()}
            onNameChange={val => name.set(val)}
            onDescriptionChange={val => description.set(val)}
            onPersonaChange={val => persona.set(val)}
          />

          <If when={!!props.catalogue}>
            <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12, gap: 8 }}>
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.muted }}>{t("settingMainAgentModelOverrides")}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 16 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={{ fontSize: 12, color: colors.text }}>{t("settingAgentsReception")}</Text>
                  <ModelSelect
                    variant="secondary"
                    catalog={props.catalogue!}
                    value={receptionOverride()}
                    pending={null}
                    disabled={patchMutation.isPending}
                    loading={props.catalogueFetching}
                    error={props.catalogueError}
                    reasoningSlider={{ closeOnCommit: false }}
                    onReload={props.onReloadCatalog}
                    onChange={(selection) => {
                      const prev = receptionOverride();
                      const changed = !prev || prev.provider !== selection.provider || prev.model !== selection.model;
                      receptionOverride.set(selection);
                      return Promise.resolve(!changed);
                    }}
                  />
                  <If when={!!receptionOverride()}>
                    <Button size="small" variant="ghost" label={t("settingAgentsObserverReset")} onPress={() => receptionOverride.set(null)} />
                  </If>
                </View>

                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={{ fontSize: 12, color: colors.text }}>{t("settingAgentsOrchestrator")}</Text>
                  <ModelSelect
                    variant="secondary"
                    catalog={props.catalogue!}
                    value={mainOverride()}
                    pending={null}
                    disabled={patchMutation.isPending}
                    loading={props.catalogueFetching}
                    error={props.catalogueError}
                    reasoningSlider={{ closeOnCommit: false }}
                    onReload={props.onReloadCatalog}
                    onChange={(selection) => {
                      const prev = mainOverride();
                      const changed = !prev || prev.provider !== selection.provider || prev.model !== selection.model;
                      mainOverride.set(selection);
                      return Promise.resolve(!changed);
                    }}
                  />
                  <If when={!!mainOverride()}>
                    <Button size="small" variant="ghost" label={t("settingAgentsObserverReset")} onPress={() => mainOverride.set(null)} />
                  </If>
                </View>
              </View>
            </View>
          </If>

          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button size="small" variant="ghost" label={t("settingCancel")} onPress={() => editing.set(false)} />
            <Button
              size="small"
              variant="primary"
              busy={patchMutation.isPending}
              disabled={patchMutation.isPending || !name().trim()}
              label={t(patchMutation.isPending ? "channelSaving" : "settingSave")}
              onPress={handleSave}
            />
          </View>
        </View>
      </If>

      <View style={{
        borderTopWidth: 1,
        borderTopColor: colors.line,
        paddingTop: 10,
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
      }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, minWidth: 0 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.muted }}>{t("settingMainAgentMemoryTitle")}</Text>
          <Tag tone="info">{t("settingAgentMaintainedBadge")}</Tag>
          <If when={!!memory()}>
            <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
              {t("settingMainAgentMemoryQuota", {
                entries: memory()!.quota.entries,
                maxEntries: memory()!.quota.maxEntries,
                chars: memory()!.quota.totalChars,
                maxChars: memory()!.quota.maxTotalChars,
              })}
            </Text>
          </If>
          <If when={memory()?.limitsSource === "override"}>
            <Tag tone="quiet">{t("settingMainAgentMemoryLimitsOverride")}</Tag>
          </If>
          <If when={!!memoryError()}>
            <Text style={{ fontSize: 12, color: smColor("red") }}>{memoryError()!}</Text>
          </If>
        </View>
        <Button
          size="small"
          variant="secondary"
          label={t("settingMainAgentMemoryManage")}
          onPress={() => {
            memoryOpen.set(true);
            void client.invalidateQueries({ queryKey: keys.mainAgentMemory(props.agent.id) });
          }}
        />
      </View>

      <MainAgentMemory
        open={memoryOpen()}
        onClose={() => memoryOpen.set(false)}
        mainAgentId={props.agent.id}
        agentName={props.agent.name}
        memory={memory()}
        memoryError={memoryError()}
      />
    </View>
  );
}

export function MainAgents(props: { onNotice: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const agents = createQuery(() => ({ queryKey: keys.mainAgent, queryFn: () => getApiSupermeshMainAgent() }));
  const catalog = createQuery(() => ({ queryKey: keys.agentModelCatalog, queryFn: () => getApiSupermeshAgentModelCatalog() }));
  const createMut = createMutation(() => ({
    mutationFn: (body: { name: string; description?: string; persona?: string }) => postApiSupermeshMainAgent(body),
    onSettled: () => client.invalidateQueries({ queryKey: keys.mainAgent, exact: true }),
  }));

  const creating = signal(false);
  const name = signal("");
  const description = signal("");
  const persona = signal("");
  const createError = signal<string | null>(null);

  const handleCreate = () => {
    if (!name().trim() || createMut.isPending) return;
    createError.set(null);
    createMut.mutate(
      {
        name: name().trim(),
        ...(description().trim() ? { description: description().trim() } : {}),
        ...(persona().trim() ? { persona: persona().trim() } : {}),
      },
      {
        onSuccess: () => {
          name.set("");
          description.set("");
          persona.set("");
          creating.set(false);
          props.onNotice();
        },
        onError: (err: unknown) => createError.set(err instanceof Error ? err.message : t("settingSaveFailed")),
      },
    );
  };

  return (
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
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("settingMainAgents")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>{t("settingMainAgentsDesc")}</Text>
        </View>
        <Button
          size="small"
          variant="secondary"
          icon="plus"
          label={t(creating() ? "settingCancel" : "settingMainAgentAdd")}
          onPress={() => creating.set(!creating())}
        />
      </View>

      <If when={creating()}>
        <View style={{
          borderTopWidth: 1,
          borderTopColor: colors.line,
          backgroundColor: colors.well,
          paddingHorizontal: 20,
          paddingVertical: 16,
          gap: 12,
        }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("settingMainAgentCreateTitle")}</Text>
          <MainAgentBasicFields
            name={name()}
            description={description()}
            persona={persona()}
            multilinePersona={false}
            onNameChange={val => name.set(val)}
            onDescriptionChange={val => description.set(val)}
            onPersonaChange={val => persona.set(val)}
          />
          <If when={!!createError()}>
            <Text style={{ fontSize: 12, color: smColor("red") }}>{createError()!}</Text>
          </If>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button size="small" variant="ghost" label={t("settingCancel")} onPress={() => creating.set(false)} />
            <Button
              size="small"
              variant="primary"
              busy={createMut.isPending}
              disabled={createMut.isPending || !name().trim()}
              label={t(createMut.isPending ? "settingMainAgentCreating" : "settingMainAgentCreate")}
              onPress={handleCreate}
            />
          </View>
        </View>
      </If>

      <If when={agents.isLoading}>
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 16 }}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelLoading")}</Text>
        </View>
      </If>
      <If when={!!agents.error}>
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 16 }}>
          <Text style={{ fontSize: 12, color: smColor("red") }}>{agents.error!.message}</Text>
        </View>
      </If>
      <If when={!!agents.data}>
        <Each of={agents.data ?? []} key={a => a.id}>
          {agent => (
            <MainAgentCard
              agent={agent()}
              catalogue={catalog.data}
              catalogueFetching={catalog.isFetching}
              catalogueError={catalog.error?.message ?? null}
              onReloadCatalog={() => { void catalog.refetch(); }}
              onSaved={props.onNotice}
            />
          )}
        </Each>
      </If>
    </View>
  );
}
