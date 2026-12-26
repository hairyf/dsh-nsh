/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/setting/components/main-agent-memory.tsx */
import { Scroll, signal, Text, View } from "nsh";
import { createMutation, useQueryClient } from "nsh-query";
import { putApiSupermeshMainAgentIdMemory } from "../../../apis";
import type {
  GetApiSupermeshMainAgentidMemoryResponse,
  PutApiSupermeshMainAgentidMemoryBody,
} from "../../../apis/index.type";
import { Empty } from "../../../components/empty";
import { alpha, Button, colors, Icon, Input, Modal, Press, smColor, Tag } from "../../../components/primitives";
import { keys } from "../../../config/query-keys";
import { useTranslation } from "../../../hooks/use-translation";
import type { DshSupermeshKey } from "../../../locale";

type MemorySection = "facts" | "people" | "groups" | "decisions";

const MEMORY_SECTIONS: readonly { id: MemorySection; label: DshSupermeshKey }[] = [
  { id: "facts", label: "settingMainAgentMemorySectionFacts" },
  { id: "people", label: "settingMainAgentMemorySectionPeople" },
  { id: "groups", label: "settingMainAgentMemorySectionGroups" },
  { id: "decisions", label: "settingMainAgentMemorySectionDecisions" },
];

export function MainAgentMemory(props: {
  mainAgentId: string;
  agentName: string;
  open: boolean;
  onClose: () => void;
  memory?: GetApiSupermeshMainAgentidMemoryResponse;
  memoryError?: string;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();

  const updateMemory = createMutation(() => ({
    mutationFn: (body: PutApiSupermeshMainAgentidMemoryBody) =>
      putApiSupermeshMainAgentIdMemory({ id: encodeURIComponent(props.mainAgentId) }, body),
    onSettled: () => client.invalidateQueries({ queryKey: keys.mainAgentMemory(props.mainAgentId) }),
  }));

  const section = signal<MemorySection>("facts");
  const content = signal("");
  const rawMode = signal(false);
  const rawDraft = signal<string | null>(null);
  const limitsOpen = signal(false);
  const maxTotalDraft = signal("");
  const maxEntriesDraft = signal("");
  const maxEntryDraft = signal("");
  const error = signal<string | null>(null);

  const quota = () => props.memory?.quota;
  const entries = () => props.memory?.entries ?? [];
  const markdown = () => props.memory?.markdown ?? "";
  const limitsSource = () => props.memory?.limitsSource ?? "global";
  const effectiveRaw = () => rawDraft() ?? markdown();

  const handleAdd = () => {
    const trimmed = content().trim();
    if (!trimmed || updateMemory.isPending) return;
    error.set(null);
    updateMemory.mutate(
      { upsert: { section: section(), content: trimmed } },
      {
        onSuccess: () => {
          content.set("");
          rawDraft.set(null);
        },
        onError: (err: unknown) => error.set(err instanceof Error ? err.message : t("settingSaveFailed")),
      },
    );
  };

  const handleDelete = (entryId: string) => {
    if (updateMemory.isPending) return;
    error.set(null);
    updateMemory.mutate(
      { deleteId: entryId },
      {
        onSuccess: () => rawDraft.set(null),
        onError: (err: unknown) => error.set(err instanceof Error ? err.message : t("settingSaveFailed")),
      },
    );
  };

  const handleSaveRaw = () => {
    if (updateMemory.isPending) return;
    error.set(null);
    updateMemory.mutate(
      { markdown: effectiveRaw() },
      {
        onSuccess: () => rawDraft.set(null),
        onError: (err: unknown) => error.set(err instanceof Error ? err.message : t("settingSaveFailed")),
      },
    );
  };

  const handleSaveLimits = () => {
    if (updateMemory.isPending) return;
    error.set(null);
    updateMemory.mutate(
      {
        limits: {
          maxTotalChars: Number(maxTotalDraft()),
          maxEntries: Number(maxEntriesDraft()),
          maxEntryChars: Number(maxEntryDraft()),
        },
      },
      {
        onSuccess: () => limitsOpen.set(false),
        onError: (err: unknown) => error.set(err instanceof Error ? err.message : t("settingSaveFailed")),
      },
    );
  };

  const handleResetLimits = () => {
    if (updateMemory.isPending) return;
    error.set(null);
    updateMemory.mutate(
      { limits: null },
      {
        onSuccess: (next) => {
          maxTotalDraft.set(String(next.quota.maxTotalChars));
          maxEntriesDraft.set(String(next.quota.maxEntries));
          maxEntryDraft.set(String(next.quota.maxEntryChars));
          limitsOpen.set(false);
        },
        onError: (err: unknown) => error.set(err instanceof Error ? err.message : t("settingSaveFailed")),
      },
    );
  };

  const numInputStyle = {
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    fontSize: 12,
    color: colors.text,
    fontVariant: ["tabular-nums"] as ("tabular-nums")[],
  };

  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={`${props.agentName} · ${t("settingMainAgentMemoryTitle")}`}
      closeLabel={t("commonClose")}
      width={880}
      footer={<Button size="small" variant="primary" label={t("modalDone")} onPress={props.onClose} />}
    >
      <Scroll style={{ maxHeight: 520 }}>
        <View style={{ minWidth: 0, gap: 16 }}>
          <If when={!props.memory && !props.memoryError}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{t("commonLoading")}</Text>
          </If>
          <If when={!!props.memoryError}>
            <Text style={{ fontSize: 12, color: smColor("red") }}>{props.memoryError!}</Text>
          </If>

          <If when={!!quota()}>
            <View style={{ gap: 14 }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <Tag tone="quiet">
                    {t("settingMainAgentMemoryQuota", {
                      entries: quota()!.entries,
                      maxEntries: quota()!.maxEntries,
                      chars: quota()!.totalChars,
                      maxChars: quota()!.maxTotalChars,
                    })}
                  </Tag>
                  <Tag tone={limitsSource() === "override" ? "info" : "quiet"}>
                    {t(limitsSource() === "override" ? "settingMainAgentMemoryLimitsOverride" : "settingMainAgentMemoryLimitsGlobal")}
                  </Tag>
                </View>

                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                  <Button
                    size="small"
                    variant="secondary"
                    label={t("settingMainAgentMemoryLimitsToggle")}
                    onPress={() => {
                      maxTotalDraft.set(String(quota()!.maxTotalChars));
                      maxEntriesDraft.set(String(quota()!.maxEntries));
                      maxEntryDraft.set(String(quota()!.maxEntryChars));
                      limitsOpen.set(!limitsOpen());
                    }}
                  />
                  <Button
                    size="small"
                    variant="secondary"
                    label={t(rawMode() ? "settingMainAgentMemoryStructured" : "settingMainAgentMemoryRawEdit")}
                    onPress={() => {
                      rawMode.set(!rawMode());
                      rawDraft.set(null);
                      error.set(null);
                    }}
                  />
                </View>
              </View>

              <If when={limitsOpen()}>
                <View style={{
                  gap: 10,
                  borderTopWidth: 1,
                  borderBottomWidth: 1,
                  borderColor: colors.line,
                  paddingVertical: 12,
                }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                    <View style={{ flex: 1, minWidth: 140, gap: 4 }}>
                      <Text style={{ fontSize: 11, fontWeight: "500", color: colors.text }}>{t("settingMemoryMaxTotalChars")}</Text>
                      <Input
                        value={maxTotalDraft()}
                        accessibilityLabel={t("settingMemoryMaxTotalChars")}
                        style={numInputStyle}
                        onChange={({ value }) => maxTotalDraft.set(value)}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 140, gap: 4 }}>
                      <Text style={{ fontSize: 11, fontWeight: "500", color: colors.text }}>{t("settingMemoryMaxEntries")}</Text>
                      <Input
                        value={maxEntriesDraft()}
                        accessibilityLabel={t("settingMemoryMaxEntries")}
                        style={numInputStyle}
                        onChange={({ value }) => maxEntriesDraft.set(value)}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 140, gap: 4 }}>
                      <Text style={{ fontSize: 11, fontWeight: "500", color: colors.text }}>{t("settingMemoryMaxEntryChars")}</Text>
                      <Input
                        value={maxEntryDraft()}
                        accessibilityLabel={t("settingMemoryMaxEntryChars")}
                        style={numInputStyle}
                        onChange={({ value }) => maxEntryDraft.set(value)}
                      />
                    </View>
                  </View>
                  <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                    <If when={limitsSource() === "override"}>
                      <Button
                        size="small"
                        variant="ghost"
                        disabled={updateMemory.isPending}
                        label={t("settingMainAgentMemoryLimitsReset")}
                        onPress={handleResetLimits}
                      />
                    </If>
                    <Button
                      size="small"
                      variant="secondary"
                      busy={updateMemory.isPending}
                      disabled={updateMemory.isPending}
                      label={t("settingMainAgentMemoryLimitsSave")}
                      onPress={handleSaveLimits}
                    />
                  </View>
                </View>
              </If>

              <If when={!!error()}>
                <Text style={{ fontSize: 12, color: smColor("red") }}>{error()!}</Text>
              </If>

              <If when={rawMode()} else={
                <View style={{ gap: 12 }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
                      <Each of={[...MEMORY_SECTIONS]} key={item => item.id}>
                        {item => {
                          const active = () => section() === item().id;
                          return (
                            <Press
                              onPress={() => section.set(item().id)}
                              style={{
                                borderRadius: 6,
                                borderWidth: 1,
                                borderColor: active() ? smColor("blue") : colors.border,
                                backgroundColor: active() ? colors.well : "transparent",
                                paddingHorizontal: 8,
                                paddingVertical: 4,
                              }}
                            >
                              <Text style={{
                                fontSize: 11,
                                fontWeight: active() ? "500" : "400",
                                color: active() ? colors.text : colors.muted,
                              }}>
                                {t(item().label)}
                              </Text>
                            </Press>
                          );
                        }}
                      </Each>
                    </View>

                    <View style={{ flex: 1, minWidth: 220, flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Input
                        value={content()}
                        disabled={updateMemory.isPending}
                        maxLength={quota()!.maxEntryChars}
                        placeholder={t("settingMainAgentMemoryAddPlaceholder", { max: quota()!.maxEntryChars })}
                        accessibilityLabel={t("settingMainAgentMemoryAdd")}
                        style={{
                          flex: 1,
                          minWidth: 0,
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
                        onChange={({ value }) => content.set(value)}
                        onSubmit={() => handleAdd()}
                      />
                      <Button
                        size="small"
                        variant="secondary"
                        disabled={updateMemory.isPending || !content().trim()}
                        label={t("settingMainAgentMemoryAdd")}
                        onPress={handleAdd}
                      />
                    </View>
                  </View>

                  <If when={entries().length > 0} else={<Empty inline={true} title={t("settingMainAgentMemoryEmpty")} />}>
                    <View style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
                      <Each of={entries()} key={entry => entry.id}>
                        {(entry, idx) => {
                          const sectionMeta = () => MEMORY_SECTIONS.find(s => s.id === entry().section);
                          return (
                            <View style={{
                              borderTopWidth: idx() === 0 ? 0 : 1,
                              borderTopColor: colors.line,
                              flexDirection: "row",
                              alignItems: "flex-start",
                              justifyContent: "space-between",
                              gap: 8,
                              paddingHorizontal: 12,
                              paddingVertical: 8,
                            }}>
                              <View style={{ flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                                <Tag tone="quiet">{sectionMeta() ? t(sectionMeta()!.label) : entry().section}</Tag>
                                <Text style={{ flex: 1, minWidth: 120, fontSize: 12, lineHeight: 18, color: colors.text }}>
                                  {entry().content}
                                </Text>
                              </View>
                              <Press
                                disabled={updateMemory.isPending}
                                accessibilityLabel={t("settingAdministratorsRemove", { name: entry().id })}
                                onPress={() => handleDelete(entry().id)}
                                hoverStyle={{ backgroundColor: alpha(colors.text, 0.08) }}
                                style={{
                                  width: 20,
                                  height: 20,
                                  borderRadius: 4,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  flexShrink: 0,
                                }}
                              >
                                <Icon name="close" size={12} tint={colors.faint} />
                              </Press>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </If>
                </View>
              }>
                <View style={{ gap: 8 }}>
                  <Input
                    multiline={true}
                    value={effectiveRaw()}
                    disabled={updateMemory.isPending}
                    accessibilityLabel={t("settingMainAgentMemoryRawEdit")}
                    style={{
                      minHeight: 280,
                      width: "100%",
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.well,
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      fontSize: 12,
                      lineHeight: 18,
                      color: colors.text,
                    }}
                    onChange={({ value }) => rawDraft.set(value)}
                  />
                  <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                    <Button
                      size="small"
                      variant="ghost"
                      disabled={updateMemory.isPending || rawDraft() === null}
                      label={t("settingDiscard")}
                      onPress={() => rawDraft.set(null)}
                    />
                    <Button
                      size="small"
                      variant="primary"
                      busy={updateMemory.isPending}
                      disabled={updateMemory.isPending || rawDraft() === null}
                      label={t(updateMemory.isPending ? "channelSaving" : "settingSave")}
                      onPress={handleSaveRaw}
                    />
                  </View>
                </View>
              </If>
            </View>
          </If>
        </View>
      </Scroll>
    </Modal>
  );
}
