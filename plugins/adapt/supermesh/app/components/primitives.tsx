import { CloseIcon, ChevrondownIcon } from "./icons";
import { DialogNotice } from "../../../../../client/app/ui/notice-toast";
import { PaletteDialog } from "../../../../../client/app/ui/palette";
import { useTranslation } from "../hooks/use-translation";
import { viewport as windowSize } from "../../../../../client/components/native/zoom";
import { Canvas, computed, Image, signal, Text, View, type JSX, type ViewStyle } from "nsh";
import { Dialog } from "../../../../../client/components/native/dialog";
import { Button as BaseButton, Checkbox, Input, Menu } from "nsh/base";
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
  testID?: string;
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: ViewStyle;
  onPress?: () => void;
}) {
  const variant = () => props.variant ?? "secondary";
  const options = {
    size: () => props.size,
    disabled: () => props.disabled,
    style: () => props.style,
  };
  const look = buttonLook(variant, options);
  return (
    <BaseButton
      testID={props.testID}
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      {...look}
    >
      <Text style={[buttonLabel(variant, options), { numberOfLines: 1, flexShrink: 1 }]}>{props.label}</Text>
      <ChevrondownIcon size={14} color={colors.muted} />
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
  height?: number;
  footer?: JSX.Element;
  children?: JSX.Element;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      animation="fade"
      accessibilityLabel={props.title}
      open={props.open}
      onOpenChange={({ open }) => { if (!open) props.onClose(); }}
      backdropStyle={backdrop()}
      style={{ ...dialogCard(props.width ?? 380), maxWidth: windowSize().width - 48, maxHeight: windowSize().height - 48,
        height: props.height, borderWidth: 0, padding: 24, paddingTop: 22, gap: 20 }}
    >
      <View style={{ gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ ...dialogTitle(), flex: 1, fontSize: 16, lineHeight: 24, fontWeight: "500" }}>{props.title ?? ""}</Text>
          <BaseButton accessibilityLabel={props.closeLabel ?? t("commonClose")} onPress={props.onClose}
            {...buttonLook(() => "ghost", { style: () => ({ width: 28, height: 28, padding: 0, paddingHorizontal: 0 }) })}>
            <CloseIcon size={14} color={colors.muted} />
          </BaseButton>
        </View>
        <If when={!!props.description}>
          <Text style={{ ...dialogText(), fontSize: 14, lineHeight: 22, color: colors.text }}>{props.description!}</Text>
        </If>
      </View>
      {props.children}
      <If when={!!props.footer}>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          {props.footer}
        </View>
      </If>
      <If when={props.open}><DialogNotice /></If>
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
  failures?: readonly { name: string; message: string }[];
  groups: readonly {
    id: string;
    name?: string;
    models: readonly {
      id: string;
      name?: string;
      label?: string;
      reasoning?: { defaultEffort?: string; efforts?: readonly { id: string; name?: string }[] };
    }[];
  }[];
}

/** Keep the selection local until Confirm. The shared palette owns navigation and dismissal. */
export function ModelSelect(props: {
  testID: string;
  catalog?: ModelCatalogLike;
  value: ModelSelectionValue | null;
  disabled?: boolean;
  loading?: boolean;
  error?: string | null;
  onReload: () => void;
  onChange: (selection: ModelSelectionValue) => void;
}) {
  const { t } = useTranslation();
  const open = signal(false);
  const draft = signal<ModelSelectionValue | null>(null);
  const close = () => open.set(false);
  const groups = () => props.catalog?.groups ?? [];
  const labelText = () => {
    const v = props.value;
    if (!v?.provider || !v?.model) return t("modelTriggerFallback");
    const m = groups().find(g => g.id === v.provider)?.models.find(x => x.id === v.model);
    const name = m?.name || m?.label || v.model;
    const effort = v.reasoningEffort ?? m?.reasoning?.defaultEffort;
    if (!effort && !m?.reasoning?.efforts?.length) return name;
    const level = m?.reasoning?.efforts?.find(e => e.id === effort);
    return `${name} ${level?.name || (effort === "off" ? t("modelOff") : effort || t("modelEffortDefault"))}`;
  };
  const failure = () => props.catalog?.failures?.[0];
  const status = () => {
    if (props.loading) return t("modelStatusLoading");
    if (props.error) return props.error;
    const failed = failure();
    if (failed) return t("modelGroupFailed", { name: failed.name, message: failed.message });
    return rows().length ? "" : t("modelEmpty");
  };
  const rows = computed(() => {
    if (props.loading || props.error) return [];
    const value = draft();
    return groups().flatMap(group => group.models.map(model => ({
      id: JSON.stringify([group.id, model.id]), provider: group.id, providerName: group.name, modelId: model.id,
      label: model.name || model.label || model.id, keywords: [group.name || group.id, group.id, model.id],
      checked: value?.provider === group.id && value.model === model.id,
      reasoning: model.reasoning,
    })));
  });
  const current = computed(() => rows().find(row => row.checked));
  const efforts = () => current()?.reasoning?.efforts ?? [];
  // A refresh can remove the selected model or replace its levels. Never submit a stale id.
  const defaultEffort = () => efforts().find(e => e.id === current()?.reasoning?.defaultEffort)?.id;
  const effort = () => efforts().find(e => e.id === draft()?.reasoningEffort)?.id;
  function select(id: string) {
    const row = rows().find(item => item.id === id);
    if (!row || row.checked || props.disabled) return;
    draft.set({ provider: row.provider, model: row.modelId, reasoningEffort: row.reasoning?.defaultEffort });
  }
  function setEffort(reasoningEffort?: string) {
    const value = draft();
    if (value && current() && !props.disabled) draft.set({ ...value, reasoningEffort });
  }
  function confirm() {
    const row = current();
    if (!row || props.disabled || !open()) return;
    const reasoningEffort = effort();
    props.onChange({ provider: row.provider, model: row.modelId, ...(reasoningEffort ? { reasoningEffort } : {}) });
    close();
  }
  return <>
    <DropdownButton testID={props.testID} size="small" variant="secondary" style={{ maxWidth: "100%", flexShrink: 1 }}
      label={labelText()} disabled={props.disabled} onPress={() => {
        draft.set(props.value);
        open.set(true);
      }} />
    <If when={open()}>
      <PaletteDialog kind="model" zh={getBoundSupermeshStore()?.settings().lang === "zh-CN"}
        rows={rows()} select={select} close={close} status={status()} loading={props.loading}
        disabled={props.disabled} retryID="supermesh-model-refresh"
        footer={() => (
          <View testID="supermesh-model-footer" class="gap-2 border-t border-border px-3 py-2">
            <If when={efforts().length > 0}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t("modelMenuEffort")}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <If when={!defaultEffort()}>
                  <Button size="small" variant="secondary" label={t("modelEffortDefault")} selected={!effort()}
                    disabled={props.disabled} onPress={() => setEffort()} />
                </If>
                <Each of={[...efforts()]} key={e => e.id}>
                  {e => (
                    <Button testID={`supermesh-effort-${e().id}`} size="small" variant="secondary"
                      label={e().name || (e().id === "off" ? t("modelOff") : e().id)}
                      selected={(effort() ?? defaultEffort()) === e().id} disabled={props.disabled}
                      onPress={() => setEffort(e().id)} />
                  )}
                </Each>
              </View>
            </If>
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
              <Button testID="supermesh-model-refresh" size="small" variant="ghost"
                label={t(props.error || failure() ? "modelRetry" : "commonRefresh")}
                disabled={props.loading || props.disabled} onPress={props.onReload} />
              <Button testID="supermesh-model-cancel" size="small" variant="ghost" label={t("commonCancel")} onPress={close} />
              <Button testID="supermesh-model-confirm" size="small" label={t("modelConfirm")}
                disabled={props.disabled || !current()} onPress={confirm} />
            </View>
          </View>
        )} />
    </If>
  </>;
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
          ...props.style,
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
