// Adapted from DS Bot a6b1ddc announcement-dialog.js and release-notes-dialog.js (Apache-2.0).
import {
  computed,
  effect,
  lifecycle,
  openUrl,
  Scroll,
  signal,
  Text,
  View,
  type JSX,
} from "nsh";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselPagination,
  CarouselPaginationItem,
} from "nsh/base";
import { Tool } from "../../../../../client/app/features/sessions/controls";
import { Actions, Note } from "../../../../../client/app/pages/layout";
import { Dialog } from "../../../../../client/components/native/dialog";
import { modalEscape } from "../../../../../client/components/native/modal-escape";
import { viewport } from "../../../../../client/components/native/zoom";
import {
  backdrop,
  Badge,
  Button,
  Card,
  CarouselDot,
  carouselDotItemLook,
  carouselPaginationLook,
  dialogCard,
  dialogTitle,
  dialogText,
  IconTile,
  Segmented,
} from "../../../../../client/components/gallery-ui";
import { localized, type Announcement } from "../../shared/news/announcements";
import { releaseFor } from "../../shared/news/releases";
import { DsBotIcon } from "../avatar/avatar";
import type { DshStore } from "../../../../../client/shared/app-store";
import type { Translate } from "../contracts";
import type { News } from "./state";

const releasesUrl = "https://github.com/Fei-Craft/DS-Bot/releases";
type DialogProps = { t: Translate; close: () => void };
function NewsDialog(
  p: DialogProps & {
    id: string;
    title: string;
    date?: string;
    severity?: Announcement["severity"];
    children: JSX.Element;
    footer: JSX.Element;
    error?: boolean;
  },
) {
  modalEscape(() => true, p.close);
  return (
    <Dialog
      open
      animation="fade"
      accessibilityLabel={p.title}
      onOpenChange={({ open }) => {
        if (!open) p.close();
      }}
      backdropStyle={backdrop()}
      style={{
        margin: "auto",
        width: 460,
        maxWidth: "92%",
        maxHeight: Math.min(p.id === "bot-release-dialog" ? 760 : 640, viewport().height - 48),
      }}
    >
      <View testID={p.id} style={{ ...dialogCard(), maxHeight: "100%" }}>
        <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
          <DsBotIcon size={36} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={dialogTitle()}>{p.title}</Text>
            <If when={!!p.date || p.severity === "critical" || p.severity === "warning"}>
              <Actions>
                <If when={p.severity === "critical"}>
                  <Badge tone="danger" label={p.t("紧急", "Critical")} />
                </If>
                <If when={p.severity === "warning"}>
                  <Badge tone="warn" label={p.t("重要", "Important")} />
                </If>
                <If when={p.date}>
                  <Note text={p.date!} />
                </If>
              </Actions>
            </If>
          </View>
          <Tool
            name="close"
            testID="bot-news-close"
            label={p.t("关闭", "Close")}
            onPress={p.close}
          />
        </View>
        <Scroll
          testID="bot-news-body"
          smoothWheel
          bounces={false}
          style={{ flexShrink: 1, minHeight: 0 }}
          contentStyle={{ gap: 12 }}
        >
          {p.children}
        </Scroll>
        <If when={p.error}>
          <Note error text={p.t("无法打开链接", "Could not open link")} />
        </If>
        {p.footer}
      </View>
    </Dialog>
  );
}
function Items(p: { items: string[] }) {
  return (
    <Each of={p.items}>
      {(item) => (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Text style={dialogText()}>•</Text>
          <View style={{ flex: 1 }}>
            <Text style={dialogText()}>{item()}</Text>
          </View>
        </View>
      )}
    </Each>
  );
}
function useLink() {
  const failed = signal(false);
  async function open(href: string) {
    failed.set(false);
    const result = await openUrl(href).catch(() => null);
    failed.set(!result?.opened);
  }
  return { failed, open };
}

export function Announcements(
  p: DialogProps & { news: News; locale: string; auto?: Announcement[] },
) {
  const { news, t } = p;
  const link = useLink();
  const rows = () => p.auto ?? news.notices();
  const index = signal(0);
  const at = () => Math.min(index(), Math.max(0, rows().length - 1));
  const current = computed(() => rows()[at()]);
  const block = computed(() => (current() ? localized(current(), p.locale) : undefined));
  const visited = new Set<string>();
  effect(() => {
    if (current() && lifecycle() === "active") visited.add(current().id);
  });
  const next = () => at() + 1 < rows().length;
  function close() {
    const ids = p.auto ? [...visited] : [];
    p.close();
    if (ids.length) void news.dismiss(ids);
  }
  function move(offset: number) {
    link.failed.set(false);
    index.set(at() + offset);
  }
  return (
    <NewsDialog
      id="bot-announcement-dialog"
      t={t}
      title={block()?.title ?? t("官方公告", "Announcements")}
      date={current()?.publishedAt}
      severity={current()?.severity}
      close={close}
      error={link.failed()}
      footer={
        <Actions>
          <If when={rows().length > 1}>
            <Actions>
              <Tool
                name="back"
                testID="bot-news-prev"
                label={t("上一条公告", "Previous announcement")}
                disabled={at() === 0}
                onPress={() => move(-1)}
              />
              <Note text={at() + 1 + " / " + rows().length} />
              <Tool
                name="chevron"
                testID="bot-news-next"
                label={t("下一条公告", "Next announcement")}
                disabled={!next()}
                onPress={() => move(1)}
              />
            </Actions>
          </If>
          <If when={!p.auto && news.enabled() && !news.locked()}>
            <Button
              testID="bot-news-refresh"
              label={t("立即检查", "Check now")}
              variant="secondary"
              busy={news.busy()}
              onPress={() => void news.refresh(true)}
            />
          </If>
          <View style={{ flex: 1 }} />
          <Button
            testID="bot-news-done"
            label={p.auto && next() ? t("下一条", "Next") : t("知道了", "Got it")}
            onPress={() => (p.auto && next() ? move(1) : close())}
          />
        </Actions>
      }
    >
      <If
        when={!!block()}
        else={
          <Note
            text={
              !news.enabled()
                ? t("已关闭官方公告", "Official notices are turned off.")
                : news.busy()
                  ? t("正在检查…", "Checking…")
                  : t("暂无公告", "No active announcements right now.")
            }
          />
        }
      >
        <Each
          of={
            block()
              ?.body.split(/\n{2,}/)
              .filter(Boolean) ?? []
          }
        >
          {(text) => <Text style={dialogText()}>{text()}</Text>}
        </Each>
        <Items items={block()?.items ?? []} />
        <If when={block()?.footer}>
          <Note text={block()!.footer} />
        </If>
        <If when={block()?.action}>
          <Actions>
            <Button
              variant="secondary"
              icon="external"
              label={block()!.action!.label}
              onPress={() => void link.open(block()!.action!.url)}
            />
          </Actions>
        </If>
      </If>
      <If when={news.failed()}>
        <Note
          error
          text={t("公告刷新失败，请重试。", "Could not refresh announcements. Try again.")}
        />
      </If>
    </NewsDialog>
  );
}

export interface NewsLinks {
  store?: DshStore;
  openPlugins?: () => void;
  openSettings?: () => void;
}
function Highlights(p: DialogProps & NewsLinks & { open: (url: string) => void }) {
  const { t } = p;
  const slide = signal(0);
  const cards = [
    {
      icon: "controls",
      title: t("自然语言设置", "Settings in your own words"),
      summary: t(
        "输入想修改的内容，确认建议后再应用。",
        "Describe the change and review the suggestions before applying them.",
      ),
      label: t("打开设置", "Open settings"),
      action: p.openSettings,
    },
    {
      icon: "puzzle",
      title: t("扩展中心", "Extensions"),
      summary: t("在同一页查找插件和连接器。", "Find plugins and connectors in the same place."),
      label: t("打开插件页", "Open plugins"),
      action: p.openPlugins,
    },
    {
      icon: "spark",
      title: t("Alpha 抢先版", "Alpha preview"),
      summary: t(
        "查看 DS Bot 的预览版本和最新功能。",
        "Explore DS Bot preview releases and new features.",
      ),
      label: t("查看版本", "View releases"),
      action: () => p.open(releasesUrl),
    },
  ] as const;
  const available = cards.filter((card) => card.action);
  const height = () => (viewport().width < 420 ? 214 : 178);
  return (
    <Card style={{ flexShrink: 0 }}>
      <Carousel
        index={slide()}
        onChange={(e) => slide.set(e.index)}
        accessibilityLabel={t("功能亮点", "Feature highlights")}
        style={{ gap: 8, flexShrink: 0 }}
      >
        <CarouselContent style={{ height: height(), flexShrink: 0 }}>
          <Each of={available} key={(card) => card.icon}>
            {(card) => (
              <CarouselItem
                accessibilityLabel={card().title}
                style={{ width: "100%", height: height(), flexShrink: 0 }}
              >
                <View class="w-full h-full items-center justify-center gap-2">
                  <If when={card().icon === "controls" && !!p.store?.settings?.().colorScheme}>
                    <View class="w-full">
                      <Segmented
                        fill
                        options={
                          [
                            { value: "system", label: t("跟随系统", "System") },
                            { value: "light", label: t("浅色", "Light") },
                            { value: "dark", label: t("深色", "Dark") },
                          ] as const
                        }
                        value={p.store!.settings().colorScheme}
                        onChange={(colorScheme) => p.store!.updateSettings({ colorScheme })}
                      />
                    </View>
                  </If>
                  <If when={card().icon === "controls" && !p.store?.settings?.().colorScheme}>
                    <IconTile name="controls" size={36} />
                  </If>
                  <If when={card().icon === "puzzle"}>
                    <View class="flex-row items-center gap-3">
                      <IconTile name="puzzle" size={36} />
                      <IconTile name="spark" size={36} />
                      <IconTile name="link" size={36} />
                    </View>
                  </If>
                  <If when={card().icon === "spark"}>
                    <View class="flex-row items-center gap-2">
                      <DsBotIcon size={36} />
                      <Badge tone="info" label="Alpha" />
                    </View>
                  </If>
                  <Text class="text-base font-semibold text-foreground text-center">
                    {card().title}
                  </Text>
                  <Text class="text-sm text-muted-foreground text-center">{card().summary}</Text>
                  <Button
                    testID={"bot-news-feature-" + card().icon}
                    size="small"
                    variant="secondary"
                    label={card().label}
                    onPress={() => {
                      if (card().icon !== "spark") p.close();
                      card().action?.();
                    }}
                  />
                </View>
              </CarouselItem>
            )}
          </Each>
        </CarouselContent>
        <If when={available.length > 1}>
          <View
            style={{
              flexDirection: "row",
              justifyContent: "center",
              gap: 10,
              alignItems: "center",
            }}
          >
            <Tool
              name="back"
              label={t("上一个亮点", "Previous feature")}
              disabled={slide() === 0}
              onPress={() => slide.set(slide() - 1)}
            />
            <CarouselPagination
              {...carouselPaginationLook()}
              accessibilityLabel={t("功能亮点", "Feature highlights")}
            >
              <Each of={available}>
                {(card, i) => (
                  <CarouselPaginationItem
                    index={i()}
                    accessibilityLabel={card().title}
                    {...carouselDotItemLook()}
                  >
                    <CarouselDot selected={i() === slide()} />
                  </CarouselPaginationItem>
                )}
              </Each>
            </CarouselPagination>
            <Tool
              name="chevron"
              testID="bot-news-feature-next"
              label={t("下一个亮点", "Next feature")}
              disabled={slide() === available.length - 1}
              onPress={() => slide.set(slide() + 1)}
            />
          </View>
        </If>
      </Carousel>
    </Card>
  );
}
export function ReleaseNotes(p: DialogProps & NewsLinks & { version: string }) {
  const { t } = p;
  const link = useLink();
  const release = releaseFor(p.version);
  const notes = () => release?.notes[t("zh", "en") === "zh" ? "zh" : "en"];
  return (
    <NewsDialog
      id="bot-release-dialog"
      t={t}
      title={t("DS Bot v" + p.version + " 更新介绍", "What's new in DS Bot v" + p.version)}
      date={release?.date}
      close={p.close}
      error={link.failed()}
      footer={
        <Actions>
          <Button
            testID="bot-news-changelog"
            icon="external"
            label={t("完整更新记录", "Full changelog")}
            variant="ghost"
            onPress={() => void link.open(releasesUrl)}
          />
          <View style={{ flex: 1 }} />
          <Button testID="bot-news-done" label={t("知道了", "Got it")} onPress={p.close} />
        </Actions>
      }
    >
      <If
        when={!!release}
        else={
          <Note
            text={t(
              "可前往 DS Bot 发布页查看此版本。",
              "See this version on the DS Bot releases page.",
            )}
          />
        }
      >
        <If when={release?.version === "0.5.0"}>
          <Highlights {...p} open={link.open} />
        </If>
        <Text style={dialogText()}>{notes()?.intro}</Text>
        <Items items={notes()?.items ?? []} />
        <If when={notes()?.outro}>{(outro) => <Note text={outro()} />}</If>
      </If>
    </NewsDialog>
  );
}
