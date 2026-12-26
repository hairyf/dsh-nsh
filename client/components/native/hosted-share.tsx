import { cleanup, Clipboard, computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Button, inputLook, terminal } from "../gallery-ui/index";
import type { DshStore } from "../../shared/app-store";
import type { HostedLink, HostedPreview, HostedReview, HostedTtl } from "../../shared/contracts/hosted-share";
import { linkExpired, previewText, publishConsent } from "../../shared/hosted-share";
import { modalEscape } from "./modal-escape";

const lifetimes: HostedTtl[] = ["7d", "30d", "forever"];

export function HostedShare(props: { store: DshStore; onClose: () => void }) {
  const t = (en: string, zh: string) => props.store.settings().lang === "zh-CN" ? zh : en;
  const ttl = signal<HostedTtl>("30d");
  const url = signal("");
  const review = signal<HostedReview | null>(null);
  const preview = signal<HostedPreview | null>(null);
  const page = signal(0);
  const links = signal<HostedLink[]>([]);
  const busy = signal(false);
  const status = signal("");
  const pending = signal("");
  const now = signal(Date.now());
  const disabled = computed(() => busy() || !!pending());
  const session = () => props.store.activeSessionId();
  const duration = (value: HostedTtl) => value === "7d" ? t("7 days", "7 天") : value === "30d" ? t("30 days", "30 天") : t("Forever", "永久");
  let mounted = true;
  let timer: number | undefined;
  const clock = setInterval(() => now.set(Date.now()), 30000);
  cleanup(() => { mounted = false; clearTimeout(timer); clearInterval(clock); });

  function reset() {
    review.set(null);
    preview.set(null);
    page.set(0);
  }
  function undo() {
    clearTimeout(timer);
    pending.set("");
    status.set(t("Revocation cancelled", "已取消撤销"));
  }
  function close() {
    if (pending()) return undo();
    if (preview()) return reset();
    props.onClose();
  }
  modalEscape(() => true, close);

  async function run(work: () => Promise<void>) {
    if (!mounted || disabled()) return;
    busy.set(true);
    status.set("");
    try { await work(); }
    catch (error) { if (mounted) status.set(error instanceof Error ? error.message : String(error)); }
    finally { if (mounted) busy.set(false); }
  }
  async function refresh(clear = false) {
    const next = await props.store.requestAsync<HostedLink[]>(clear ? "share/hostedClearExpired" : "share/hostedLinks");
    if (mounted) { links.set(next); now.set(Date.now()); }
  }
  void run(() => refresh());

  function prepare() {
    const sessionId = session();
    if (!sessionId) return;
    void run(async () => {
      const data = await props.store.requestAsync<HostedReview>("share/hostedReview", { sessionId, ttl: ttl() });
      if (!mounted || sessionId !== session()) return;
      review.set(data);
      preview.set(data.preview);
    });
  }
  function publish() {
    const params = publishConsent(review(), session(), ttl(), true);
    if (!params) return;
    void run(async () => {
      reset();
      const link = await props.store.requestAsync<HostedLink>("share/hostedPublish", params);
      if (!mounted) return;
      links.set([link, ...links()]);
      status.set(t("Published. Copy the link below.", "已发布，可在下方复制链接。"));
    });
  }
  function download() {
    void run(async () => {
      const result = await props.store.requestAsync<HostedPreview>("share/hostedDownload", { url: url().trim() });
      if (!mounted) return;
      url.set("");
      preview.set(result);
    });
  }
  function copy(id: string) {
    void run(async () => {
      const result = await props.store.requestAsync<{ url: string }>("share/hostedCopy", { id });
      if (!mounted) return;
      const copied = await Clipboard.writeText(result.url);
      if (mounted) status.set(copied === "failed" ? t("Copy failed", "复制失败") : t("Link copied", "链接已复制"));
    });
  }
  function revoke(id: string) {
    if (disabled()) return;
    status.set("");
    pending.set(id);
    timer = setTimeout(() => {
      if (!mounted || pending() !== id) return;
      pending.set("");
      void run(async () => {
        await props.store.requestAsync("share/hostedRevoke", { id, confirmed: true });
        if (!mounted) return;
        links.set(links().filter(link => link.id !== id));
        status.set(t("Link revoked", "链接已撤销"));
      });
    }, 4000);
  }
  const perPage = 20;
  const entries = computed(() => preview()?.entries.slice(page() * perPage, (page() + 1) * perPage) ?? []);
  const pages = computed(() => Math.ceil((preview()?.entries.length ?? 0) / perPage));
  const expired = (link: HostedLink) => linkExpired(link, now());
  return <View testID="hosted-share" class={terminal ? "flex-1 px-1" : "flex-1 gap-3 p-3"}>
    <View class="flex-row items-center gap-2">
      <Text class="flex-1 font-semibold text-foreground">{t("Hosted links", "托管分享")}</Text>
      <Button variant="ghost" label={preview() ? t("Back", "返回") : pending() ? t("Undo", "取消撤销") : t("Close", "关闭")} onPress={close} />
    </View>
    <If when={busy() || status()}><Text class="text-muted-foreground">{busy() ? t("Working…", "处理中…") : status()}</Text></If>
    <If when={pending()}><Text class="text-foreground">{`${pending()} · ${t("Revoking in 4 seconds", "4 秒后撤销")}`}</Text></If>
    <Scroll class="flex-1">
      <If when={!preview()}>
        <View class="gap-2">
          <Text class="text-muted-foreground">{t("Review this chat locally before uploading. Only user and assistant text is shared.", "先在本地核对当前会话，仅分享用户和助手正文。")}</Text>
          <View class="flex-row flex-wrap gap-1">
            <Each of={lifetimes} key={v => v}>{v => <Button size="small" variant="secondary" selected={ttl() === v()} label={duration(v())} disabled={disabled()} onPress={() => ttl.set(v())} />}</Each>
          </View>
          <Button label={t("Review before publishing", "预览待发布内容")} disabled={!session() || disabled()} onPress={prepare} />
          <Input {...inputLook()} value={url()} placeholder="https://go.chimneys.ai/c/…#k=…" autoComplete="off" readonly={disabled()} onChange={({ value }) => url.set(value)} />
          <Button variant="secondary" label={t("Download and preview", "下载并预览")} disabled={!url().trim() || disabled()} onPress={download} />
          <View class="flex-row flex-wrap gap-1">
            <Button variant="ghost" label={t("Refresh my links", "刷新我的链接")} disabled={disabled()} onPress={() => void run(() => refresh())} />
            <If when={links().some(expired)}><Button variant="ghost" label={t("Clear expired", "清理过期记录")} disabled={disabled()} onPress={() => void run(() => refresh(true))} /></If>
          </View>
          <Each of={links()} key={link => link.id}>{link => <View class="gap-1">
            <Text class="text-foreground">{`${link().id} · ${duration(link().ttl)} · ${new Date(link().createdAt).toLocaleString()}`}</Text>
            <If when={link().expiresAt !== null}><Text class="text-muted-foreground">{`${expired(link()) ? t("Expired", "已过期") : t("Expires", "到期")} · ${new Date(link().expiresAt ?? 0).toLocaleString()}`}</Text></If>
            <If when={!expired(link())}><View class="flex-row gap-1">
              <Button size="small" variant="secondary" label={t("Copy link", "复制链接")} disabled={disabled()} onPress={() => copy(link().id)} />
              <Button size="small" variant="ghost" label={t("Revoke", "撤销分享")} disabled={disabled()} onPress={() => revoke(link().id)} />
            </View></If>
          </View>}</Each>
        </View>
      </If>
      <If when={preview()}>
        <View class="gap-2" selectable>
          <Text class="font-semibold text-foreground">{previewText(preview()?.title ?? "")}</Text>
          <Each of={entries()} key="index">{entry => <View>
            <Text class="text-muted-foreground">{entry().type === "user" ? t("User", "用户") : t("Assistant", "助手")}</Text>
            <Text class="text-foreground">{previewText(entry().text)}</Text>
          </View>}</Each>
          <If when={pages() > 1}><View class="flex-row items-center gap-1">
            <Button variant="ghost" label={t("Previous", "上一页")} disabled={!page()} onPress={() => page.set(page() - 1)} />
            <Text>{`${page() + 1}/${pages()}`}</Text>
            <Button variant="ghost" label={t("Next", "下一页")} disabled={page() + 1 >= pages()} onPress={() => page.set(page() + 1)} />
          </View></If>
          <If when={review()}>
            <Text class="text-foreground">{t("Check for secrets. All pages will be encrypted and uploaded to go.chimneys.ai. Anyone with the full link can read them.", "请检查是否仍有敏感信息。所有页面将加密上传至 go.chimneys.ai，任何持有完整链接的人均可阅读。")}</Text>
            <Button label={`${t("Authorize and publish", "授权并发布")} · ${duration(ttl())}`} disabled={disabled() || review()?.sessionId !== session() || page() + 1 !== pages()} onPress={publish} />
          </If>
        </View>
      </If>
    </Scroll>
  </View>;
}
