import { Slot } from "../../inject/slots";
import { Button as BaseButton } from "nsh/base";
import { BackHandler } from "nsh/mobile";
import { cancelModal, modalEscape, modalOpen } from "../../components/native/modal-escape";
import { platform, cleanup, computed, effect, untracked, Scroll, signal, Text, View } from "nsh";
import { Badge, Button, colors, Press } from "../../components/gallery-ui/index";
import { showAppNotice } from "../ui/notice-toast";
import { presets } from "../../shared/provider-directory";
import {
  providerDirectory,
  providerOwner,
  registeredProviders,
  syncProviderOwners,
  type DirectoryProvider,
} from "../../inject/providers";
import { chatModel, type Provider, type ProviderSnapshot } from "../../shared/providers";
import type { RpcResult } from "../../shared/contracts/rpc";
import { Flag, row, Search } from "../features/providers/controls";
import { ProviderIcon } from "../features/providers/brand";
import { ProviderDetail } from "../features/providers/detail";
import { AddProviderDialog } from "../features/providers/add-dialog";
import { pageTop, Actions, Note, type PageProps, translator } from "./layout";

import { accountProviderId, isOAuth } from "../../shared/provider-auth";
import { createProviderAuth, StatusChip } from "../features/providers/auth";
import { AccountDialog } from "../features/sessions/account-footer";
import type { RuntimeSetup } from "./runtime-setup";

export function Providers(
  p: PageProps & {
    onReturn?: () => void;
    initialProvider?: string;
    originTitle?: string;
    leaveDetail?: () => void;
    bindProviderBack?: (handler: () => void) => () => void;
    setup?: RuntimeSetup;
  },
) {
  const s = p.store,
    t = translator(s);
  const subtitle = () => (
    <Note text={t("管理模型提供商与模型配置", "Manage providers and model settings")} />
  );
  const width = signal(0),
    narrow = () => (width() ? width() < 620 : p.compact);
  const snapshot = signal<ProviderSnapshot | null>(null),
    error = signal(false);
  const query = signal("");
  const selected = signal(p.initialProvider ?? "");
  const busy = signal(false);
  const dirty = signal(false), pending = signal(false), adding = signal(false);
  const retryRowFromFailedSave = signal<Provider | undefined>(undefined);
  const draftOwner = p.setup ? s.deviceScope() : undefined;
  const localDraft = () => !!p.setup && draftOwner === s.deviceScope() && !s.runtime().safeMode;
  const drafting = () => localDraft() && (!snapshot() || !!p.setup?.configuring());
  effect(() => {
    const keep = dirty() || adding() || busy();
    untracked(() => p.setup?.dirty.set(keep));
  });
  cleanup(() => p.setup?.dirty.set(false));
  const ready = () => !!snapshot() && !error() && !!host();
  const host = computed(() => {
    const runtime = s.runtime();
    if (!runtime.connected || s.starting()) return "";
    return JSON.stringify([s.deviceScope?.(), runtime.profile, runtime.dshPid, runtime.dshUrl]);
  });
  const auth = createProviderAuth(s, ready);
  effect(() => {
    for (const { id, source } of registeredProviders.entries(s)) {
      if (id !== accountProviderId && !auth.route(id)) continue;
      const linked = auth.signedIn(id);
      untracked(() => source.syncAccount(linked));
    }
  });
  const items = computed(() => providerDirectory(s, snapshot()?.providers ?? [], auth.route));
  const registered = (id: string) => registeredProviders.entries(s).some((item) => item.id === id);
  const detailId = () => (items().some((item) => item.id === selected()) ? selected() : "");
  const description = (item: DirectoryProvider) => {
    const preset = item.extension ? undefined : presets.get(item.id);
    return item.description || t(preset?.description || "暂无描述", preset?.descriptionEn || "No description");
  };
  const groups = computed(() => {
    const q = query().trim().toLowerCase();
    const list = items().filter(item => `${item.displayName ?? ""} ${item.id} ${description(item)}`.toLowerCase().includes(q));
    return [
      { title: t("已启用提供商", "Enabled providers"), rows: list.filter((item) => item.enabled) },
      {
        title: t("自定义提供商", "Custom providers"),
        rows: list.filter((item) => !item.enabled && !presets.has(item.id) && !item.extension),
      },
      {
        title: t("未启用提供商", "Disabled providers"),
        rows: list.filter((item) => !item.enabled && (presets.has(item.id) || item.extension)),
      },
    ].filter((g) => g.rows.length);
  });
  const columns = () => Math.max(1, Math.min(3, Math.floor((width() + 12) / 232)));
  const cellWidth = () => Math.max(1, Math.floor((width() + 12) / columns()) - 12);
  let disposed = false, generation = 0;
  let firstDiscoveryKey: ((draft: Provider) => string | undefined) | undefined;
  cleanup(() => {
    disposed = true;
    generation++;
    firstDiscoveryKey = undefined;
  });
  function discover(provider: Provider, apiKey?: string) {
    const takeKey = firstDiscoveryKey;
    firstDiscoveryKey = undefined;
    return s.requestAsync<RpcResult<"providers/discover">>("providers/discover", {
      provider,
      apiKey: apiKey ?? takeKey?.(provider),
    });
  }
  async function load(request = ++generation) {
    firstDiscoveryKey = undefined;
    const connection = host();
    if (!connection) return;
    const current = () => !disposed && request === generation && connection === host();
    try {
      const data = await s.requestAsync<ProviderSnapshot>("providers/list");
      if (current()) {
        if (
          selected() &&
          !presets.has(selected()) &&
          !registered(selected()) &&
          !data.providers.some((item) => item.id === selected())
        )
          back();
        syncProviderOwners(s, data);
        snapshot.set(data);
        error.set(false);
      }
    } catch {
      if (current()) error.set(true);
    }
  }
  effect(() => {
    const connection = host();
    firstDiscoveryKey = undefined;
    untracked(() => {
      // The first local connection belongs to this draft. A retry may change
      // the PID, but an owner or profile change always invalidates the draft.
      if (localDraft() && (dirty() || adding() || busy())) {
        if (connection && !busy()) {
          void load();
          void auth.refresh();
        }
        return;
      }
      generation++;
      busy.set(false);
      dirty.set(false);
      pending.set(false);
      adding.set(false);
      if (selected() && !presets.has(selected()) && !p.initialProvider) back();
      snapshot.set(null); error.set(false); auth.reset();
      if (connection) { void load(); void auth.refresh(); }
    });
  });
  function back() {
    firstDiscoveryKey = undefined;
    dirty.set(false);
    pending.set(false);
    if (p.leaveDetail) p.leaveDetail();
    else selected.set("");
  }
  effect(() => {
    const id = selected();
    if (!id || !registered(id)) return;
    return () => {
      if (!disposed && selected() === id && !registered(id)) back();
    };
  });
  function goBack() {
    if (busy()) return;
    if (pending()) pending.set(false);
    else if (dirty()) pending.set(true);
    else if (selected() || p.leaveDetail) back();
    else p.onReturn?.();
  }
  if (p.initialProvider && p.bindProviderBack) cleanup(p.bindProviderBack(goBack));
  if (p.onReturn) {
    if (platform.os === "android") {
      effect(() => BackHandler.on("press", () => {
        if (modalOpen()) cancelModal(); else goBack();
        return true;
      }));
    } else modalEscape(() => !p.setup?.showing(), goBack);
  }
  async function persist(provider: Provider, apiKey?: string, remove = false) {
    if (busy()) return false;
    if (!ready()) {
      if (!drafting() || !p.setup || remove || isOAuth(provider.id)) return false;
      const setup = p.setup;
      busy.set(true);
      try {
        if (!(await setup.wait()) || disposed || !localDraft() || !host()) return false;
        if (!ready()) {
          await load();
          if (!ready() || disposed || !localDraft()) return false;
          void auth.refresh();
        }
        // A second client may have configured this provider while we waited.
        // Keep the typed key private until the user reviews the current record.
        if (
          snapshot()?.providers.some((item) => item.id === provider.id) ||
          registered(provider.id)
        ) {
          showAppNotice(
            t(
              "提供商已有配置，请核对后重新保存。",
              "Review the existing provider settings and save again.",
            ),
            "",
            "warning",
          );
          return false;
        }
      } finally {
        busy.set(false);
      }
    }
    if (!ready() || disposed) return false;
    firstDiscoveryKey = undefined;
    const connection = host();
    const request = ++generation;
    const current = () => !disposed && request === generation && connection === host();
    busy.set(true);
    try {
      if (isOAuth(provider.id)) {
        if (!(await auth.save(provider)) || !current()) return false;
        await load(request);
        return current();
      }
      const revision = snapshot()!.revision;
      const data = remove ? await s.requestAsync<ProviderSnapshot>("providers/delete", { id: provider.id, revision })
        : await s.requestAsync<ProviderSnapshot>("providers/save", { provider, apiKey, revision });
      if (!current()) return false;
      syncProviderOwners(s, data);
      snapshot.set(data);
      void auth.refresh();
      if (remove) back();
      if (adding()) {
        // With no models, DSH has no active route to resolve the saved key.
        if (apiKey && !provider.models.length) {
          firstDiscoveryKey = (draft) =>
            current() &&
            snapshot() === data &&
            selected() === provider.id &&
            draft.id === provider.id &&
            draft.protocol === provider.protocol &&
            draft.baseURL === provider.baseURL &&
            !draft.models.length
              ? apiKey
              : undefined;
        }
        adding.set(false);
        selected.set(provider.id);
      }
      s.readCatalog(true);
      let message = t("已保存", "Saved");
      if (remove) message = t("已移除提供商配置", "Configuration removed");
      else if (apiKey && !provider.enabled) {
        message = t("密钥已保存，请打开提供商开关。", "Key saved. Enable the provider to use it.");
      } else if (
        provider.enabled &&
        !provider.models.some((m) => m.enabled !== false && chatModel(m))
      ) {
        message = t("已保存，请至少启用一个对话模型。", "Saved. Enable at least one chat model.");
      }
      showAppNotice(message, "", "success");
      return true;
    } catch (cause) {
      if (!current()) return false;
      const reason = String(cause);
      let message = t(
        "未能保存，请检查提供商地址和模型配置后重试。",
        "Check the endpoint and model settings, then retry.",
      );
      const keyFailed = reason.includes("凭据更新失败");
      if (reason.includes("配置已变化") || keyFailed) {
        await load(request);
        if (!current()) return false;
        void auth.refresh();
        if (adding() && keyFailed && ready()) {
          retryRowFromFailedSave.set(
            snapshot()?.providers.find(
              (item) =>
                item.id === provider.id &&
                item.protocol === provider.protocol &&
                item.baseURL === provider.baseURL &&
                item.enabled === provider.enabled &&
                item.displayName === provider.displayName &&
                item.description === provider.description &&
                item.logo === provider.logo &&
                !item.headers &&
                item.models.length === provider.models.length &&
                item.models.every((model, i) => {
                  const submitted = provider.models[i];
                  const fields = Object.keys(model);
                  return (
                    fields.length === Object.keys(submitted).length &&
                    fields.every((field) => model[field] === submitted[field])
                  );
                }),
            ),
          );
        }
        message = keyFailed
          ? t(
              "配置已保存，密钥更新失败，请核对后重试。",
              "Settings saved. Check the key and retry updating it.",
            )
          : t(
              "配置已变化，请核对最新配置后重试。",
              "Settings changed. Review the latest settings and retry.",
            );
      } else if (reason.includes("配置只读")) {
        message = t("当前设备的 DSH 配置只读。", "DSH settings on this device are read-only.");
      }
      showAppNotice(message, "", "error");
      return false;
    } finally {
      if (current()) busy.set(false);
    }
  }
  return (
    <View testID="app-providers-page" style={{ flex: 1, backgroundColor: colors.background }}>
      <If when={!!p.onReturn && !selected()}>
        <View style={{ alignSelf: "flex-start", paddingHorizontal: 12, paddingTop: 6 }}>
          <Button
            testID="onboarding-providers-back"
            icon="back"
            variant="ghost"
            label={t("返回登录", "Back to sign in")}
            onPress={goBack}
            disabled={busy()}
          />
        </View>
      </If>
      <Each
        of={[detailId()]}
        key={(id) =>
          JSON.stringify([
            localDraft() ? draftOwner : host(),
            id,
            items().find((item) => item.id === id)?.extension?.packageName,
          ])
        }
      >
        {(id) => (
          <Scroll style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
            <View
              style={{
                width: "100%",
                maxWidth: 900,
                alignSelf: "center",
                paddingHorizontal: p.compact ? 16 : 32,
                paddingTop: p.onReturn ? (p.compact ? 18 : 36) : pageTop(p.compact ? 18 : 36),
                paddingBottom: 70,
              }}
            >
              <View onLayout={(e) => width.set(e.bounds.size.width)} style={{ gap: 28 }}>
                <View style={{ gap: 6 }}>
                  <View style={{ ...row, flexWrap: "wrap", justifyContent: "space-between" }}>
                    <View style={{ gap: 6 }}>
                      <Text
                        style={{
                          fontSize: 18,
                          lineHeight: 26,
                          fontWeight: "500",
                          color: colors.text,
                        }}
                      >
                        {t("提供商", "Providers")}
                      </Text>
                      <If when={!platform.desktop}>{subtitle()}</If>
                    </View>
                    <If when={!id()}>
                      <Button
                        testID="provider-add"
                        variant="secondary"
                        icon="plus"
                        label={t("添加自定义提供商", "Add custom provider")}
                        disabled={busy()}
                        onPress={() => {
                          retryRowFromFailedSave.set(undefined);
                          adding.set(true);
                        }}
                      />
                    </If>
                  </View>
                  <If when={platform.desktop}>{subtitle()}</If>
                </View>
                <If when={error()}>
                  <Actions>
                    <Note
                      text={t(
                        "配置同步失败，正在显示内置目录。",
                        "Showing built-in catalog. Settings sync failed.",
                      )}
                    />
                    <Button
                      variant="ghost"
                      label={t("重试", "Retry")}
                      onPress={() => {
                        void load();
                        void auth.refresh();
                      }}
                    />
                  </Actions>
                </If>
                <If when={!id() && width() > 0}>
                  <View style={{ width: "100%", maxWidth: 376 }}>
                    <Search
                      testID="provider-search"
                      hint={t("搜索提供商...", "Search providers...")}
                      value={query()}
                      change={(v) => query.set(v)}
                    />
                  </View>
                  <If when={!groups().length}>
                    <Note text={t("未找到提供商", "No providers found")} />
                  </If>
                  <Each of={groups()} key={(g) => g.title}>
                    {(g) => (
                      <View style={{ gap: 10 }}>
                        <View style={row}>
                          <Text style={{ color: colors.text, fontSize: 13, fontWeight: "500" }}>
                            {g().title}
                          </Text>
                          <Badge label={String(g().rows.length)} />
                        </View>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                          <Each of={g().rows} key={(item) => item.id}>
                            {(item) => {
                              const preset = () =>
                                item().extension ? undefined : presets.get(item().id);
                              const name = () => item().displayName || item().id;
                              return (
                                <View
                                  testID={`card-${item().id}`}
                                  hoverStyle={{ backgroundColor: colors.raised }}
                                  style={{
                                    width: cellWidth(),
                                    borderWidth: 1,
                                    borderColor: colors.border,
                                    borderRadius: 16,
                                    overflow: "hidden",
                                  }}
                                >
                                  <Press
                                    testID={`provider-${item().id}`}
                                    accessibilityLabel={name()}
                                    disabled={busy()}
                                    onPress={() => selected.set(item().id)}
                                    hoverStyle={{}}
                                    style={{ padding: 12, gap: 16 }}
                                  >
                                    <View style={{ ...row, flexWrap: "wrap" }}>
                                      <View
                                        style={{ ...row, flexGrow: 1, flexBasis: 116, minWidth: 0 }}
                                      >
                                        <View style={{ opacity: item().enabled ? 1 : 0.7 }}>
                                          <ProviderIcon
                                            id={
                                              item().extension?.icon || preset()?.icon || item().id
                                            }
                                            name={name()}
                                            logo={item().logo}
                                            size={28}
                                          />
                                        </View>
                                        <Text
                                          style={{
                                            flex: 1,
                                            minWidth: 0,
                                            color: colors.text,
                                            fontSize: 14,
                                            fontWeight: "500",
                                            numberOfLines: 2,
                                          }}
                                        >
                                          {name()}
                                        </Text>
                                      </View>
                                      <If
                                        when={
                                          !item().extension &&
                                          item().id === accountProviderId &&
                                          ready()
                                        }
                                      >
                                        <StatusChip auth={auth} provider={item()} />
                                      </If>
                                    </View>
                                    <View style={{ height: 36 }}>
                                      <Text
                                        style={{
                                          color: colors.muted,
                                          fontSize: 12,
                                          lineHeight: 18,
                                          numberOfLines: 2,
                                        }}
                                      >
                                        {description(item())}
                                      </Text>
                                    </View>
                                  </Press>
                                  <View
                                    style={{
                                      ...row,
                                      marginHorizontal: 12,
                                      borderTopWidth: 1,
                                      borderColor: colors.border,
                                      paddingTop: 6,
                                      paddingBottom: 12,
                                    }}
                                  >
                                    <Slot
                                      name="settings.models.provider-card"
                                      store={s}
                                      entryKey={item().id}
                                      owner={providerOwner(
                                        item(),
                                        !!snapshot()?.providers.some(
                                          (saved) => saved.id === item().id,
                                        ),
                                      )}
                                    />
                                    <If when={preset()?.codingPlan}>
                                      <Badge tone="info" label="Coding Plan" />
                                    </If>
                                    <BaseButton
                                      accessibilityLabel={name()}
                                      disabled={busy()}
                                      style={{ flex: 1, alignSelf: "stretch", cursor: "pointer" }}
                                      onPress={() => selected.set(item().id)}
                                    />
                                    <If when={!item().extension || !!item().extension?.setEnabled}>
                                      <Flag
                                        hideLabel
                                        label={t("启用 ", "Enable ") + name()}
                                        value={item().enabled}
                                        disabled={
                                          !ready() ||
                                          busy() ||
                                          item().extension?.pending() ||
                                          (!item().extension && isOAuth(item().id)
                                            ? !auth.route(item().id)?.available
                                            : preset()?.unavailable)
                                        }
                                        change={(enabled) => {
                                          const source = item().extension;
                                          if (source) void source.setEnabled?.(enabled);
                                          else void persist({ ...item(), enabled });
                                        }}
                                      />
                                    </If>
                                  </View>
                                </View>
                              );
                            }}
                          </Each>
                        </View>
                      </View>
                    )}
                  </Each>
                </If>
                <Slot name="settings.models.footer" store={s} owner={{ providerId: id() }} />
                <If when={!!id()}>
                  <View style={{ gap: 16 }}>
                    <Actions>
                      <Button
                        testID="provider-back"
                        variant="ghost"
                        icon="back"
                        label={
                          p.originTitle
                            ? t("返回" + p.originTitle, "Back to " + p.originTitle)
                            : t("返回提供商", "Back to providers")
                        }
                        disabled={busy()}
                        onPress={goBack}
                      />
                    </Actions>
                    <If when={pending()}>
                      <Actions>
                        <Note text={t("放弃未保存的修改？", "Discard unsaved changes?")} />
                        <Button variant="danger" label={t("放弃", "Discard")} onPress={back} />
                        <Button
                          variant="ghost"
                          label={t("取消", "Cancel")}
                          onPress={() => pending.set(false)}
                        />
                      </Actions>
                    </If>
                    <ProviderDetail
                      auth={auth}
                      drafting={drafting()}
                      setup={p.setup}
                      close={goBack}
                      changed={() => {
                        if (!busy()) void load();
                      }}
                      store={s}
                      compact={narrow()}
                      initial={items().find((item) => item.id === id())!}
                      saved={snapshot()?.providers.find((item) => item.id === id())}
                      ids={items().map((item) => item.id)}
                      busy={busy()}
                      discover={discover}
                      persist={persist}
                      dirty={(v) => {
                        dirty.set(v);
                        if (!v) pending.set(false);
                      }}
                    />
                  </View>
                </If>
              </View>
            </View>
          </Scroll>
        )}
      </Each>
      <AccountDialog account={auth.account} store={s} t={t} />
      <If when={adding()}>
        <AddProviderDialog
          store={s}
          compact={narrow()}
          offline={!ready() && !drafting()}
          hidden={p.setup?.showing()}
          busy={busy()}
          ids={items()
            .filter((item) => item !== retryRowFromFailedSave())
            .map((item) => item.id)}
          onClose={() => adding.set(false)}
          onCreate={(provider, key) => void persist(provider, key)}
        />
      </If>
    </View>
  );
}
