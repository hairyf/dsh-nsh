import { computed, effect, lifecycle, signal, untracked } from "nsh";
import { Flag } from "../../../../../client/app/features/providers/controls";
import {
  Actions,
  Note,
  Page,
  SettingsRow,
  translator,
} from "../../../../../client/app/pages/layout";
import { Button, Card } from "../../../../../client/components/gallery-ui";
import { modalOpen } from "../../../../../client/components/native/modal-escape";
import type { PluginSettingsPageProps, PluginSettingsSection } from "@dsh-nsh/extensions";
import type { DshStore } from "../../../../../client/shared/app-store";
import type { Team } from "../../shared/api";
import type { Announcement } from "../../shared/news/announcements";
import type { Translate } from "../contracts";
import { Announcements, ReleaseNotes, type NewsLinks } from "./dialogs";
import { releasePending, useNews } from "./state";

export function BotNews(
  p: NewsLinks & { store: DshStore; team: Team; scope: string; t: Translate; suspended?: boolean },
) {
  if (!p.store.deviceScope || !p.store.management) return null;
  const news = useNews(p.store, p.scope, () => p.team);
  const available = computed(
    () => lifecycle() === "active" && !p.suspended && !p.store.overlay?.(),
  );
  const queue = signal<Announcement[]>([]);
  const settled = signal("");
  const hostPending = computed(() => releasePending(p.team));
  const avoided = new Set<string>();
  effect(() => {
    const current = news.version();
    const pending = hostPending();
    if (!available() || !current || (news.local ? news.readOnly() : !news.ready())) return;
    if (settled() === current) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function run() {
      if (modalOpen()) {
        timer = setTimeout(run, 250);
        return;
      }
      void news.claimRelease(current, pending).finally(() => {
        if (active) settled.set(current);
      });
    }
    untracked(run);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });
  effect(() => {
    if (!news.enabled() || news.locked()) {
      untracked(() => queue.set([]));
      return;
    }
    if (
      !available() ||
      !news.ready() ||
      !news.version() ||
      settled() !== news.version() ||
      news.pendingRelease() ||
      (news.local && news.readOnly())
    )
      return;
    const current = queue();
    const entries = news.pending().filter((item) => !avoided.has(item.id));
    if (current.length) {
      const active = new Map(news.notices().map((item) => [item.id, item]));
      const next = current.map((item) => active.get(item.id)).filter((item) => !!item);
      if (!entries.some((item) => current.some((row) => row.id === item.id)))
        untracked(() => queue.set([]));
      else if (next.length !== current.length || next.some((item, i) => item !== current[i]))
        untracked(() => queue.set(next));
      return;
    }
    if (!entries.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function present() {
      if (modalOpen()) {
        timer = setTimeout(present, 250);
        return;
      }
      queue.set(entries);
    }
    untracked(present);
    return () => clearTimeout(timer);
  });
  function closeAnnouncements() {
    for (const item of queue()) avoided.add(item.id);
    queue.set([]);
  }
  return (
    <If when={available()}>
      <If when={!!news.pendingRelease()}>
        <ReleaseNotes
          store={p.store}
          version={news.pendingRelease()}
          openPlugins={p.openPlugins}
          openSettings={p.openSettings}
          t={p.t}
          close={() => news.pendingRelease.set("")}
        />
      </If>
      <If when={!!queue().length && !news.pendingRelease()}>
        <Announcements
          news={news}
          auto={queue()}
          locale={p.store.settings().lang}
          t={p.t}
          close={closeAnnouncements}
        />
      </If>
    </If>
  );
}

function NewsSettings(p: PluginSettingsPageProps) {
  const news = useNews(p.store, p.store.deviceScope());
  const t = translator(p.store);
  const dialog = signal<"notices" | "release" | undefined>();
  const close = () => dialog.set(undefined);
  const title = t("公告与更新", "Announcements and updates");
  return (
    <Page id="bot-news" compact={p.compact} title={title}>
      <Card flush>
        <SettingsRow
          first
          inline
          label={t("接收官方公告", "Receive official announcements")}
          detail={
            news.locked()
              ? t("公告已由宿主配置关闭。", "Announcements are disabled by the host.")
              : undefined
          }
        >
          <Flag
            hideLabel
            label={t("接收官方公告", "Receive official announcements")}
            value={news.enabled()}
            disabled={
              !news.ready() || news.busy() || news.locked() || (news.local && news.readOnly())
            }
            change={(value) => void news.setEnabled(value)}
          />
        </SettingsRow>
        <SettingsRow inline label={t("官方公告", "Announcements")}>
          <Button
            testID="bot-news-open"
            label={t("查看公告", "View notices")}
            variant="secondary"
            disabled={!news.ready()}
            onPress={() => {
              dialog.set("notices");
              void news.refresh(false);
            }}
          />
        </SettingsRow>
        <SettingsRow
          inline
          label={t("版本更新介绍", "What's new")}
          detail={news.version() ? "DS Bot v" + news.version() : undefined}
        >
          <Button
            testID="bot-release-open"
            label={t("查看更新", "View updates")}
            variant="secondary"
            disabled={!news.version()}
            onPress={() => dialog.set("release")}
          />
        </SettingsRow>
      </Card>
      <If when={news.failed()}>
        <Actions>
          <Note
            error
            text={t("未能同步公告与更新。", "Could not sync announcements and updates.")}
          />
          <Button
            testID="bot-news-retry"
            label={t("重试", "Retry")}
            variant="secondary"
            onPress={() => void news.load()}
          />
        </Actions>
      </If>
      <If when={dialog() === "notices"}>
        <Announcements t={t} news={news} locale={p.store.settings().lang} close={close} />
      </If>
      <If when={dialog() === "release"}>
        <ReleaseNotes
          store={p.store}
          t={t}
          version={news.version()}
          close={close}
          openSettings={() => p.select("intent")}
          openPlugins={p.navigate ? () => p.navigate?.("plugins") : undefined}
        />
      </If>
    </Page>
  );
}
export function newsSettings(t: Translate): PluginSettingsSection[] {
  return [
    {
      id: "news",
      icon: "bell",
      title: t("公告与更新", "Announcements and updates"),
      detail: t("DS Bot 官方公告和版本介绍", "Official DS Bot announcements and release notes"),
      keywords: "公告 版本 更新 announcements release notes",
      render: NewsSettings,
    },
  ];
}
