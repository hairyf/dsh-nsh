import { cleanup, effect, openUrl, signal, Text, untracked, View } from "nsh";
import { Badge, Button, colors, Icon, Press } from "../../../components/gallery-ui/index";
import { showAppNotice } from "../../ui/notice-toast";
import { providerPresets } from "../../../shared/provider-presets";
import {
  chatModel,
  credentialUnknown,
  mergeModels,
  readHeaders,
  type HeaderRow,
  type Provider,
  type ProviderModel,
  type ProviderTest,
} from "../../../shared/providers";
import { Actions, Field, Note, type PageProps, Remove, translator } from "../../pages/layout";
import { ConversationSelector } from "../../ui/palette";
import { Flag, row } from "./controls";
import { ProviderIcon } from "./brand";
import { AddProviderDialog } from "./add-dialog";
import { ModelDialog } from "./model-dialog";
import { accountProviderId, isOAuth } from "../../../shared/provider-auth";
import { ProviderLogin, type ProviderAuth } from "./auth";
import { ModelList } from "./model-list";
import { Slot } from "../../../inject/slots";
import { providerOwner, type DirectoryProvider } from "../../../inject/providers";
import type { RuntimeSetup } from "../../pages/runtime-setup";

interface Props extends Pick<PageProps, "store" | "compact"> {
  auth: ProviderAuth;
  drafting?: boolean;
  setup?: RuntimeSetup;
  changed: () => void;
  initial: DirectoryProvider;
  close?: () => void;
  saved?: Provider;
  ids: string[];
  busy: boolean;
  discover: (provider: Provider, key?: string) => Promise<{ models: ProviderModel[] }>;
  persist: (provider: Provider, key?: string, remove?: boolean) => Promise<boolean>;
  dirty: (value: boolean) => void;
}

export function ProviderDetail(p: Props) {
  const t = translator(p.store),
    provider = () => p.initial;
  const source = () => provider().extension;
  const preset = source() ? undefined : providerPresets.find((item) => item.id === provider().id);
  const oauth = !source() && isOAuth(provider().id);
  const blocked = () => (oauth ? !p.auth.route(provider().id)?.available : preset?.unavailable);
  const name = () => provider().displayName || provider().id;
  const secret = signal(""),
    address = signal(provider().baseURL),
    expanded = signal(false),
    changing = signal(false);
  const action = signal(""),
    busy = () => !p.auth.ready() || p.busy || !!action() || !!source()?.pending();
  const formBusy = () => (p.drafting ? p.busy : busy());
  const editing = signal<ProviderModel | null | undefined>(undefined);
  const selection = signal("");
  const options = () => provider().models.filter(chatModel);
  const selectedModel = () => {
    const models = options();
    return (
      models.find((m) => m.id === selection()) ??
      models.find((m) => m.id === preset?.checkModel && m.enabled !== false) ??
      models.find((m) => m.enabled !== false) ??
      models[0]
    );
  };
  const testModel = () => selectedModel()?.id ?? "";
  let next = 0,
    disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const masked = () =>
    Object.keys(provider().headers ?? {}).map((name) => ({
      key: next++,
      name,
      value: "",
      saved: name,
    }));
  const headers = signal<HeaderRow[]>(masked()),
    headersChanged = signal(false);
  const addressChanged = () => address().trim() !== provider().baseURL;
  function mark() {
    p.dirty(!!secret() || addressChanged() || headersChanged());
  }
  let previous = provider();
  effect(() => {
    const current = provider();
    untracked(() => {
      if (current.protocol !== previous.protocol || current.baseURL !== previous.baseURL) {
        if (p.setup && (secret() || address().trim() !== previous.baseURL)) {
          previous = current;
          return;
        }
        secret.set("");
        headersChanged.set(false);
        address.set(current.baseURL);
        mark();
      }
      if (!headersChanged() && current.headers !== previous.headers) headers.set(masked());
      previous = current;
    });
  });
  function editHeaders(rows: HeaderRow[]) {
    if (!busy()) {
      headers.set(rows);
      headersChanged.set(true);
      mark();
    }
  }
  const notify = (title: string, error = false) => {
    if (!disposed) showAppNotice(title, "", error ? "error" : "success");
  };
  function validate(d: Provider, key?: string) {
    if (!/^https?:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/i.test(d.baseURL))
      return t("请输入有效的 HTTP 或 HTTPS 地址", "Enter a valid HTTP or HTTPS URL");
    if (p.saved && (p.saved.baseURL !== d.baseURL || p.saved.protocol !== d.protocol)) {
      if ((p.saved.hasApiKey || p.saved.apiKeyEnv) && key === undefined)
        return t(
          "地址或协议已更改，请重新输入或移除 API Key",
          "Endpoint or protocol changed. Re-enter or remove the API key",
        );
      if (Object.values(d.headers ?? {}).some((v) => !v))
        return t("请重新输入或移除原有请求头", "Re-enter or remove saved headers");
    }
    return "";
  }
  async function save(part: Partial<Provider>, key?: string) {
    if (formBusy()) return;
    const d = { ...provider(), ...part };
    const problem = oauth ? "" : validate(d, key);
    if (problem) return notify(problem, true);
    if (!(await p.persist(d, key)) || disposed) return;
    if (key !== undefined) secret.set("");
    if (part.baseURL !== undefined) address.set(part.baseURL);
    if (part.headers !== undefined) {
      headers.set(masked());
      headersChanged.set(false);
    }
    editing.set(undefined);
    changing.set(false);
    mark();
  }
  function saveHeaders() {
    const h = readHeaders(headers());
    if (h) void save({ headers: h });
    else
      notify(
        t("请检查请求头名称、重复项和空值", "Check header names, duplicates and missing values"),
        true,
      );
  }
  async function run(kind: "test" | "discover") {
    if (busy()) return;
    const apiKey = secret().trim() || undefined;
    const d = { ...provider(), baseURL: address().trim() };
    const problem = validate(d, apiKey);
    if (problem) return notify(problem, true);
    if (kind === "test" && (p.saved?.apiKeyEnv || p.saved?.hasApiKey) && !apiKey)
      return notify(
        t(
          "DSH 不回传已保存的密钥，请重新输入 API Key 进行检查",
          "Re-enter the API key for testing. DSH never returns stored keys.",
        ),
        true,
      );
    if (headersChanged()) return notify(t("请先保存请求头", "Save headers first"), true);
    action.set(kind);
    try {
      if (kind === "test") {
        const result = await p.store.requestAsync<ProviderTest>("providers/test", {
          provider: d,
          apiKey,
          model: testModel(),
        });
        notify(
          result.ok
            ? `${t("连接成功", "Connected")} · ${result.latencyMs} ms`
            : t("检查失败，请核对地址、模型和密钥", "Check the endpoint, model and key"),
          !result.ok,
        );
      } else {
        const result = await p.discover(d, apiKey);
        if (disposed) return;
        const models = mergeModels(
          d.models,
          result.models.map((m) => ({ ...m, source: "remote" })),
        );
        if (models.length === d.models.length) notify(t("未发现新模型", "No new models found"));
        else await p.persist({ ...provider(), models });
      }
    } catch {
      if (
        kind === "discover" &&
        !apiKey &&
        p.saved?.hasApiKey &&
        (!d.enabled || !d.models.some((model) => model.enabled !== false && chatModel(model)))
      ) {
        return notify(
          t(
            "获取模型失败，请重新输入 API Key 后重试。",
            "Could not fetch models. Re-enter the API key and retry.",
          ),
          true,
        );
      }
      notify(
        t("请求失败，请检查地址、协议和密钥", "Request failed. Check endpoint, protocol and key."),
        true,
      );
    } finally {
      action.set("");
    }
  }
  const layout = () => (p.compact ? { gap: 8 } : row);
  const fill = () => (p.compact ? {} : { flex: 1 });
  const body = () => ({ fontSize: 14, lineHeight: 21, color: colors.text });
  const label = () => ({ fontSize: 12, lineHeight: 18, color: colors.muted });
  const responses = () => provider().protocol === "openai-responses";
  const saveLabel = () => t("保存", "Save");
  return (
    <View testID="provider-detail" style={{ gap: 24 }}>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <ProviderIcon
          id={source()?.icon || preset?.icon || provider().id}
          name={name()}
          logo={provider().logo}
          size={32}
        />
        <View style={{ flex: 1, gap: 4 }}>
          <Actions>
            <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: "500", color: colors.text }}>
              {name()}
            </Text>
            <If when={preset?.codingPlan}>
              <Badge tone="info" label="Coding Plan" />
            </If>
            <If when={preset?.website}>
              <Press
                role="link"
                accessibilityLabel={name()}
                onPress={() => void openUrl(preset!.website!)}
              >
                <Icon name="link" size={14} tint={colors.muted} />
              </Press>
            </If>
            <If when={!preset && !source()}>
              <Button
                variant="ghost"
                label={t("编辑", "Edit")}
                disabled={busy()}
                onPress={() => changing.set(true)}
              />
            </If>
          </Actions>
          <Text style={{ fontSize: 13, lineHeight: 20, color: colors.muted }}>
            {provider().description ||
              t(preset?.description || "暂无描述", preset?.descriptionEn || "No description")}
          </Text>
        </View>
        <If when={!source() || !!source()?.setEnabled}>
          <Flag
            hideLabel
            label={t("启用 ", "Enable ") + name()}
            value={provider().enabled}
            disabled={busy() || blocked()}
            change={(enabled) => {
              const extension = source();
              if (extension) void extension.setEnabled?.(enabled);
              else void save({ enabled });
            }}
          />
        </If>
      </View>
      <If when={!p.auth.ready() && !p.drafting}>
        <Note
          text={t(
            "正在浏览内置目录，DSH 连接后可保存配置。",
            "Browsing the built-in catalog. Connect DSH to save changes.",
          )}
        />
      </If>
      <If when={!source() && (oauth || provider().id === accountProviderId)}>
        <ProviderLogin auth={p.auth} provider={provider()} changed={p.changed} setup={p.setup} />
      </If>
      <If when={!!source()}>
        <Slot
          name="settings.models.provider-detail"
          store={p.store}
          entryKey={provider().id}
          owner={{
            ...providerOwner(provider(), false),
            compact: p.compact,
            close: p.close,
            refresh: () => p.store.readCatalog(true),
          }}
        />
      </If>
      <If when={!oauth && !source()}>
        <If
          when={preset?.unavailable}
          else={
            <View style={{ gap: 14 }}>
              <View style={{ gap: 6 }}>
                <View style={{ ...row, justifyContent: "space-between" }}>
                  <Text style={label()}>API Key</Text>
                  <If when={p.auth.ready()}>
                    <If
                      when={credentialUnknown(p.saved)}
                      else={
                        <Badge
                          tone={p.saved?.hasApiKey ? "up" : "neutral"}
                          label={
                            p.saved?.hasApiKey
                              ? t("已配置", "Configured")
                              : t("未配置", "Not configured")
                          }
                        />
                      }
                    >
                      <Button
                        variant="ghost"
                        size="small"
                        disabled={busy()}
                        label={t("状态未知，重试", "Status unknown. Retry")}
                        onPress={p.changed}
                      />
                    </If>
                  </If>
                </View>
                <Text style={label()}>
                  {t(`请填写你的 ${name()} API Key`, `Enter your ${name()} API key`)}
                </Text>
                <View style={layout()}>
                  <View style={fill()}>
                    <Field
                      testID="provider-key"
                      secret
                      hint={
                        p.saved?.hasApiKey
                          ? t("输入新的 API Key", "Enter new API key")
                          : `${name()} API Key`
                      }
                      value={secret()}
                      change={(v) => {
                        if (!formBusy()) {
                          secret.set(v);
                          mark();
                        }
                      }}
                    />
                  </View>
                  <Actions>
                    <Button
                      testID="key-save"
                      label={saveLabel()}
                      disabled={formBusy() || !secret().trim()}
                      onPress={() =>
                        void save(
                          {
                            baseURL: address().trim(),
                            ...(p.setup && !p.saved ? { enabled: true } : {}),
                          },
                          secret().trim(),
                        )
                      }
                    />
                    <If when={p.saved?.hasApiKey || p.saved?.apiKeyEnv}>
                      <Button
                        variant="ghost"
                        label={t("移除 Key", "Remove key")}
                        disabled={busy()}
                        onPress={() => void save({}, "")}
                      />
                    </If>
                  </Actions>
                </View>
              </View>
              <If when={preset?.supportsProxy !== false}>
                <View style={{ gap: 6 }}>
                  <Text style={label()}>{t("API 代理地址", "API endpoint")}</Text>
                  <View style={{ ...row, flexWrap: "wrap" }}>
                    <View style={{ flexGrow: 1, flexBasis: 240, minWidth: 0 }}>
                      <Field
                        testID="provider-endpoint"
                        hint={preset?.baseURL || "https://example.com/v1"}
                        value={address()}
                        change={(v) => {
                          if (!formBusy()) {
                            address.set(v);
                            mark();
                          }
                        }}
                      />
                    </View>
                    <Button
                      testID="endpoint-save"
                      variant="secondary"
                      label={saveLabel()}
                      disabled={busy() || !addressChanged()}
                      onPress={() =>
                        void save({ baseURL: address().trim() }, secret().trim() || undefined)
                      }
                    />
                  </View>
                </View>
              </If>
              <If when={preset?.supportsHeaders !== false}>
                <Actions>
                  <Press
                    testID="headers-toggle"
                    style={row}
                    onPress={() => expanded.set(!expanded())}
                  >
                    <Text style={body()}>{t("自定义请求头", "Custom headers")}</Text>
                    <Icon
                      name={expanded() ? "chevron-up" : "chevron-down"}
                      size={14}
                      tint={colors.text}
                    />
                  </Press>
                </Actions>
                <If when={expanded()}>
                  <Each of={headers()} key={(h) => h.key}>
                    {(h) => (
                      <View style={layout()}>
                        <View style={fill()}>
                          <Field
                            hint={t("名称", "Name")}
                            value={h().name}
                            change={(name) =>
                              editHeaders(
                                headers().map((r) => (r.key === h().key ? { ...r, name } : r)),
                              )
                            }
                          />
                        </View>
                        <View style={fill()}>
                          <Field
                            secret
                            hint={h().saved ? t("已保存", "Saved") : t("值", "Value")}
                            value={h().value}
                            change={(value) =>
                              editHeaders(
                                headers().map((r) => (r.key === h().key ? { ...r, value } : r)),
                              )
                            }
                          />
                        </View>
                        <Button
                          variant="ghost"
                          label={t("移除", "Remove")}
                          onPress={() => editHeaders(headers().filter((r) => r.key !== h().key))}
                        />
                      </View>
                    )}
                  </Each>
                  <Actions>
                    <Button
                      variant="secondary"
                      icon="plus"
                      label={t("添加请求头", "Add header")}
                      onPress={() =>
                        editHeaders([...headers(), { key: next++, name: "", value: "" }])
                      }
                    />
                    <Button
                      label={saveLabel()}
                      disabled={busy() || !headersChanged()}
                      onPress={saveHeaders}
                    />
                  </Actions>
                </If>
              </If>
              <If when={preset?.supportsResponses ?? provider().protocol.startsWith("openai-")}>
                <View style={row}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={body()}>{t("使用 Responses API 规范", "Use Responses API")}</Text>
                    <Text style={label()}>
                      {t(
                        "采用 OpenAI 新一代请求格式规范，解锁思维链等进阶特性（仅 OpenAI 模型支持）",
                        "Use OpenAI's Responses format for advanced reasoning features.",
                      )}
                    </Text>
                  </View>
                  <Flag
                    hideLabel
                    label={t("使用 Responses API 规范", "Use Responses API")}
                    value={responses()}
                    disabled={busy()}
                    change={(v) =>
                      void save(
                        { protocol: v ? "openai-responses" : "openai-completions" },
                        secret().trim() || undefined,
                      )
                    }
                  />
                </View>
              </If>
              <View style={layout()}>
                <View style={{ ...fill(), gap: 3 }}>
                  <Text style={body()}>{t("连通性检查", "Connection test")}</Text>
                  <Text style={label()}>
                    {t("测试 API Key 与代理地址是否正确填写", "Check the API key and endpoint")}
                  </Text>
                </View>
                <View style={{ ...row, flexShrink: 1 }}>
                  <View style={{ flexShrink: 1 }}>
                    <ConversationSelector
                      settings
                      kind="model"
                      testID="provider-test-model"
                      zh={p.store.settings().lang === "zh-CN"}
                      label={selectedModel()?.name || testModel() || t("选择模型", "Select model")}
                      value={testModel()}
                      options={options().map((model) => ({
                        id: model.id,
                        label: model.name || model.id,
                        provider: provider().id,
                        providerName: name(),
                        keywords: [model.id, provider().id, name()],
                      }))}
                      select={(id) => {
                        selection.set(id);
                      }}
                    />
                  </View>
                  <Button
                    variant="secondary"
                    busy={action() === "test"}
                    disabled={busy() || !testModel()}
                    label={t("检查", "Test")}
                    onPress={() => void run("test")}
                  />
                </View>
              </View>
            </View>
          }
        >
          <Note
            text={t(
              "此提供商需要专用云端配置。",
              "This provider requires cloud-specific configuration.",
            )}
          />
        </If>
      </If>
      <If
        when={
          source()
            ? !!source()?.models &&
              (!source()?.configured || !!source()?.configured?.() || provider().models.length > 0)
            : oauth || !blocked()
        }
      >
        <ModelList
          store={p.store}
          compact={p.compact}
          provider={provider()}
          busy={busy() || !!blocked() || !!source()?.modelsBusy?.()}
          discovering={action() === "discover" || !!source()?.modelsBusy?.()}
          error={source()?.modelsError?.()}
          discover={source() ? source()?.refreshModels : () => void run("discover")}
          edit={source() ? undefined : (model) => editing.set(model)}
          save={
            source() && !source()?.saveModels
              ? undefined
              : (models) => {
                  const extension = source();
                  if (!extension) return void save({ models });
                  const enabled = new Map(
                    models.map((model) => [model.id, model.enabled !== false]),
                  );
                  const next = (extension.models?.() ?? []).map((model) => ({
                    ...model,
                    enabled: enabled.get(model.id) ?? model.enabled,
                  }));
                  void extension.saveModels?.(next);
                }
          }
        />
      </If>
      <If when={!preset && p.saved}>
        <Actions>
          <Note text={t("移除提供商", "Remove provider")} />
          <Remove
            store={p.store}
            remove={() => {
              if (!busy()) void p.persist(provider(), undefined, true);
            }}
          />
        </Actions>
      </If>
      <If when={changing()}>
        <AddProviderDialog
          store={p.store}
          compact={p.compact}
          initial={provider()}
          busy={busy()}
          ids={p.ids}
          onClose={() => changing.set(false)}
          onCreate={(value, key) => void save(value, key)}
        />
      </If>
      <If when={editing() !== undefined}>
        <ModelDialog
          store={p.store}
          compact={p.compact}
          busy={p.busy}
          api={provider().protocol}
          model={editing() ?? undefined}
          onRemove={() =>
            void save({ models: provider().models.filter((m) => m.id !== editing()?.id) })
          }
          ids={provider()
            .models.filter((m) => m.id !== editing()?.id)
            .map((m) => m.id)}
          onClose={() => editing.set(undefined)}
          onSave={(model) =>
            void save({
              models: editing()
                ? provider().models.map((m) => (m.id === editing()?.id ? model : m))
                : [...provider().models, { ...model, enabled: true }],
            })
          }
        />
      </If>
    </View>
  );
}
