import { DialogNotice } from "../../ui/notice-toast";
import { InfoIcon } from "./ability-icons";
import { computed, Scroll, signal, Text, View } from "nsh";
import { Dialog } from "../../../components/native/dialog";
import { Checkbox, Input, Select } from "nsh/base";
import {
  backdrop,
  Button,
  checkboxLook,
  CheckboxMark,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  Press,
  inputLook,
  Toggle,
} from "../../../components/gallery-ui";
import {
  listboxPopup,
  listboxPopupStarting,
  optionClass,
  OptionRow,
  Picker,
} from "../../../components/gallery-ui/look/listbox";
import { modalEscape } from "../../../components/native/modal-escape";
import type { ProviderModel } from "../../../shared/providers";
import { type PageProps, translator } from "../../pages/layout";
import {
  changeLevel,
  defaultWire,
  type Entry,
  formatCapacity,
  geminiLevels,
  levels,
  modelErrors,
  nextLevel,
  parseCapacity,
  reasoningError,
  validWire,
  withInputs,
} from "./model-draft";

interface Props {
  store: PageProps["store"];
  compact: boolean;
  api: string;
  model?: ProviderModel;
  ids: string[];
  busy?: boolean;
  onSave: (model: ProviderModel) => void;
  onClose: () => void;
  onRemove: () => void;
}

function ErrorText(p: { message?: string }) {
  return (
    <If when={p.message}>
      <Text style={{ ...dialogText(), color: colors.danger }}>{p.message}</Text>
    </If>
  );
}

function ModelField(p: {
  field: string;
  label: string;
  initial: string;
  placeholder: string;
  error?: string;
  normalize?: (text: string) => string;
  update: (text: string) => void;
}) {
  const text = signal(p.initial);
  const edit = (value: string) => {
    text.set(value);
    p.update(value);
  };
  return (
    <View style={{ gap: 5, minWidth: 0, flexGrow: 1, flexBasis: 140 }}>
      <Text style={dialogText()}>{p.label}</Text>
      <Input
        testID={`model-${p.field}`}
        value={text()}
        accessibilityLabel={p.label}
        placeholder={p.placeholder}
        onChange={({ value }) => edit(value)}
        onBlur={() => {
          if (p.normalize) {
            const next = p.normalize(text());
            if (next !== text()) edit(next);
          }
        }}
        {...inputLook({ invalid: () => !!p.error })}
      />
      <ErrorText message={p.error} />
    </View>
  );
}

function Reasoning(p: {
  t: ReturnType<typeof translator>;
  fixed: boolean;
  entries?: Entry[];
  defaults?: Entry[];
  write: (rows?: Entry[]) => void;
}) {
  const t = p.t;
  const help = signal(false);
  const choices = p.fixed ? geminiLevels : levels;
  const rows = () => p.entries ?? [];
  const used = () => rows().map(([level]) => level);
  const next = () => nextLevel(choices, used());
  const error = () => reasoningError(rows(), p.fixed);
  const title = t("推理等级", "Reasoning levels");
  const levelTitle = t("档位", "Level");
  const valueTitle = t("API 参数值", "API value");
  const replace = (index: number, entry: Entry) =>
    p.write(rows().map((row, i) => (i === index ? entry : row)));
  return (
    <View style={{ gap: 8 }}>
      <View class="flex-row items-center gap-2">
        <Text style={dialogText()}>{title}</Text>
        <Press testID="reasoning-info" hitSlop={6} accessibilityLabel={t("推理等级说明", "About reasoning levels")}
          onPress={() => help.set(!help())}><InfoIcon /></Press>
        <View style={{ flex: 1 }} />
        <Toggle
          label={title}
          value={p.entries !== undefined}
          onChange={(on) =>
            p.write(
              on
                ? p.defaults ?? [
                    ["low", "low"],
                    ["medium", "medium"],
                    ["high", "high"],
                  ]
                : undefined,
            )
          }
        />
      </View>
      <If when={help()}>
        <Text style={dialogText()}>
          {t(
            "API 参数值会写入请求的推理强度字段（如 OpenAI 的 reasoning_effort），默认与档位名相同；如有不同，以模型提供商的 API 文档为准。只有模型支持关闭思考时才添加 Off。它的参数值可以留空：留空时发送 API 协议自带的关闭指令，协议没有则不发送；填写后，接受参数值的协议会原样发送。",
            "The API value is sent in the request's reasoning-effort field, such as OpenAI's reasoning_effort. It defaults to the level name; where the model provider's API documentation specifies a different value, follow it. Add Off only for a model that can turn reasoning off. Its API value is optional: when empty, the API protocol's own off instruction is sent, if the protocol has one; when set, protocols that accept a value send it as written.",
          )}
        </Text>
      </If>
      <If when={p.entries !== undefined}>
        <If when={rows().length > 0}>
          <View class="flex-row items-center gap-2">
            <Text style={{ ...dialogText(), width: 106 }}>{levelTitle}</Text>
            <Text style={dialogText()}>{valueTitle}</Text>
          </View>
        </If>
        <Each of={rows().map((_, index) => index)} key={(index) => index}>
          {(position) => {
            const index = position();
            const current = () => rows()[index] ?? (["", null] as Entry);
            const level = () => current()[0];
            const wire = () => current()[1];
            const open = signal(false);
            const typing = signal<string | undefined>(undefined);
            const items = () =>
              [
                ...(choices.includes(level()) ? [] : [level()]),
                ...choices.filter((key) => key === level() || !used().includes(key)),
              ].map((value) => ({ value, title: value }));
            return (
              <View class="flex-row items-center gap-2">
                <Select
                  items={items()}
                  value={level()}
                  accessibilityLabel={`${levelTitle} ${index + 1}`}
                  onChange={({ value }) => {
                    if (typeof value === "string")
                      replace(index, changeLevel(current(), value, p.fixed));
                  }}
                  onOpenChange={({ open: shown }) => open.set(shown)}
                  offset={4}
                  margin={8}
                  popupStyle={listboxPopup()}
                  popupStartingStyle={listboxPopupStarting()}
                  backdropStyle={backdrop()}
                  itemClass={optionClass}
                  trigger={<Picker title={level()} open={open()} style={{ width: 106 }} />}
                  renderItem={(item) => <OptionRow item={item} />}
                />
                <Input
                  value={typing() ?? (typeof wire() === "string" ? String(wire()) : "")}
                  disabled={p.fixed}
                  accessibilityLabel={`${level()} ${valueTitle}`}
                  placeholder={level() === "off" ? t("可选", "Optional") : level()}
                  onChange={({ value }) => {
                    typing.set(value);
                    replace(index, [level(), value.trim() || defaultWire(level())]);
                  }}
                  onBlur={() => {
                    typing.set(undefined);
                    if (!validWire(current())) replace(index, [level(), defaultWire(level())]);
                  }}
                  {...inputLook({
                    style: { flex: 1, minWidth: 0 },
                    invalid: () => !validWire(current()),
                  })}
                />
                <Button
                  size="small"
                  variant="ghost"
                  label="×"
                  accessibilityLabel={`${t("删除档位", "Delete level")} ${level()}`}
                  onPress={() => p.write(rows().filter((_, i) => i !== index))}
                />
              </View>
            );
          }}
        </Each>
        <ErrorText
          message={
            error() === "fixed"
              ? t(
                  "此 API 协议仅接受 minimal、low、medium、high 和 xhigh 档位，且每个档位的 API 参数值须与档位名称相同。请修改或删除其他档位。",
                  "This API protocol accepts only the minimal, low, medium, high, and xhigh levels, each with its level name as the API value. Change or remove the other levels.",
                )
              : error() === "value"
                ? t(
                    "Off 以外的档位都需要填写 API 参数值，且参数值不能为空字符串。",
                    "Every level besides Off needs an API value, and no value can be empty.",
                  )
                : error() === "missing"
                  ? t(
                      "至少添加一个 Off 以外的档位；不需要思考请关闭推理等级。",
                      "Add at least one level besides Off, or turn reasoning levels off.",
                    )
                  : undefined
          }
        />
        <Button
          variant="secondary"
          label={t("添加档位", "Add level")}
          disabled={!next()}
          onPress={() => {
            const level = next();
            if (level) p.write([...rows(), [level, defaultWire(level)]]);
          }}
        />
      </If>
    </View>
  );
}

export function ModelDialog(p: Props) {
  const t = translator(p.store);
  const removing = signal(false);
  const native = p.api === "deepseek";
  const fixed = p.api === "google-generative-ai";
  const title = p.model ? t("编辑模型", "Edit model") : t("添加模型", "Add model");
  const initial: ProviderModel =
    p.model ?? (native ? { id: "", inputModalities: ["text", "image"] } : { id: "" });
  const model = signal<ProviderModel>(initial);
  const patch = (key: string, value: unknown) => {
    const next = { ...model() };
    if (value === undefined) delete next[key];
    else next[key] = value;
    model.set(next);
  };
  const attempted = signal(false);
  const errors = computed(() => modelErrors(model(), p.ids));
  const entries = computed(() => {
    const value = model().reasoningEfforts;
    return typeof value === "object" && !Array.isArray(value)
      ? Object.entries(value ?? {})
      : undefined;
  });
  const inputs = () => {
    const types = native ? model().inputModalities : model().input;
    return types?.length ? types : ["text"];
  };
  const close = () => {
    if (!p.busy) p.onClose();
  };
  modalEscape(() => true, close);
  const save = () => {
    if (p.busy) return;
    attempted.set(true);
    if (
      Object.values(errors()).some(Boolean) ||
      (!native && entries() && reasoningError(entries()!, fixed))
    )
      return;
    p.onSave({ ...model(), id: model().id.trim() });
  };
  const normalize = (text: string) => {
    const value = parseCapacity(text);
    return native && !Number.isNaN(value) ? formatCapacity(value) : text;
  };
  const pair = { flexDirection: "row", gap: 12, flexWrap: "wrap" } as const;
  return (
    <Dialog
      open
      role="dialog"
      accessibilityLabel={title}
      animation="fade"
      closeOnEscape={!p.busy}
      closeOnBackdropPress={!p.busy}
      closeOnSwipe={!p.busy}
      onOpenChange={({ open }) => {
        if (!open) close();
      }}
      backdropStyle={backdrop()}
      style={{ margin: "auto", width: 520, maxWidth: p.compact ? "96%" : "90%", maxHeight: "90%" }}
    >
      <View style={{ ...dialogCard(), maxHeight: "100%" }}>
        <Text style={dialogTitle()}>{title}</Text>
        <Scroll keyboardShouldPersistTaps="handled" style={{ flexShrink: 1, minHeight: 0 }}>
          <View style={{ gap: 14, padding: 4 }}>
            <View style={pair}>
              <ModelField
                field="id"
                label={t("模型 ID", "Model ID")}
                initial={initial.id}
                placeholder={t("模型 ID", "Model ID")}
                normalize={(text) => (native ? text.trim() : text)}
                update={(value) => patch("id", value)}
                error={
                  !attempted()
                    ? undefined
                    : errors().id === "required"
                      ? t("模型 ID 不能为空。", "Model ID is required.")
                      : errors().id
                        ? t("模型 ID 不能重复。", "Model ID must be unique.")
                        : undefined
                }
              />
              <ModelField
                field="name"
                label={t("显示名称", "Display name")}
                initial={typeof initial.name === "string" ? initial.name : ""}
                placeholder={t("留空时使用模型 ID", "Uses the model ID when empty")}
                update={(value) => patch("name", value || undefined)}
                error={
                  attempted() && errors().name
                    ? t("显示名称不能为空。", "Display name cannot be empty.")
                    : undefined
                }
              />
            </View>
            <View style={pair}>
              <ModelField
                field="contextWindow"
                label={t("上下文窗口", "Context window")}
                initial={formatCapacity(initial.contextWindow)}
                placeholder={native ? t("使用提供商默认值", "Uses the provider default") : "1M"}
                normalize={normalize}
                update={(value) => patch("contextWindow", parseCapacity(value))}
                error={
                  attempted() && errors().contextWindow
                    ? t(
                        "上下文窗口必须是正数，例如 131072、256K 或 1M。",
                        "Context window must be a positive count, like 131072, 256K, or 1M.",
                      )
                    : undefined
                }
              />
              <ModelField
                field="maxTokens"
                label={t("最大输出 token 数", "Max output tokens")}
                initial={formatCapacity(initial.maxTokens)}
                placeholder={native ? t("使用提供商默认值", "Uses the provider default") : "128K"}
                normalize={normalize}
                update={(value) => patch("maxTokens", parseCapacity(value))}
                error={
                  attempted() && errors().maxTokens
                    ? t(
                        "最大输出 token 数必须是正数，例如 8192、64K 或 1M。",
                        "Max output tokens must be a positive count, like 8192, 64K, or 1M.",
                      )
                    : undefined
                }
              />
            </View>
            <Text style={dialogText()}>{t("输入类型", "Input types")}</Text>
            <View class="flex-row items-center gap-4">
              <Each of={["text", "image"]} key={(item) => item}>
                {(item) => {
                  const checked = () => inputs().includes(item());
                  return (
                    <Checkbox
                      checked={checked()}
                      disabled={checked() && inputs().length === 1}
                      onChange={({ checked: on }) =>
                        model.set(
                          withInputs(
                            model(),
                            native,
                            ["text", "image"].filter((type) =>
                              type === item() ? on : inputs().includes(type),
                            ),
                          ),
                        )
                      }
                      style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                      {...checkboxLook()}
                      indicator={<CheckboxMark mark={checked() ? "check" : null} />}
                    >
                      <Text style={dialogText()}>
                        {item() === "text" ? t("文本", "Text") : t("图片", "Image")}
                      </Text>
                    </Checkbox>
                  );
                }}
              </Each>
            </View>
            <If when={!native}>
              <Reasoning
                t={t}
                fixed={fixed}
                entries={entries()}
                defaults={initial.reasoningEfforts ? Object.entries(initial.reasoningEfforts) : undefined}
                write={(rows) =>
                  patch("reasoningEfforts", rows ? Object.fromEntries(rows) : false)
                }
              />
            </If>
          </View>
        </Scroll>
        <View class="flex-row justify-end gap-2">
          <If when={p.model}>
            <Button variant={removing() ? "danger" : "ghost"} disabled={p.busy}
              label={removing() ? t("确认删除", "Confirm") : t("删除", "Delete")}
              onPress={() => removing() ? p.onRemove() : removing.set(true)} />
          </If>
          <Button
            variant="secondary"
            label={t("取消", "Cancel")}
            disabled={p.busy}
            onPress={close}
          />
          <Button
            testID="model-save"
            variant="primary"
            label={t("保存", "Save")}
            disabled={p.busy}
            busy={p.busy}
            onPress={save}
          />
        </View>
      </View>
      <DialogNotice />
    </Dialog>
  );
}
