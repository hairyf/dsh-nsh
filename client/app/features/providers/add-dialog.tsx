import { DialogNotice } from "../../ui/notice-toast";
import { Scroll, signal, Text, View } from "nsh";
import { Dialog } from "../../../components/native/dialog";
import { Input, Select } from "nsh/base";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  inputLook,
} from "../../../components/gallery-ui";
import { listboxProps, OptionRow } from "../../../components/gallery-ui/look/listbox";
import { modalEscape } from "../../../components/native/modal-escape";
import type { Provider } from "../../../shared/providers";
import { type PageProps, translator } from "../../pages/layout";
import { Choice, SettingsTrigger } from "./controls";

const reserved = [
  "openai-codex", "github-copilot", "xai",
  "constructor",
  "prototype",
  "deepseek-official",
  "deepseek-account",
  "deepseek-api-key",
];

function httpURL(value: string, endpoint = false) {
  if (!/^https?:\/\/[^/\s]/i.test(value) || /[\r\n\t\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password && (!endpoint || !/[?#]/.test(value));
  } catch {
    return false;
  }
}

function AddField(p: {
  field: string;
  label: string;
  placeholder?: string;
  hint?: string;
  error?: string;
  disabled: boolean;
  value: string;
  change: (value: string) => void;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={dialogText()}>{p.label}</Text>
      <Input
        {...inputLook({ invalid: () => !!p.error })}
        testID={`provider-add-${p.field}`}
        accessibilityLabel={p.label}
        readonly={p.disabled}
        value={p.value}
        placeholder={p.placeholder}
        masked={p.field === "api-key"}
        autoCapitalize="none"
        autoCorrect={false}
        onChange={({ value }) => p.change(value)}
      />
      <If when={p.error || p.hint}>
        <Text style={p.error ? { ...dialogText(), color: colors.danger } : dialogText()}>
          {p.error || p.hint}
        </Text>
      </If>
    </View>
  );
}

export function AddProviderDialog(p: {
  store: PageProps["store"];
  compact: boolean;
  ids: string[];
  busy: boolean;
  initial?: Provider;
  offline?: boolean;
  hidden?: boolean;
  onClose: () => void;
  onCreate: (provider: Provider, apiKey?: string) => void;
}) {
  const t = translator(p.store),
    initial = p.initial;
  const title = initial
    ? t("编辑自定义提供商", "Edit custom provider")
    : t("添加自定义提供商", "Add custom provider");
  const idHint = t(
    "以小写字母开头，只能使用小写字母、数字和分隔用的单个连字符",
    "Start with a lowercase letter. Use lowercase letters, digits and single hyphens between groups.",
  );
  const urlHint = t("必须包含 http(s)://", "Must include http(s)://");
  const options = [
    { value: "openai", title: t("OpenAI 兼容", "OpenAI compatible"), api: "openai-completions" },
    { value: "anthropic", title: "Anthropic", api: "anthropic-messages" },
    { value: "google", title: "Google Gemini", api: "google-generative-ai" },
    { value: "ollama", title: "Ollama", api: "openai-completions" },
    { value: "router", title: "New API", api: "openai-completions" },
  ];
  const sdkFor = (api?: string) => options.find((item) => item.api === api)?.value ?? "openai";
  const sdk = signal(sdkFor(initial?.protocol)),
    open = signal(false);
  const draft = signal<Provider>(
    initial ?? { id: "", enabled: true, protocol: options[0].api, baseURL: "", models: [] },
  );
  const patch = (change: Partial<Provider>) => draft.set({ ...draft(), ...change });
  const secret = signal("");
  const idError = signal(""),
    baseError = signal(""),
    logoError = signal("");
  const valid = () => !!draft().id.trim() && !!draft().baseURL.trim();
  const keyLabel = t("API Key", "API key");
  const close = () => {
    if (!p.busy) p.onClose();
  };
  modalEscape(() => !p.hidden && !open(), close);

  const legacy = signal("");
  function importChannel(id: string) {
    const channel = p.store.channels().find((item) => item.id === id);
    if (!channel) return;
    const protocol = channel.protocol === "openai-chat" ? "openai-completions" : channel.protocol;
    legacy.set(id);
    sdk.set(sdkFor(protocol));
    secret.set("");
    baseError.set("");
    patch({
      displayName: channel.name,
      baseURL: channel.baseUrl,
      protocol,
      enabled: channel.enabled,
      models: channel.models.map((model) => ({ id: model, enabled: true })),
    });
  }

  function submit() {
    if (p.busy || !valid()) return;
    const provider = draft(),
      id = provider.id.trim(),
      baseURL = provider.baseURL.trim(),
      logo = provider.logo?.trim();
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id)) idError.set(idHint);
    else if (reserved.includes(id)) idError.set(t("此 ID 为保留名称。", "This ID is reserved."));
    else if (initial?.id !== id && p.ids.includes(id))
      idError.set(t("提供商 ID 已存在。", "Provider ID already exists."));
    else idError.set("");
    logoError.set(logo && !httpURL(logo) ? "Logo URL" : "");
    baseError.set(!httpURL(baseURL, true) ? urlHint : "");
    if (idError() || logoError() || baseError()) return;
    if (p.offline) return;
    p.onCreate(
      {
        ...provider,
        id,
        baseURL,
        logo: logo || undefined,
        displayName: provider.displayName?.trim() || undefined,
        description: provider.description?.trim() || undefined,
      },
      secret().trim() || undefined,
    );
  }

  return (
    <Dialog
      open={!p.hidden}
      role="dialog"
      animation="fade"
      accessibilityLabel={title}
      backdropStyle={backdrop()}
      closeOnEscape={!p.busy}
      closeOnBackdropPress={!p.busy}
      closeOnSwipe={!p.busy}
      onOpenChange={(e) => {
        if (!e.open) close();
      }}
      style={{ margin: "auto", width: 640, maxWidth: p.compact ? "96%" : "90%", maxHeight: "90%" }}
    >
      <View style={{ ...dialogCard(), maxHeight: "100%" }}>
        <Text style={dialogTitle()}>{title}</Text>
        <Scroll keyboardShouldPersistTaps="handled" style={{ flexShrink: 1, minHeight: 0 }}>
          <View style={{ gap: 14, padding: 4 }}>
            <If when={!initial && p.store.channels().length > 0}>
              <Choice
                settings
                label={t("从旧渠道导入（不含密钥）", "Import legacy channel without keys")}
                items={p.store
                  .channels()
                  .map((channel) => ({ value: channel.id, title: channel.name }))}
                value={legacy()}
                disabled={p.busy}
                change={importChannel}
              />
            </If>
            <AddField
              field="id"
              label={t("提供商 ID *", "Provider ID *")}
              placeholder="my-provider"
              hint={idHint}
              value={draft().id}
              disabled={p.busy || !!initial}
              error={idError()}
              change={(id) => {
                idError.set("");
                patch({ id });
              }}
            />
            <AddField
              field="name"
              label={t("提供商名称", "Provider name")}
              placeholder={t("提供商名称", "Provider name")}
              value={draft().displayName ?? ""}
              disabled={p.busy}
              change={(displayName) => patch({ displayName })}
            />
            <AddField
              field="description"
              label={t("描述", "Description")}
              value={draft().description ?? ""}
              disabled={p.busy}
              change={(description) => patch({ description })}
            />
            <AddField
              field="logo"
              label="Logo URL"
              placeholder="https://example.com/logo.png"
              value={draft().logo ?? ""}
              disabled={p.busy}
              error={logoError()}
              change={(logo) => {
                logoError.set("");
                patch({ logo });
              }}
            />
            <View style={{ gap: 6 }}>
              <Text style={dialogText()}>{t("接口协议 *", "Protocol *")}</Text>
              <Select
                {...listboxProps()}
                testID="provider-add-sdk"
                accessibilityLabel={t("接口协议", "Protocol")}
                items={options}
                value={sdk()}
                disabled={p.busy}
                onOpenChange={(e) => open.set(e.open)}
                onChange={({ value }) => {
                  const item = options.find((option) => option.value === value);
                  if (!item || item.value === sdk()) return;
                  sdk.set(item.value);
                  patch({ protocol: item.api });
                }}
                renderItem={(item) => <OptionRow item={item} />}
                trigger={
                  <SettingsTrigger
                    title={options.find((item) => item.value === sdk())?.title ?? options[0].title}
                  />
                }
              />
            </View>
            <AddField
              field="base-url"
              label={t("API 代理地址 *", "API proxy URL *")}
              placeholder="https://your-proxy-url.com/v1"
              hint={urlHint}
              error={baseError()}
              value={draft().baseURL}
              disabled={p.busy}
              change={(baseURL) => {
                baseError.set("");
                patch({ baseURL });
              }}
            />
            <AddField
              field="api-key"
              label={keyLabel}
              value={secret()}
              disabled={p.busy}
              change={(value) => secret.set(value)}
              placeholder={`${draft().displayName?.trim() || draft().id.trim() || "Provider"} ${keyLabel}`}
            />
          </View>
        </Scroll>
        <View class="flex-row justify-end gap-2">
          <Button
            testID="provider-add-cancel"
            variant="ghost"
            disabled={p.busy}
            label={t("取消", "Cancel")}
            onPress={close}
          />
          <Button
            testID="provider-add-create"
            variant="primary"
            busy={p.busy}
            disabled={p.busy || p.offline || !valid()}
            label={
              p.busy ? t("正在保存…", "Saving…") : initial ? t("保存", "Save") : t("创建", "Create")
            }
            onPress={submit}
          />
        </View>
      </View>
      <DialogNotice />
    </Dialog>
  );
}
