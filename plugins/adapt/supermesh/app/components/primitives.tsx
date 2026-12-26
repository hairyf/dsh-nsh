import { Canvas, Image, Scroll, signal, Text, View, type JSX, type ViewStyle } from "nsh";
import { Button as BaseButton, Checkbox, Dialog, Input, Menu } from "nsh/base";
import { createQuery } from "nsh-query";
import {
  alpha,
  backdrop,
  Button,
  buttonLabel,
  buttonLook,
  type ButtonSize,
  type ButtonVariant,
  checkboxLook,
  CheckboxMark,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  fieldLook,
  fieldText,
  Icon,
  inputLook,
  isDark,
  menuPopup,
  Press,
  Segmented,
  Spinner,
  Toggle,
} from "../../../../../client/components/gallery-ui/index";
import { Action, Separator } from "../../../../../client/app/features/sessions/controls";
import { Markdown } from "../../../../../client/components/longbridge/markdown";
import { getApiSupermeshImageDataUrl, getBoundSupermeshStore } from "../apis";
import { keys } from "../config/query-keys";

export {
  alpha,
  backdrop,
  Button,
  buttonLabel,
  buttonLook,
  Checkbox,
  checkboxLook,
  CheckboxMark,
  colors,
  Dialog,
  dialogCard,
  dialogText,
  dialogTitle,
  fieldLook,
  fieldText,
  Icon,
  Input,
  inputLook,
  isDark,
  Markdown,
  Menu,
  menuPopup,
  MenuAction,
  Press,
  Segmented,
  Separator,
  Spinner,
  Toggle,
};
export { Action as MenuItem };
export type { ButtonSize, ButtonVariant };

function MenuAction(props: { label: string; checked?: boolean; danger?: boolean; disabled?: boolean; onSelect: () => void }) {
  return <Action label={props.label} checked={props.checked} danger={props.danger} disabled={props.disabled} onSelect={props.onSelect} />;
}

export type SmTone = "neutral" | "info" | "success" | "warn" | "danger" | "quiet" | "outline";

export function smColor(kind: "blue" | "green" | "amber" | "red" | "purple" | "muted"): string {
  const dark = isDark();
  switch (kind) {
    case "blue": return dark ? "#60a5fa" : "#2563eb";
    case "green": return dark ? "#4ade80" : "#16a34a";
    case "amber": return dark ? "#fbbf24" : "#d97706";
    case "red": return dark ? "#f87171" : "#dc2626";
    case "purple": return dark ? "#c084fc" : "#9333ea";
    case "muted": return colors.muted;
  }
}

export function smTint(kind: "blue" | "green" | "amber" | "red" | "purple" | "muted", opacity = 0.12): string {
  return alpha(smColor(kind), opacity);
}

/** 1:1 replacement for `@deepseek-ai/dsh-client-ui-primitives` <Tag> */
export function Tag(props: { tone?: SmTone; style?: ViewStyle; children: any }) {
  const tone = () => props.tone ?? "neutral";
  const bg = () => {
    switch (tone()) {
      case "info": return smTint("blue", 0.13);
      case "success": return smTint("green", 0.13);
      case "warn": return smTint("amber", 0.14);
      case "danger": return smTint("red", 0.13);
      case "outline": return "transparent";
      case "quiet": return "transparent";
      default: return alpha(colors.text, 0.06);
    }
  };
  const fg = () => {
    switch (tone()) {
      case "info": return smColor("blue");
      case "success": return smColor("green");
      case "warn": return smColor("amber");
      case "danger": return smColor("red");
      case "quiet": return colors.faint;
      default: return colors.muted;
    }
  };
  return (
    <View style={[
      {
        paddingHorizontal: tone() === "quiet" ? 2 : 7,
        height: 20,
        borderRadius: 6,
        justifyContent: "center",
        alignSelf: "flex-start",
        backgroundColor: bg(),
        borderWidth: tone() === "outline" ? 1 : 0,
        borderColor: tone() === "outline" ? colors.border : undefined,
      },
      props.style ?? null,
    ]}>
      <Text style={{ fontSize: 11, fontWeight: "500", color: fg(), numberOfLines: 1 }}>
        {typeof props.children === "string" || typeof props.children === "number" ? String(props.children) : props.children}
      </Text>
    </View>
  );
}

/** Button with chevron-down strictly on the RIGHT side */
export function DropdownButton(props: {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  busy?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: ViewStyle;
  onPress?: () => void;
}) {
  const variant = () => props.variant ?? "secondary";
  const options = {
    size: () => props.size,
    disabled: () => props.disabled,
    busy: () => props.busy,
    style: () => props.style,
  };
  const look = buttonLook(variant, options);
  return (
    <BaseButton
      onPress={() => !props.busy && props.onPress?.()}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      {...look}
    >
      <If when={!!props.busy}><Spinner size={12} tint={colors.muted} /></If>
      <Text style={[buttonLabel(variant, options), { numberOfLines: 1, flexShrink: 1 }]}>{props.label}</Text>
      <Icon name="chevron-down" size={13} tint={colors.muted} />
    </BaseButton>
  );
}

/** 1:1 replacement for `@deepseek-ai/dsh-client-ui-primitives` <Switch> */
export function SmSwitch(props: {
  checked: boolean;
  disabled?: boolean;
  label?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <View style={{ opacity: props.disabled ? 0.5 : 1, pointerEvents: props.disabled ? "none" : "auto" }}>
      <Toggle value={props.checked} label={props.label} onChange={props.onChange} />
    </View>
  );
}

/** 1:1 replacement for `@deepseek-ai/dsh-client-ui-primitives` <Modal> */
export function Modal(props: {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  closeLabel?: string;
  width?: number;
  footer?: JSX.Element;
  children?: JSX.Element;
}) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={({ open }) => { if (!open) props.onClose(); }}
      backdropStyle={backdrop()}
      style={dialogCard(props.width ?? 520)}
    >
      <If when={!!props.title}><Text style={dialogTitle()}>{props.title!}</Text></If>
      <If when={!!props.description}><Text style={dialogText()}>{props.description!}</Text></If>
      {props.children}
      <If when={!!props.footer}>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          {props.footer}
        </View>
      </If>
    </Dialog>
  );
}

/** ModelSelectionValue compatible with `dsh-unified-model` */
export interface ModelSelectionValue {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

export interface ModelCatalogLike {
  default?: { provider?: string; model?: string };
  groups: readonly {
    id: string;
    name?: string;
    models: readonly {
      id: string;
      name?: string;
      label?: string;
      reasoning?: { efforts?: readonly { id: string; name?: string }[] };
    }[];
  }[];
}

/** Clean NSH model + reasoning effort picker mirroring `dsh-unified-model` */
export function ModelSelect(props: {
  catalog: ModelCatalogLike;
  value: ModelSelectionValue | null;
  pending?: boolean | null;
  disabled?: boolean;
  loading?: boolean;
  error?: string | null;
  variant?: "outline" | "ghost" | "secondary";
  reasoningSlider?: { closeOnCommit?: boolean };
  onReload?: () => void;
  onChange: (selection: ModelSelectionValue) => Promise<boolean> | void;
}) {
  const open = signal(false);
  const selProvider = signal(props.value?.provider ?? "");
  const selModel = signal(props.value?.model ?? "");
  const selEffort = signal(props.value?.reasoningEffort ?? "");

  const groups = () => props.catalog?.groups ?? [];
  const labelText = () => {
    const v = props.value;
    if (!v?.provider || !v?.model) return "选择模型";
    const g = groups().find(x => x.id === v.provider);
    const m = g?.models.find(x => x.id === v.model);
    const name = m?.name || m?.label || v.model;
    const eff = m?.reasoning?.efforts?.find(e => e.id === v.reasoningEffort);
    const effText = eff?.name || (v.reasoningEffort === "off" ? "关闭" : v.reasoningEffort || "默认");
    return `${name} ${effText}`;
  };
  const currentModel = () => {
    const p = selProvider() || props.value?.provider;
    const m = selModel() || props.value?.model;
    return groups().find(x => x.id === p)?.models.find(x => x.id === m);
  };
  const efforts = () => currentModel()?.reasoning?.efforts ?? [];

  return (
    <>
      <DropdownButton
        size="small"
        variant={props.variant === "ghost" ? "ghost" : "secondary"}
        label={labelText()}
        disabled={props.disabled}
        busy={props.loading}
        onPress={() => {
          selProvider.set(props.value?.provider ?? "");
          selModel.set(props.value?.model ?? "");
          selEffort.set(props.value?.reasoningEffort ?? "");
          open.set(true);
        }}
      />
      <Modal
        open={open()}
        onClose={() => open.set(false)}
        title="选择模型与思考等级"
        width={520}
        footer={
          <>
            <If when={!!props.onReload}>
              <Button size="small" variant="ghost" label="刷新" onPress={() => props.onReload?.()} />
            </If>
            <Button size="small" variant="ghost" label="取消" onPress={() => open.set(false)} />
            <Button
              size="small"
              label="确认"
              disabled={!(selProvider() || props.value?.provider) || !(selModel() || props.value?.model)}
              onPress={() => {
                const next: ModelSelectionValue = {
                  provider: selProvider() || props.value!.provider,
                  model: selModel() || props.value!.model,
                  ...(selEffort() ? { reasoningEffort: selEffort() } : {}),
                };
                void props.onChange(next);
                open.set(false);
              }}
            />
          </>
        }
      >
        <View style={{ gap: 12 }}>
          <If when={!!props.error}>
            <Text style={{ fontSize: 12, color: smColor("red") }}>{props.error!}</Text>
          </If>
          <Scroll style={{ maxHeight: 320 }}>
            <View style={{ gap: 12 }}>
              <Each of={[...groups()]} key={g => g.id}>
                {group => (
                  <View style={{ gap: 6 }}>
                    <Text style={{ fontSize: 11, fontWeight: "600", color: colors.faint }}>{group().name || group().id}</Text>
                    <View style={{ borderRadius: 10, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
                      <Each of={[...group().models]} key={m => `${group().id}:${m.id}`}>
                        {(m, idx) => {
                          const active = () => (selProvider() || props.value?.provider) === group().id && (selModel() || props.value?.model) === m().id;
                          return (
                            <Press
                              onPress={() => {
                                selProvider.set(group().id);
                                selModel.set(m().id);
                                const list = m().reasoning?.efforts ?? [];
                                if (list.length === 0) selEffort.set("");
                                else if (!list.some(e => e.id === selEffort())) selEffort.set(list[0].id);
                              }}
                              style={{
                                borderTopWidth: idx() === 0 ? 0 : 1,
                                borderTopColor: colors.line,
                                paddingHorizontal: 12,
                                paddingVertical: 10,
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                backgroundColor: active() ? smTint("blue", 0.08) : "transparent",
                              }}
                            >
                              <Text style={{ fontSize: 13, fontWeight: active() ? "600" : "400", color: colors.text }}>
                                {m().name || m().label || m().id}
                              </Text>
                              <If when={active()}><Icon name="check" size={14} tint={smColor("blue")} /></If>
                            </Press>
                          );
                        }}
                      </Each>
                    </View>
                  </View>
                )}
              </Each>
            </View>
          </Scroll>
          <If when={efforts().length > 0}>
            <View style={{ gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: colors.line }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>思考等级</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <Button size="small" variant={selEffort() === "off" ? "primary" : "secondary"} label="关闭" onPress={() => selEffort.set("off")} />
                <Each of={[...efforts()]} key={e => e.id}>
                  {e => (
                    <Button size="small" variant={selEffort() === e().id ? "primary" : "secondary"} label={e().name || e().id} onPress={() => selEffort.set(e().id)} />
                  )}
                </Each>
              </View>
            </View>
          </If>
        </View>
      </Modal>
    </>
  );
}

/** Image loader supporting authenticated `/api/supermesh/...` paths via `dsh/http` dataUrl */
export function SupermeshImage(props: { url: string; caption?: string; height?: number; style?: ViewStyle }) {
  const zoomOpen = signal(false);
  const isRemote = () => /^https?:\/\//i.test(props.url) || props.url.startsWith("data:");
  const query = createQuery<{ dataUrl?: string }>(() => ({
    queryKey: ["supermesh", "image", props.url] as const,
    queryFn: () => getApiSupermeshImageDataUrl(props.url),
    enabled: !isRemote() && props.url.startsWith("/api/supermesh/"),
    staleTime: 5 * 60_000,
  }));
  const src = () => isRemote() ? props.url : query.data?.dataUrl;

  return (
    <>
      <Press
        onPress={() => { if (src()) zoomOpen.set(true); }}
        style={{
          borderRadius: 10,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.well,
          height: props.height ?? 140,
          justifyContent: "center",
          alignItems: "center",
          ...(props.style ?? {}),
        }}
      >
        <If when={!!src()} else={
          <If when={!query.error} else={<Text style={{ fontSize: 11, color: colors.faint }}>{props.caption || "Image error"}</Text>}>
            <Spinner size={16} tint={colors.muted} />
          </If>
        }>
          <Image src={src()!} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
        </If>
      </Press>
      <Modal open={zoomOpen()} onClose={() => zoomOpen.set(false)} title={props.caption} width={820}
        footer={<Button variant="secondary" label="关闭" onPress={() => zoomOpen.set(false)} />}>
        <If when={!!src()}>
          <View style={{ height: 480, width: "100%", backgroundColor: colors.well, borderRadius: 10, overflow: "hidden" }}>
            <Image src={src()!} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          </View>
        </If>
      </Modal>
    </>
  );
}

/** Markdown wrapper reading the bound DshStore automatically */
export function SmMarkdown(props: { text: string }) {
  const store = getBoundSupermeshStore();
  if (!store) return <Text style={{ fontSize: 13, color: colors.text, lineHeight: 24 }}>{props.text}</Text>;
  return <Markdown text={props.text} store={store} density="detail" />;
}

/** Numeric field matching upstream `NumericControl` */
export function UnitNumberInput(props: {
  value: number;
  unit: string;
  min: number;
  max: number;
  disabled?: boolean;
  accessibilityLabel?: string;
  onChange: (next: number) => void;
}) {
  const invalid = () => !Number.isInteger(props.value) || props.value < props.min || props.value > props.max;
  return (
    <View style={{ alignItems: "flex-end", gap: 3, flexShrink: 0 }}>
      <View style={{
        width: 112,
        height: 32,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: invalid() && !props.disabled ? smColor("red") : colors.border,
        backgroundColor: colors.surface,
        paddingHorizontal: 10,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        opacity: props.disabled ? 0.6 : 1,
      }}>
        <Input
          value={Number.isFinite(props.value) ? String(props.value) : ""}
          accessibilityLabel={props.accessibilityLabel}
          disabled={props.disabled}
          onChange={({ value }) => {
            const trimmed = value.trim();
            if (trimmed === "") props.onChange(Number.NaN);
            else {
              const n = Number(trimmed);
              props.onChange(Number.isFinite(n) ? n : Number.NaN);
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            color: colors.text,
            textAlign: "left",
            fontVariant: ["tabular-nums"],
            backgroundColor: "transparent",
            borderWidth: 0,
            padding: 0,
          }}
        />
        <Text style={{ fontSize: 12, color: colors.faint, flexShrink: 0 }}>{props.unit}</Text>
      </View>
      <If when={invalid() && !props.disabled}>
        <Text style={{ fontSize: 11, color: smColor("red") }}>{`${props.min}–${props.max}`}</Text>
      </If>
    </View>
  );
}

/** Crisp ECG/activity pulse icon (never use gallery-ui "diagnostics" warning triangle!) */
export function PulseIcon(props: { size?: number; tint?: string }) {
  const size = props.size ?? 16;
  return (
    <Canvas
      style={{ width: size, height: size, flexShrink: 0, pointerEvents: "none" }}
      draw={(c, { width, height }) => {
        c.clearRect(0, 0, width, height);
        c.save();
        c.scale(width / 24, height / 24);
        c.strokeStyle = props.tint ?? colors.text;
        c.lineWidth = 2;
        c.lineCap = "round";
        c.lineJoin = "round";
        c.beginPath();
        c.moveTo(2, 12);
        c.lineTo(6, 12);
        c.lineTo(9, 5);
        c.lineTo(14, 19);
        c.lineTo(17, 12);
        c.lineTo(22, 12);
        c.stroke();
        c.restore();
      }}
    />
  );
}
export { keys };
