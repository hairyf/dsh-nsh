import { Slot } from "../../inject/slots";
import { EffortSlider } from "./effort-slider";
import { modelLabel, type ModelChip } from "./model-label";
import { registeredProviders } from "../../inject/providers";
import { modelMenuControls, type ModelMenuPane } from "./model-menu";
import { getActiveAppPlugins } from "../../inject/app";
import { workspacePath } from "../../shared/ssh-workspace";
import { WorkspaceImportDialog } from "./workspace-import-dialog";
import { Markdown } from "../../components/longbridge/markdown";
import { modalEscape } from "../../components/native/modal-escape";
import { Clipboard, computed, linkedSignal, platform, Scroll, signal, Text, View, type JSX } from "nsh";
import { modelGroups, providerTitle, type GroupMode } from "./model-groups";
import { Dialog } from "../../components/native/dialog";
import { Command, type CommandItem, Button as BaseButton } from "nsh/base";
import { DialogNotice } from "./notice-toast";
import { BreadcrumbItem } from "./breadcrumb";
import { ProviderIcon } from "../features/providers/brand";
import { WorkspacePicker, workspaceChoices } from "./workspace-picker";
import {
  backdrop,
  Badge,
  buttonLabel,
  buttonLook,
  Button,
  colors,
  commandClasses,
  CommandEmpty,
  CommandRow,
  Icon,
} from "../../components/gallery-ui";
import type { DshStore } from "../../shared/app-store";
import { SHORTCUT_SPECS } from "../../shared/keymap-config";
import { appShortcuts } from "../config/shortcuts";
import { choiceText, selectablePreset } from "../../shared/choice-labels";

import type { OverlayKind } from "../../shared/domain-types";
import { ModelTrigger } from "./conversation-trigger";
import { SettingsTrigger } from "../features/providers/controls";

export type ConversationChoice = Pick<CommandItem, "id" | "label" | "keywords" | "disabled"> & {
  modelId?: string;
  chips?: ModelChip[];
  billing?: { provider: string; model: string; group: string };
  rootChoice?: boolean;
  provider?: string;
  providerName?: string;
  providerIcon?: (size: number) => JSX.Element;
  description?: string;
  note?: string;
  icon?: () => JSX.Element;
};
export type ConversationSelectorProps = {
  settings?: boolean;
  accessibilityLabel?: string;
  kind: "model" | "permission" | "effort" | "preset";
  zh: boolean;
  testID: string;
  label: string;
  value: string;
  options: ConversationChoice[];
  select: (id: string) => void | boolean | Promise<void | boolean>;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
  empty?: string;
  retry?: () => void;
  onOpen?: () => void;
  footer?: () => JSX.Element;
};

// A local binding for a choice that is not owned by the active session. The
// trigger, model grouping and command dialog are the same as the shell's.
export function ConversationSelector(p: ConversationSelectorProps) {
  const open = signal(false), saving = signal(false);
  const failure = signal<{ id: string; message: string } | undefined>(undefined);
  function show() {
    if (p.disabled || saving()) return;
    failure.set(undefined);
    open.set(true);
    p.onOpen?.();
  }
  const rows = computed(() => p.options.map(option => ({ ...option, checked: option.id === p.value })));
  async function select(id: string) {
    if (p.disabled || saving() || !rows().some(row => row.id === id && !row.disabled)) return;
    failure.set(undefined);
    saving.set(true);
    try {
      if (await p.select(id) !== false) open.set(false);
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e ?? "")) || (p.zh ? "保存失败" : "Save failed");
      failure.set({ id, message });
    } finally {
      saving.set(false);
    }
  }
  // Retry a failed write through its normal confirmation path, not a catalog refresh.
  const retry = () => {
    const failed = failure();
    if (!failed) return p.retry;
    if (p.disabled || !rows().some((row) => row.id === failed.id && !row.disabled))
      return undefined;
    return () => void select(failed.id);
  };
  const status = () =>
    saving()
      ? p.zh
        ? "正在保存…"
        : "Saving…"
      : failure()?.message ||
        (p.loading
          ? p.zh
            ? "正在加载…"
            : "Loading…"
          : p.error ||
            (!rows().length ? p.empty || (p.zh ? "暂无可用选项" : "No choices available") : ""));
  const accessibilityLabel = () =>
    p.accessibilityLabel ??
    (p.kind === "model"
      ? p.zh
        ? "选择模型"
        : "Choose model"
      : p.kind === "effort"
        ? p.zh
          ? "选择思考强度"
          : "Choose reasoning effort"
        : p.label);
  return (
    <>
      <If
        when={p.settings}
        else={
          <ModelTrigger
            dock
            field
            shield={p.kind === "permission"}
            testID={p.testID}
            label={p.label}
            onPress={show}
            disabled={p.disabled}
            accessibilityLabel={accessibilityLabel()}
          />
        }
      >
        <BaseButton
          testID={p.testID}
          accessibilityLabel={accessibilityLabel()}
          onPress={show}
          disabled={p.disabled}
        >
          <SettingsTrigger title={p.label} />
        </BaseButton>
      </If>
      <If when={open()}>
        <PaletteDialog
          kind={p.kind}
          zh={p.zh}
          rows={rows()}
          select={select}
          close={() => open.set(false)}
          status={status()}
          loading={p.loading || saving()}
          busy={saving()}
          disabled={p.disabled}
          retry={retry()}
          retryID={p.testID + "-retry"}
          footer={p.footer}
        />
      </If>
    </>
  );
}

type PaletteProps = {
  store: DshStore;
  close: () => void;
  pickModel?: (id: string) => void;
  defaultPicker?: boolean;
};

export function Palette(p: PaletteProps) {
  return (
    <If
      when={!p.defaultPicker && p.store.overlay() === "workspace-import"}
      else={
        <If when={!p.defaultPicker && p.store.overlay() === "workspace"} else={<CommandPalette {...p} />}>
          <DraftWorkspacePicker {...p} />
        </If>
      }
    >
      <WorkspaceImportDialog store={p.store} onClose={p.close} />
    </If>
  );
}

function DraftWorkspacePicker(p: PaletteProps) {
  const store = p.store;
  const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
  return (
    <WorkspacePicker
      id="workspace-picker"
      mode="workspace"
      t={t}
      items={workspaceChoices(store.workspaces(), workspacePath(store), t("默认工作区", "Default workspace"))}
      close={p.close}
      select={(id) => {
        const workspace = store.workspaces().find((w) => w.id === id);
        if (!workspace) return;
        p.close();
        store.newDraft(workspace.path, id);
      }}
      footer={() => <Slot name="workspace.picker.directoryFlow" store={store} owner={{ close: p.close }} />}
    />
  );
}

function CommandPalette(p: PaletteProps) {
  const s = p.store;
  const zh = () => s.settings().lang === "zh-CN";
  const kind = () => (p.defaultPicker ? ("model" as const) : s.overlay());
  const pane = linkedSignal((): ModelMenuPane | null => {
    kind();
    s.activeSessionId?.();
    s.deviceScope?.();
    return null;
  });
  const controls = modelMenuControls(s, p.close, pane.set);
  const billingBusy = signal(false);
  const billingError = signal("");

  const confirmSource = linkedSignal((): string => {
    kind();
    return "";
  });
  const extension = computed(() =>
    kind()?.startsWith("plugin:")
      ? getActiveAppPlugins(s, "app.palette").find((p) => p.palette?.kind === kind())?.palette
      : undefined,
  );
  const pluginRows=computed(()=>extension()?.rows(s,p.close)??[]);
  const pluginRow=(id:string)=>pluginRows().find(row=>row.id===id);
  const items=computed<PaletteRow[]>(()=>{
    const key=kind(), current=s.transcript();
    if(extension())return pluginRows();
    switch(key){
      case "migrate":return s.migrations().filter(x=>!confirmSource()||x.source===confirmSource()).map(x=>({id:x.source,label: (confirmSource()?(zh()?"确认导入 · ":"Confirm import · "):"")+x.source+" · "+x.sessionsFound+" · "+x.sourceDir,disabled:!x.sessionsFound}));
      case "preset":case "permission":return (key==="preset"?s.presets().filter(selectablePreset):s.permissions()).map(x=>{
        const {label,keywords}=choiceText(key,x,s.settings().lang);
        return {id:x.id,label,keywords,checked:x.id===(s.activeSessionId()?current[key]:key==="preset"?s.settings().defaultPreset:s.settings().defaultPermission)};
      });
      case "model": {
        const selected = p.defaultPicker ? s.defaultModel() : s.currentModel();
        const providers = new Map(getActiveAppPlugins(s, "app.palette").flatMap(
          (plugin) => Object.entries(plugin.palette?.modelProviders ?? {}),
        ));
        const offers = new Map<string, readonly import("@dsh-nsh/extensions").BillingGroup[]>();
        for (const { id, source } of registeredProviders.entries(s)) {
          if (source.userDefined()) continue;
          if (!p.pickModel && !p.defaultPicker && source.selectBillingGroup && source.enabled()) {
            for (const entry of source.models?.() ?? []) {
              if (entry.enabled && entry.billingGroups?.length)
                offers.set(id + "/" + entry.id, entry.billingGroups);
            }
          }
          providers.set(id, {
            name: source.name,
            icon: (size) => (
              <ProviderIcon
                id={source.icon || id}
                name={source.name}
                logo={source.logo}
                size={size}
              />
            ),
          });
        }
        const models = s.models();
        const replaced = new Set(
          models.map((model) => providers.get(model.provider)?.replacesDefaultOf),
        );
        return models
          .filter(
            (model) =>
              model.id !== "default" || !replaced.has(model.provider) || model === selected,
          )
          .flatMap((model) => {
            const brand = providers.get(model.provider);
            const key = s.modelKey(model);
            const groups = offers.get(key);
            const active =
              groups && model === selected ? s.billingGroup(model.provider, model.id) : undefined;
            return (groups ?? [undefined]).map((offer, index) => {
              const { label, group, chips } = modelLabel(
                model,
                brand?.name ?? providerTitle(model.provider),
                s.settings().lang,
                offer,
              );
              const billing = offer && {
                provider: model.provider,
                model: model.id,
                group: offer.group,
              };
              return {
                id: billing ? JSON.stringify([model.provider, model.id, billing.group]) : key,
                label,
                modelId: model.id,
                provider: model.provider,
                providerName: brand?.name,
                providerIcon: brand?.icon,
                description: group,
                chips,
                billing,
                keywords: [
                  model.provider,
                  model.id,
                  key,
                  brand?.name ?? "",
                  group,
                  ...chips.map((chip) => chip.text),
                ],
                checked:
                  model === selected && (!offer || (active ? offer.group === active : index === 0)),
              };
            });
          });
      }
      case "skills":
        return s
          .skills()
          .map((x) => ({ id: x.name, label: `/${x.name}`, keywords: [x.description] }));
      case "effort":
        return (s.currentModel()?.efforts ?? []).map((id) => ({
          id,
          label: s.choiceName("effort", id),
          keywords: [id],
          checked: id === (s.activeSessionId() ? current.effort : s.settings().defaultEffort),
        }));
      case "lang":
        return [
          { id: "zh-CN", label: "简体中文" },
          { id: "en", label: "English" },
        ];
      case "plan":
        return [
          { id: "on", label: zh() ? "开启计划模式" : "Enable plan mode" },
          { id: "off", label: zh() ? "关闭计划模式" : "Disable plan mode" },
        ];
      case "help":
      case "tips": {
        const shortcuts = appShortcuts(s.settings().shortcuts);
        return SHORTCUT_SPECS.filter((x) => x.scope !== "tui").map((x) => ({
          id: x.id,
          label: zh() ? x.labelZh : x.labelEn,
          shortcut: shortcuts[x.id] ?? x.defaultKey,
          disabled: true,
        }));
      }
      default:
        return [];
    }
  });
  function select(id: string, reset: () => void) {
    const k = kind();
    if (extension()) {
      const row = pluginRow(id);
      if (row && !row.disabled) {
        reset();
        row.run();
      }
      return;
    }
    if (k === "model") {
      if (p.defaultPicker) {
        if (s.setDefaultModel(id)) p.close();
        return;
      }
      if (p.pickModel) {
        p.pickModel(id);
        p.close();
        return;
      }
      const pick = items().find((item) => item.id === id)?.billing;
      if (pick) {
        const generation = s.draftGeneration();
        billingBusy.set(true);
        billingError.set("");
        void s
          .selectBillingGroup(pick)
          .then((saved) => {
            if (saved && generation === s.draftGeneration()) p.close();
            else
              billingError.set(
                zh() ? "无法切换模型，请重试。" : "Could not switch models. Try again.",
              );
          })
          .catch((error) => billingError.set(String(error)))
          .finally(() => billingBusy.set(false));
        return;
      }
    }
    if (k === "migrate") {
      if (confirmSource() !== id) {
        confirmSource.set(id);
        reset();
        return;
      }
      if (s.call("migrate/run", { source: id, dryRun: false })) {
        s.refreshBootstrap();
        p.close();
      }
      return;
    }
    p.close();
    if (k === "skills") s.draft.set(`/${id} `);
    else if (k) s.executeSlashCommand(`/${k} ${id}`);
  }
  const text = () =>
    kind() === "share"
      ? s.sharePayload()
      : kind() === "doctor"
        ? s
            .doctorReport()
            ?.checks.map((x) => `${x.label} · ${x.detail}`)
            .join("\n")
        : null;
  const catalogStatus = () => {
    if (kind() !== "model") return "";
    if (s.catalogPending()) return zh() ? "正在加载模型…" : "Loading models…";
    return (
      s.catalogErrors()[0] ||
      (!items().length
        ? zh()
          ? "没有可用模型，请检查模型设置"
          : "No models available. Check model settings."
        : "")
    );
  };
  return (
    <PaletteDialog
      kind={kind()}
      zh={zh()}
      rows={items()}
      select={select}
      close={p.close}
      footer={() => (
        <>
          <If when={kind() === "model" && !platform.desktop && !p.pickModel && !p.defaultPicker}>
            <If when={!pane()}>
              <EffortSlider store={s} />
            </If>
            <If
              when={!!pane()}
              else={
                <Slot
                  name="conversation.input.model.options"
                  store={s}
                  owner={{ rows: items(), close: p.close, ...controls() }}
                />
              }
            >
              <Button
                label={pane()?.title ?? ""}
                variant="ghost"
                icon="back"
                onPress={() => pane.set(null)}
              />
            </If>
            <Slot
              name="conversation.input.model.pane"
              store={s}
              entryKey={pane()?.key ?? "model"}
              owner={{ rows: items(), close: p.close, ...controls() }}
            />
          </If>
        </>
      )}
      busy={billingBusy()}
      status={billingError() || catalogStatus()}
      empty={extension()?.loading(s)}
      loading={kind() === "model" && s.catalogPending()}
      retryID="model-catalog-retry"
      retry={() => s.readCatalog(true)}
      preview={
          text()
            ? () => (
                <View
                  style={{
                    maxHeight: "100%",
                    padding: 16,
                    backgroundColor: colors.surface,
                    borderRadius: 16,
                    gap: 12,
                  }}
                >
                  <Scroll testID="palette-preview" style={{ maxHeight: 360, flexShrink: 1 }}>
                    <If
                      when={kind() === "share"}
                      else={
                        <Text
                          style={{
                            fontSize: 14,
                            lineHeight: 21,
                            userSelect: "text",
                            color: colors.text,
                          }}
                        >
                          {text()}
                        </Text>
                      }
                    >
                      <Markdown store={s} text={text() ?? ""} />
                    </If>
                  </Scroll>
                  <Button
                    label={zh() ? "复制" : "Copy"}
                    onPress={() => {
                      void Clipboard.writeText(text() ?? "");
                      p.close();
                    }}
                  />
                </View>
              )
            : undefined
      }
    />
  );
}

type PaletteRow = ConversationChoice & CommandItem;
type PaletteDialogProps = {
  kind: OverlayKind;
  zh: boolean;
  rows: PaletteRow[];
  select: (id: string, reset: () => void) => void;
  close: () => void;
  status?: string;
  empty?: string;
  retry?: () => void;
  retryID: string;
  loading?: boolean;
  busy?: boolean;
  disabled?: boolean;
  preview?: () => JSX.Element;
  footer?: () => JSX.Element;
};

export function PaletteDialog(p: PaletteDialogProps) {
  const zh = () => p.zh;
  const kind = () => p.kind;
  const catalogStatus = () => p.status;
  const query=linkedSignal(():string=>{kind();return "";});
  const mode=linkedSignal(():GroupMode=>{kind();return "model";});
  const groupId=linkedSignal(():string=>{kind();return "";});
  const groupQuery=linkedSignal(():string=>{kind();return "";});
  const rootChoice = (row: PaletteRow) => row.id === "" || row.rootChoice;
  const groups = computed(() =>
    modelGroups(
      p.rows
        .filter((row) => !rootChoice(row))
        .map((row) => ({ ...row, provider: row.provider || (zh() ? "其他" : "Other") })),
      mode(),
    ),
  );
  const group = computed(() => (kind() === "model" ? groups().get(groupId()) : undefined));
  // Empty wire values mean “inherit”. Keep them selectable at the root, not
  // in a fictitious model/provider group, and give Command a nonempty key.
  const resetKey = "choice:inherit";
  const key = (id: string) => (id === "" ? resetKey : "choice:" + id + ":value");
  const visibleRows = computed(() =>
    kind() !== "model" ? p.rows : (group()?.models ?? p.rows.filter(rootChoice)),
  );
  const byKey = computed(() => new Map(visibleRows().map((row) => [key(row.id), row])));
  const row = (id: string) => byKey().get(id);
  const brand = (id: string, label: string, size: number) => {
    const item = groups().get(id)?.models[0] ?? row(id);
    if (mode() === "provider" && groups().has(id) && item?.providerIcon)
      return item.providerIcon(size);
    const provider = item?.provider ?? label;
    return (
      <ProviderIcon
        id={provider}
        name={label}
        model={label}
        size={size}
        fallback={item?.providerIcon}
      />
    );
  };
  const modelNotes = computed(() => {
    const notes = new Map<string, string>();
    const current = group();
    if (!current) {
      for (const g of groups().values()) notes.set(g.id, String(g.models.length));
    } else {
      const labels = new Set<string>();
      for (const m of current.models) {
        const label = m.label || m.id;
        const token = JSON.stringify([label, m.provider]);
        const note = mode() === "model" ? m.providerName || providerTitle(m.provider) : "";
        const prior = labels.has(token);
        notes.set(
          key(m.id),
          prior && !m.description && !m.chips?.length
            ? [note, m.modelId ?? m.id].filter(Boolean).join(" · ")
            : note,
        );
        labels.add(token);
      }
    }
    return notes;
  });
  const back = () => {
    if (p.busy) return;
    groupId.set("");
    query.set(groupQuery());
  };
  const cancel = () => {
    if (p.busy) return;
    if (group()) back();
    else p.close();
  };
  modalEscape(() => !!kind(), cancel, true);
  const changeMode = (next: GroupMode) => {
    if (p.busy || mode() === next) return;
    mode.set(next);
    groupId.set("");
    groupQuery.set("");
    query.set("");
  };
  const modes: GroupMode[] = ["model", "provider"];
  const modeLabel = (key: GroupMode) =>
    key === "model" ? (zh() ? "模型" : "Model") : zh() ? "提供商" : "Provider";
  const items = computed<CommandItem[]>(() => {
    const list: CommandItem[] = visibleRows().map(
      ({ id, label, checked, keywords, shortcut, disabled }) => ({
        id: key(id),
        label,
        checked,
        keywords,
        shortcut,
        disabled: p.disabled || p.busy || disabled,
      }),
    );
    if (kind() === "model" && !group()) {
      for (const g of groups().values()) list.push({
        id: g.id, label: g.label, checked: g.models.some(m => m.checked), disabled: p.disabled || p.busy,
        keywords: g.models.flatMap(m => [m.provider, m.id, m.label, ...(m.keywords ?? [])]),
      });
    }
    return list;
  });
  function select(id: string) {
    if (p.disabled || p.busy) return;
    if (kind() === "model" && !group() && groups().has(id)) {
      groupQuery.set(query()); groupId.set(id); query.set(""); return;
    }
    const choice = row(id);
    if (choice && !choice.disabled) p.select(choice.id, () => query.set(""));
  }
  const hint = () => (zh() ? "输入关键词筛选" : "Filter choices");
  return (
    <Dialog
      open={!!kind()}
      animation="fade"
      onOpenChange={({ open }) => {
        if (!open && !p.busy) p.close();
      }}
      backdropStyle={backdrop()}
      style={{
        marginHorizontal: "auto",
        marginTop: "12%",
        width: 560,
        maxWidth: "92%",
        maxHeight: "74%",
      }}
    >
      <If
        when={!!p.preview}
        else={
          <View
            testID="conversation-choice-dialog"
            class={commandClasses.root}
            style={{ position: "relative", maxHeight: "100%" }}
          >
            <Command
              style={{ flexShrink: 1 }}
              items={items()}
              query={query()}
              onQueryChange={({ query: q }) => query.set(q)}
              onCancel={cancel}
              autoFocus={platform.desktop}
              searchBarStyle={kind() === "model" ? { marginBottom: group() ? 82 : 44 } : undefined}
              placeholder={hint()}
              accessibilityLabel={hint()}
              onSelect={({ id }) => select(id)}
              searchBarClass={commandClasses.searchBar}
              searchClass={commandClasses.search}
              listClass={`${commandClasses.list} max-h-96`}
              itemClass={commandClasses.item}
              searchPrefix={<Icon name="search" size={16} tint={colors.muted} />}
              empty={
                <CommandEmpty
                  label={
                    p.empty ||
                    (!items().length && catalogStatus()) ||
                    (zh() ? "没有匹配的结果" : "No results")
                  }
                />
              }
              footer={
                <>
                  <If when={!!catalogStatus() && (!!items().length || (!p.loading && !!p.retry))}>
                    <View class="flex-row items-center gap-2 border-t border-border px-3 py-2">
                      <Text style={{ flex: 1, color: colors.muted, fontSize: 12 }}>
                        {items().length ? catalogStatus() : ""}
                      </Text>
                      <If when={!p.loading && !!p.retry}>
                        <Button
                          testID={p.retryID}
                          variant="ghost"
                          size="small"
                          label={zh() ? "重试" : "Retry"}
                          onPress={() => p.retry?.()}
                        />
                      </If>
                    </View>
                  </If>
                  {p.footer?.()}
                </>
              }
              renderItem={(entry) =>
                row(entry.id)?.icon ? (
                  <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 8 }}>
                    {row(entry.id)?.icon?.()}
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <CommandRow
                        entry={entry}
                        note={row(entry.id)?.note}
                        detail={row(entry.id)?.description}
                      />
                    </View>
                  </View>
                ) : kind() !== "model" || entry.id === resetKey || row(entry.id)?.rootChoice ? (
                  <CommandRow
                    entry={entry}
                    detail={row(entry.id)?.description}
                    note={row(entry.id)?.note}
                  />
                ) : (
                  <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 8 }}>
                    <View testID="palette-row-icon">{brand(entry.id, entry.label, 18)}</View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <CommandRow
                        entry={entry}
                        drillDown={!group()}
                        note={
                          row(entry.id)?.chips?.length
                            ? undefined
                            : (row(entry.id)?.note ?? modelNotes().get(entry.id))
                        }
                        detail={[
                          row(entry.id)?.chips?.length ? modelNotes().get(entry.id) : "",
                          row(entry.id)?.description,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      />
                    </View>
                    <If when={!!row(entry.id)?.chips?.length}>
                      <View class="flex-row gap-1 pr-2 items-center" style={{ maxWidth: "52%" }}>
                        <Each of={row(entry.id)?.chips ?? []}>
                          {(chip) => (
                            <View style={{ flexShrink: 1, minWidth: 0 }}>
                              <Badge
                                label={chip().text}
                                tone={chip().tone}
                                outline={chip().kind === "rate"}
                              />
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>
                )
              }
            />
            <If when={kind() === "model"}>
              <View style={{ position: "absolute", top: 54, left: 14, right: 14, gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Each of={modes} key={(key) => key}>
                    {(key) => {
                      const selected = () => mode() === key();
                      return (
                        <BaseButton
                          testID={"model-group-" + key()}
                          accessibilityLabel={modeLabel(key())}
                          disabled={p.busy}
                          selected={selected()}
                          onPress={() => changeMode(key())}
                          {...buttonLook("secondary", { selected })}
                        >
                          <Text style={buttonLabel("secondary", { selected })}>
                            {modeLabel(key())}
                          </Text>
                        </BaseButton>
                      );
                    }}
                  </Each>
                </View>
                <If when={group()}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 1 }}>
                    <BreadcrumbItem
                      testID="model-group-back"
                      label={modeLabel(mode())}
                      onPress={back}
                    />
                    <BreadcrumbItem
                      testID="model-group-current"
                      separator
                      label={group()?.label ?? ""}
                      icon={brand(groupId(), group()?.label ?? "", 16)}
                    />
                  </View>
                </If>
              </View>
            </If>
          </View>
        }
      >
        {p.preview?.()}
      </If>
      <If when={!!kind()}>
        <DialogNotice />
      </If>
    </Dialog>
  );
}
