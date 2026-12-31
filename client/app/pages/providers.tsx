import { Slot } from "../../inject/slots";
import { Button as BaseButton } from "nsh/base";
import { BackHandler } from "nsh/mobile";
import { cancelModal, modalEscape, modalOpen } from "../../components/native/modal-escape";
import { platform, cleanup, computed, effect, untracked, Scroll, signal, Text, View } from "nsh";
import { Badge, Button, colors, Press } from "../../components/gallery-ui/index";
import { showAppNotice } from "../ui/notice-toast";
import { providerPresets } from "../../shared/provider-presets";
import type { Provider, ProviderSnapshot } from "../../shared/providers";
import { Flag, row, Search } from "../features/providers/controls";
import { ProviderIcon } from "../features/providers/brand";
import { ProviderDetail } from "../features/providers/detail";
import { AddProviderDialog } from "../features/providers/add-dialog";
import { Actions, Note, type PageProps, translator } from "./layout";

import { isOAuth } from "../../shared/provider-auth";
import { createProviderAuth, StatusChip } from "../features/providers/auth";
import { AccountDialog } from "../features/sessions/account-footer";

const presets = new Map(providerPresets.map(p => [p.id, p]));
function directory(saved: Provider[]) {
  const byId = new Map(saved.map(p => [p.id, p]));
  const items = providerPresets.map((preset): Provider => {
    const existing = byId.get(preset.id);
    const defaults = { id: preset.id, displayName: preset.name, protocol: preset.api, baseURL: preset.baseURL,
      enabled: !preset.unavailable && !!preset.enabled, models: preset.models };
    if (!existing) return defaults;
    const catalog = new Map(preset.models.map(m => [m.id, m]));
    return { ...defaults, ...existing, models: existing.models.map(m => {
      const base = catalog.get(m.id);
      const reasoningEfforts = m.reasoningEfforts ?? (existing.protocol === preset.api ? base?.reasoningEfforts : undefined);
      return { ...m, abilities: base?.abilities, type: base?.type, reasoningEfforts };
    }) };
  });
  return items.concat(saved.filter(p => !presets.has(p.id)));
}

export function Providers(p: PageProps & { onReturn?: () => void }) {
  const s = p.store, t = translator(s);
  const width = signal(0), narrow = () => width() ? width() < 620 : p.compact;
  const snapshot = signal<ProviderSnapshot | null>(null), error = signal(false);
  const query = signal(""), selected = signal(""), busy = signal(false);
  const dirty = signal(false), pending = signal(false), adding = signal(false);
  const ready = () => !!snapshot() && !error() && !!host();
  const host = computed(() => s.runtime().connected && !s.starting() ? `${s.runtime().profile}:${s.runtime().dshPid}:${s.runtime().dshUrl}` : "");
  const auth = createProviderAuth(s, ready);
  const items = computed(() => directory(snapshot()?.providers ?? []).map(item => {
    const route = auth.route(item.id);
    if (!route || !route.available) return item;
    // OAuth routes accept only the models advertised by this DSH installation.
    const catalog = new Map(item.models.map(m => [m.id, m]));
    const models = route.models.map(m => ({ ...catalog.get(m.id), ...m }));
    return { ...item, enabled: route.enabled, models };
  }));
  const description = (item: Provider) => {
    const preset = presets.get(item.id);
    return item.description || t(preset?.description || "暂无描述", preset?.descriptionEn || "No description");
  };
  const groups = computed(() => {
    const q = query().trim().toLowerCase();
    const list = items().filter(item => `${item.displayName ?? ""} ${item.id} ${description(item)}`.toLowerCase().includes(q));
    return [
      { title: t("已启用提供商", "Enabled providers"), rows: list.filter(item => item.enabled) },
      { title: t("自定义提供商", "Custom providers"), rows: list.filter(item => !item.enabled && !presets.has(item.id)) },
      { title: t("未启用提供商", "Disabled providers"), rows: list.filter(item => !item.enabled && presets.has(item.id)) },
    ].filter(g => g.rows.length);
  });
  const columns = () => Math.max(1, Math.min(3, Math.floor((width() + 12) / 232)));
  const cellWidth = () => Math.max(1, Math.floor((width() + 12) / columns()) - 12);
  let disposed = false, generation = 0;
  cleanup(() => { disposed = true; generation++; });
  async function load() {
    if (!host()) return;
    const request = ++generation;
    error.set(false);
    try {
      const data = await s.requestAsync<ProviderSnapshot>("providers/list");
      if (!disposed && request === generation) {
        if (selected() && !presets.has(selected()) && !data.providers.some(item => item.id === selected())) back();
        snapshot.set(data);
      }
    } catch { if (!disposed && request === generation) error.set(true); }
  }
  effect(() => {
    const connection = host();
    untracked(() => {
      generation++;
      if (selected() && !presets.has(selected())) back();
      snapshot.set(null); error.set(false); auth.reset();
      if (connection) { void load(); void auth.refresh(); }
    });
  });
  function back() { selected.set(""); dirty.set(false); pending.set(false); }
  function goBack() {
    if (busy()) return;
    if (pending()) pending.set(false);
    else if (dirty()) pending.set(true);
    else if (selected()) back();
    else p.onReturn?.();
  }
  if (p.onReturn) {
    if (platform.os === "android") {
      effect(() => BackHandler.on("press", () => {
        if (modalOpen()) cancelModal(); else goBack();
        return true;
      }));
    } else modalEscape(() => true, goBack);
  }
  async function persist(provider: Provider, apiKey?: string, remove = false) {
    if (busy() || !ready()) return false;
    const connection = host();
    busy.set(true);
    try {
      if (isOAuth(provider.id)) {
        if (!await auth.save(provider)) return false;
        await load();
        return true;
      }
      const revision = snapshot()!.revision;
      const data = remove ? await s.requestAsync<ProviderSnapshot>("providers/delete", { id: provider.id, revision })
        : await s.requestAsync<ProviderSnapshot>("providers/save", { provider, apiKey, revision });
      if (disposed || connection !== host()) return false;
      snapshot.set(data);
      void auth.refresh();
      if (remove) back();
      if (adding()) {
        adding.set(false);
        selected.set(provider.id);
      }
      s.readCatalog(true);
      showAppNotice(
        remove ? t("已移除提供商配置", "Configuration removed") : t("已保存", "Saved"),
        "",
        "success",
      );
      return true;
    } catch {
      showAppNotice(
        t(
          "未能保存，请检查配置或重新加载后再试",
          "Could not save. Check settings or reload and retry.",
        ),
        "",
        "error",
      );
      return false;
    } finally {
      busy.set(false);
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
      <Each of={[selected()]} key={(id) => id}>
        {(id) => (
          <Scroll style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
            <View
              style={{
                width: "100%",
                maxWidth: 900,
                alignSelf: "center",
                paddingHorizontal: p.compact ? 16 : 32,
                paddingTop: p.compact ? 18 : 36,
                paddingBottom: 70,
              }}
            >
              <View onLayout={(e) => width.set(e.bounds.size.width)} style={{ gap: 28 }}>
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
                    <Note
                      text={t("管理模型提供商与模型配置", "Manage providers and model settings")}
                    />
                  </View>
                  <If when={!id()}>
                    <Button
                      testID="provider-add"
                      variant="secondary"
                      icon="plus"
                      label={t("添加自定义提供商", "Add custom provider")}
                      disabled={busy()}
                      onPress={() => adding.set(true)}
                    />
                  </If>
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
                              const preset = () => presets.get(item().id);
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
                                            id={preset()?.icon || item().id}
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
                                          item().id === "neartoken" ||
                                          (item().id === "deepseek-custom" && ready())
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
                                      owner={{ provider: item() }}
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
                                    <Flag
                                      hideLabel
                                      label={t("启用 ", "Enable ") + name()}
                                      value={item().enabled}
                                      disabled={
                                        !ready() ||
                                        busy() ||
                                        (isOAuth(item().id)
                                          ? !auth.route(item().id)?.available
                                          : preset()?.unavailable)
                                      }
                                      change={(enabled) => void persist({ ...item(), enabled })}
                                    />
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
                        label={t("返回提供商", "Back to providers")}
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
                      changed={() => void load()}
                      store={s}
                      compact={narrow()}
                      initial={items().find((item) => item.id === id())!}
                      saved={snapshot()?.providers.find((item) => item.id === id())}
                      ids={items().map((item) => item.id)}
                      busy={busy()}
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
          offline={!ready()}
          busy={busy()}
          ids={items().map((item) => item.id)}
          onClose={() => adding.set(false)}
          onCreate={(provider, key) => void persist(provider, key)}
        />
      </If>
    </View>
  );
}
