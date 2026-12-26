/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/ready-results-card.tsx */
import { Image, openUrl, Scroll, signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  getApiSupermeshImageDataUrl,
  postApiSupermeshTicketIdAccept,
  postApiSupermeshTicketIdMerge,
} from "../../../apis";
import type { GetApiSupermeshPendingResponse } from "../../../apis/index.type";
import { Empty } from "../../../components/empty";
import {
  GitBranchIcon,
  PullRequestClosedIcon,
  PullRequestIcon,
  PullRequestMergedIcon,
} from "../../../components/icons";
import {
  Button,
  colors,
  Modal,
  Press,
  smColor,
  smTint,
  Spinner,
  Tag,
  type SmTone,
} from "../../../components/primitives";
import { refreshTickets } from "../../../config/refresh";
import { useActions } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import type { DshSupermeshKey } from "../../../locale";
import type {
  ChangeRadarDimension,
  ChangeRadarStatus,
  DeliveryChangeOverview,
} from "../../../types/deliverable.types";
import { parseThreadTarget } from "../../../utils/display";

type ReadyResultItem = GetApiSupermeshPendingResponse["readyResults"][number];
type ReadyResultDeliverables = NonNullable<ReadyResultItem["deliverables"]> & {
  changeOverview?: DeliveryChangeOverview;
};
type PreviewMetric = ReadyResultDeliverables["metrics"][number];
type RepoItem = ReadyResultItem["repositories"][number];

const TICKET_DELIVERY_MODE_META: Record<"code" | "task", { label: DshSupermeshKey; tone: "info" | "neutral" }> = {
  code: { label: "ticketDeliveryModeCode", tone: "info" },
  task: { label: "ticketDeliveryModeTask", tone: "neutral" },
};

const RADAR_PREVIEW_PRIORITY: Record<ChangeRadarStatus, number> = {
  risk: 0,
  changed: 1,
  unchanged: 2,
};

const RADAR_PREVIEW_META: Record<ChangeRadarStatus, {
  label: "resultPageRadarStatusChanged" | "resultPageRadarStatusUnchanged" | "resultPageRadarStatusRisk";
  tone: SmTone;
}> = {
  risk: { label: "resultPageRadarStatusRisk", tone: "warn" },
  changed: { label: "resultPageRadarStatusChanged", tone: "info" },
  unchanged: { label: "resultPageRadarStatusUnchanged", tone: "quiet" },
};

const CHECKS = {
  passing: "resultPageVerifyStatusPassed",
  failing: "resultPageVerifyStatusFailed",
  running: "ticketStatusRunning",
  pending: "resultPageStepStatusPending",
} as const;

function isHttpUrl(url: string | null | undefined): boolean {
  return Boolean(url && /^https?:\/\/\S+/i.test(url.trim()));
}

function selectPreviewRadarDimensions(dimensions: readonly ChangeRadarDimension[]): ChangeRadarDimension[] {
  return [...dimensions]
    .sort((a, b) => RADAR_PREVIEW_PRIORITY[a.status] - RADAR_PREVIEW_PRIORITY[b.status])
    .slice(0, 3);
}

function safePreviewUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (trimmed.startsWith("/api/supermesh/") || /^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function metricDeltaColor(tone: PreviewMetric["tone"]): string {
  if (tone === "good") return smColor("green");
  if (tone === "warn") return smColor("amber");
  return colors.faint;
}

function CompactPrChip(props: { repo: RepoItem }) {
  const { t } = useTranslation();
  const prUrl = () => props.repo.prUrl;
  const blocked = () => props.repo.prState === "open" && props.repo.ciState === "failing";
  const key = () => (blocked() ? "blocked" : props.repo.prState ?? "unknown");
  const color = () => {
    switch (key()) {
      case "open": return smColor("green");
      case "blocked": return smColor("amber");
      case "merged": return smColor("purple");
      case "closed": return smColor("red");
      default: return colors.faint;
    }
  };
  const labelKey = () => {
    switch (key()) {
      case "open": return "ticketPrOpen";
      case "blocked": return "ticketPrBlocked";
      case "merged": return "ticketPrMerged";
      case "closed": return "ticketPrClosed";
      default: return null;
    }
  };
  const ref = () => {
    const target = parseThreadTarget({ url: prUrl() ?? undefined });
    const pull = target.type === "forge" && target.kind === "pull" ? target : null;
    return pull ? `${pull.repo}${pull.symbol}${pull.number}` : "PR";
  };
  const description = () => {
    const lk = labelKey();
    return [ref(), lk ? t(lk) : "", props.repo.ciState ? `CI ${t(CHECKS[props.repo.ciState])}` : ""]
      .filter(Boolean)
      .join(" · ");
  };

  return (
    <Press
      accessibilityLabel={description()}
      onPress={() => {
        const u = prUrl();
        if (u && isHttpUrl(u)) void openUrl(u).catch(() => {});
      }}
      style={{
        height: 20,
        paddingHorizontal: 6,
        borderRadius: 6,
        backgroundColor: colors.well,
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        flexShrink: 0,
      }}
    >
      <If when={key() === "merged"}>
        <PullRequestMergedIcon width={12} height={12} color={color()} style={{ flexShrink: 0 }} />
      </If>
      <If when={key() === "closed"}>
        <PullRequestClosedIcon width={12} height={12} color={color()} style={{ flexShrink: 0 }} />
      </If>
      <If when={key() !== "merged" && key() !== "closed"}>
        <PullRequestIcon width={12} height={12} color={color()} style={{ flexShrink: 0 }} />
      </If>
      <Text style={{ fontSize: 11, fontWeight: "500", color: colors.text, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
        {ref()}
      </Text>
    </Press>
  );
}

function PreviewThumb(props: { thumb: { title: string; url: string }; onPress: () => void }) {
  const isRemote = () => /^https?:\/\//i.test(props.thumb.url) || props.thumb.url.startsWith("data:");
  const query = createQuery<{ dataUrl?: string }>(() => ({
    queryKey: ["supermesh", "image", props.thumb.url] as const,
    queryFn: () => getApiSupermeshImageDataUrl(props.thumb.url),
    enabled: !isRemote() && props.thumb.url.startsWith("/api/supermesh/"),
    staleTime: 5 * 60_000,
  }));
  const src = () => (isRemote() ? props.thumb.url : query.data?.dataUrl);

  return (
    <Press hoverStyle={{ borderColor: smColor("blue") }}
      onPress={props.onPress}
      style={{
        position: "relative",
        width: 176,
        height: 110,
        flexShrink: 0,
        overflow: "hidden",
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        justifyContent: "center",
        alignItems: "center",
      }}
    >
      <If
        when={!!src()}
        else={
          <If when={!query.error} else={<Text style={{ fontSize: 10, color: colors.faint }}>{props.thumb.title}</Text>}>
            <Spinner size={14} tint={colors.muted} />
          </If>
        }
      >
        <Image src={src()!} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      </If>
      <View
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          backgroundColor: colors.surface,
          paddingHorizontal: 6,
          paddingVertical: 2,
          opacity: 0.94,
        }}
      >
        <Text style={{ fontSize: 10, lineHeight: 16, color: colors.text, numberOfLines: 1 }}>
          {props.thumb.title}
        </Text>
      </View>
    </Press>
  );
}

function GalleryImage(props: { url: string; title: string }) {
  const isRemote = () => /^https?:\/\//i.test(props.url) || props.url.startsWith("data:");
  const query = createQuery<{ dataUrl?: string }>(() => ({
    queryKey: ["supermesh", "image", props.url] as const,
    queryFn: () => getApiSupermeshImageDataUrl(props.url),
    enabled: !isRemote() && props.url.startsWith("/api/supermesh/"),
    staleTime: 5 * 60_000,
  }));
  const src = () => (isRemote() ? props.url : query.data?.dataUrl);

  return (
    <View
      style={{
        height: 460,
        width: "100%",
        borderRadius: 12,
        backgroundColor: colors.well,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <If
        when={!!src()}
        else={
          <If when={!query.error} else={<Text style={{ fontSize: 12, color: colors.faint }}>{props.title}</Text>}>
            <Spinner size={18} tint={colors.muted} />
          </If>
        }
      >
        <Image src={src()!} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
      </If>
    </View>
  );
}

export function ReadyResultsCard(props: {
  results: readonly ReadyResultItem[];
  loading: boolean;
  error: Error | null;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { openResult, openTicket } = useActions();
  const completed = signal<Record<string, string>>({});
  const toast = signal<{ id: string; text: string } | null>(null);
  const gallery = signal<{ images: { title: string; url: string }[]; index: number } | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const showToast = (id: string, text: string) => {
    toast.set({ id, text });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.set(null), 3_500);
  };

  const results = () => props.results.filter(item => completed()[item.ticketId] !== item.updatedAt);
  const imagePreview = () => {
    const g = gallery();
    return g ? g.images[g.index] : undefined;
  };
  const stepImage = (delta: number): void => {
    gallery.update(current =>
      current
        ? { ...current, index: Math.max(0, Math.min(current.images.length - 1, current.index + delta)) }
        : null,
    );
  };

  const finish = createMutation(() => ({
    mutationFn: async ({ ticketId, merge }: Pick<ReadyResultItem, "ticketId" | "updatedAt"> & { merge: boolean }) => {
      const path = { id: encodeURIComponent(ticketId) };
      if (!merge) {
        const outcome = await postApiSupermeshTicketIdAccept(path);
        if (outcome.ticket.id !== ticketId || outcome.ticket.status !== "done")
          throw new Error(t("actionCenterTicketNotDone"));
        return t("ticketStatusDone");
      }
      const outcome = await postApiSupermeshTicketIdMerge(path, {});
      if (!outcome.ok) {
        if (outcome.results.some(item => item.conflict))
          throw new Error(t("actionCenterMergeConflictNotice"));
        const firstError = outcome.results.find(item => !item.ok)?.error;
        throw new Error(t("actionCenterMergePartialFailed", { error: firstError ?? t("commonError") }));
      }
      if (!outcome.ticketDone)
        throw new Error(t("actionCenterTicketNotDone"));
      return t("resultPageMergedSuccess");
    },
    onSuccess: (text, { ticketId, updatedAt }) => {
      completed.update(current => ({ ...current, [ticketId]: updatedAt }));
      showToast(ticketId, `${ticketId} · ${text}`);
    },
    onSettled: () => refreshTickets(client),
  }));

  return (
    <View
      accessibilityLabel={t("actionCenterReadyResults")}
      style={{
        overflow: "hidden",
        borderRadius: 16,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <If when={!!toast()}>
        <View
          style={{
            borderBottomWidth: 1,
            borderBottomColor: smTint("green", 0.3),
            backgroundColor: smTint("green", 0.1),
            paddingHorizontal: 20,
            paddingVertical: 8,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "500", color: smColor("green") }}>
            {toast()!.text}
          </Text>
          <Button size="small" variant="ghost" label="×" onPress={() => toast.set(null)} />
        </View>
      </If>

      <View
        style={{
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          paddingHorizontal: 20,
          paddingVertical: 10,
          gap: 4,
        }}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>
            {t("actionCenterReadyResults")}
          </Text>
          <If when={results().length > 0}>
            <Tag tone="success">{String(results().length)}</Tag>
          </If>
        </View>
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>
          {t("actionCenterReadyResultsDesc")}
        </Text>
      </View>

      <View style={{ padding: 20, gap: 12 }}>
        <If when={!!props.error}>
          <Text style={{ fontSize: 12, color: smColor("red") }}>
            {props.error?.message || t("resultPageLoadFailed")}
          </Text>
        </If>

        <If
          when={!(props.loading && results().length === 0)}
          else={
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>
              {t("commonLoading")}
            </Text>
          }
        >
          <If
            when={results().length > 0}
            else={
              <View
                style={{
                  borderRadius: 12,
                  borderWidth: 1,
                  borderStyle: "dashed",
                  borderColor: colors.border,
                  paddingHorizontal: 16,
                  paddingVertical: 20,
                }}
              >
                <Empty
                  compact
                  title={t("actionCenterReadyResultsEmpty")}
                  description={t("actionCenterReadyResultsEmptyDesc")}
                />
              </View>
            }
          >
            <View style={{ gap: 12 }}>
              <Each of={results()} key={item => item.ticketId}>
                {item => {
                  const selected = () => finish.variables?.ticketId === item().ticketId;
                  const busy = () => selected() && finish.isPending;
                  const isTask = () => item().deliveryMode === "task";
                  const deliveryMeta = () => TICKET_DELIVERY_MODE_META[item().deliveryMode];
                  const projectLabel = () => [item().projectName?.trim(), deliveryMeta() ? t(deliveryMeta().label) : ""].filter(Boolean).join(" / ");
                  const hasMergeableRepos = () => !isTask() && item().repositories.some(repo => repo.status !== "merged" && repo.status !== "closed");
                  const feedback = () => selected() && finish.error
                    ? (finish.error instanceof Error ? finish.error.message : String(finish.error))
                    : null;
                  const deliverables = (): ReadyResultDeliverables | null => item().deliverables;
                  const previewRadar = () => selectPreviewRadarDimensions(deliverables()?.changeOverview?.dimensions ?? []);
                  const changedModuleCount = () => deliverables()?.changeOverview?.modules.length ?? 0;
                  const previewThumbnails = () => (deliverables()?.thumbnails ?? [])
                    .map(thumb => ({ title: thumb.title, url: safePreviewUrl(thumb.url) }))
                    .filter((thumb): thumb is { title: string; url: string } => Boolean(thumb.url));
                  const previewMetrics = () => (deliverables()?.metrics ?? [])
                    .filter(metric => metric.label.trim() && metric.value.trim())
                    .slice(0, 3);
                  const summary = () => {
                    const title = item().title.trim();
                    const fallbackSummary = item().resultSummary?.trim() ?? "";
                    const headline = deliverables()?.headline.trim() ?? "";
                    return headline && headline !== title
                      ? headline
                      : fallbackSummary && fallbackSummary !== title
                        ? fallbackSummary
                        : null;
                  };

                  return (
                    <View
                      style={{
                        minWidth: 0,
                        gap: 12,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        padding: 16,
                      }}
                    >
                      <View style={{ gap: 6, minWidth: 0 }}>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                          <Text style={{ fontSize: 12, color: colors.faint }}>{item().ticketId}</Text>
                          <If when={!!projectLabel()}>
                            <Text style={{ fontSize: 12, color: colors.faint, numberOfLines: 1, flexShrink: 1 }}>
                              {projectLabel()}
                            </Text>
                          </If>
                        </View>
                        <Press group hoverStyle={{}} onPress={() => openTicket(item().ticketId)} accessibilityLabel={t("actionCenterOpenTicket")}>
                          <Text class="group-hover:underline" style={{ fontSize: 14, lineHeight: 20, fontWeight: "500", color: colors.text }}>
                            {item().title}
                          </Text>
                        </Press>
                        <If when={!!summary()}>
                          <Text style={{ fontSize: 13, lineHeight: 20, color: colors.muted, numberOfLines: 2 }}>
                            {summary()!}
                          </Text>
                        </If>
                        <If when={item().repositories.length > 0 || item().hasMergeError}>
                          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                            <Each of={item().repositories} key={r => r.repositoryId}>
                              {repo => (
                                <If
                                  when={isHttpUrl(repo().prUrl)}
                                  else={
                                    <View
                                      style={{
                                        height: 20,
                                        paddingHorizontal: 6,
                                        borderRadius: 6,
                                        backgroundColor: colors.well,
                                        flexDirection: "row",
                                        alignItems: "center",
                                        gap: 4,
                                      }}
                                    >
                                      <GitBranchIcon width={12} height={12} color={colors.faint} style={{ flexShrink: 0 }} />
                                      <Text style={{ fontSize: 11, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                                        {repo().repositoryName}
                                      </Text>
                                    </View>
                                  }
                                >
                                  <CompactPrChip repo={repo()} />
                                </If>
                              )}
                            </Each>
                            <If when={!!item().hasMergeError}>
                              <Tag tone="danger">{t("ticketBoardMergeErrorBadge")}</Tag>
                            </If>
                          </View>
                        </If>
                      </View>

                      <If when={!!deliverables()}>
                        <View style={{ gap: 10, minWidth: 0 }}>
                          <If when={previewRadar().length > 0 || changedModuleCount() > 0}>
                            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                              <Each of={previewRadar()} key={dim => `${dim.key}:${dim.label}`}>
                                {dim => (
                                  <Tag tone={RADAR_PREVIEW_META[dim().status].tone}>
                                    {`${dim().label} · ${t(RADAR_PREVIEW_META[dim().status].label)}`}
                                  </Tag>
                                )}
                              </Each>
                              <If when={changedModuleCount() > 0}>
                                <Tag tone="neutral">
                                  {t("actionCenterChangedModulesCount", { count: changedModuleCount() })}
                                </Tag>
                              </If>
                            </View>
                          </If>

                          <If when={previewMetrics().length > 0}>
                            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                              <Each of={previewMetrics()} key={m => m.label}>
                                {metric => (
                                  <View
                                    style={{
                                      height: 20,
                                      paddingHorizontal: 6,
                                      borderRadius: 6,
                                      backgroundColor: colors.well,
                                      flexDirection: "row",
                                      alignItems: "center",
                                      gap: 4,
                                    }}
                                  >
                                    <Text style={{ fontSize: 11, color: colors.muted, numberOfLines: 1 }}>
                                      {`${metric().label}:`}
                                    </Text>
                                    <Text style={{ fontSize: 11, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
                                      {metric().value}
                                    </Text>
                                    <If when={!!metric().delta}>
                                      <Text style={{ fontSize: 11, color: metricDeltaColor(metric().tone), fontVariant: ["tabular-nums"] }}>
                                        {`(${metric().delta})`}
                                      </Text>
                                    </If>
                                  </View>
                                )}
                              </Each>
                            </View>
                          </If>

                          <If when={previewThumbnails().length > 0}>
                            <Scroll horizontal contentStyle={{ flexDirection: "row", gap: 8 }}>
                              <Each of={previewThumbnails()} key={thumb => thumb.url}>
                                {(thumb, idx) => (
                                  <PreviewThumb
                                    thumb={thumb()}
                                    onPress={() => gallery.set({ images: previewThumbnails(), index: idx() })}
                                  />
                                )}
                              </Each>
                            </Scroll>
                          </If>
                        </View>
                      </If>

                      <If when={!!feedback()}>
                        <View
                          style={{
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: smTint("red", 0.4),
                            backgroundColor: smTint("red", 0.08),
                            paddingHorizontal: 12,
                            paddingVertical: 8,
                          }}
                        >
                          <Text style={{ fontSize: 12, color: smColor("red") }}>{feedback()!}</Text>
                        </View>
                      </If>

                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
                        <Button
                          size="small"
                          variant="secondary"
                          disabled={finish.isPending}
                          busy={busy()}
                          label={
                            hasMergeableRepos()
                              ? t(busy() ? "actionCenterQuickMerging" : "actionCenterQuickMerge")
                              : t(busy() ? "actionCenterQuickAccepting" : "actionCenterQuickAccept")
                          }
                          onPress={() => finish.mutate({ ticketId: item().ticketId, updatedAt: item().updatedAt, merge: hasMergeableRepos() })}
                        />
                        <Button
                          size="small"
                          variant="primary"
                          label={t("actionCenterViewResult")}
                          onPress={() => openResult(item().ticketId)}
                        />
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </If>
      </View>

      <Modal
        open={Boolean(imagePreview())}
        onClose={() => gallery.set(null)}
        title={imagePreview()?.title ?? ""}
        closeLabel={t("resultPageCloseLightbox")}
        width={920}
        footer={
          <If when={!!gallery()}>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
              <If when={gallery()!.images.length > 1}>
                <View style={{ marginRight: "auto", flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Button
                    size="small"
                    variant="ghost"
                    disabled={gallery()!.index === 0}
                    label={t("previewPreviousImage")}
                    onPress={() => stepImage(-1)}
                  />
                  <Text style={{ fontSize: 12, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                    {`${gallery()!.index + 1} / ${gallery()!.images.length}`}
                  </Text>
                  <Button
                    size="small"
                    variant="ghost"
                    disabled={gallery()!.index === gallery()!.images.length - 1}
                    label={t("previewNextImage")}
                    onPress={() => stepImage(1)}
                  />
                </View>
              </If>
              <Button
                size="small"
                variant="secondary"
                label={t("resultPageCloseLightbox")}
                onPress={() => gallery.set(null)}
              />
            </View>
          </If>
        }
      >
        <If when={!!imagePreview()}>
          <GalleryImage url={imagePreview()!.url} title={imagePreview()!.title} />
        </If>
      </Modal>
    </View>
  );
}
