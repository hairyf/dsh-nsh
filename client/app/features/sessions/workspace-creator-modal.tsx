import { FilePickerDialog } from "../../ui/file-picker";
import { DialogNotice } from "../../ui/notice-toast";
import { PathLabel } from "../../../components/native/path-label";
import { modalEscape } from "../../../components/native/modal-escape";
import { batch, platform, Scroll, signal, Text, View } from "nsh";
import { isLocalPickerDevice } from "../../../shared/workspace-access";
import type { WorkspaceCreatorSource, WorkspaceProviderController } from "../../../inject/app-types";
import { Dialog } from "../../../components/native/dialog";
import { Button as BaseButton, Tab, Tabs, Input, Menu, MenuItem } from "nsh/base";
import {
  alpha,
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  fieldLook,
  Icon,
  inputLook,
  menuIndicator,
  menuItemLabel,
  menuItemLook,
  menuItemSize,
  MenuMark,
  menuPopup,
  Spinner,
} from "../../../components/gallery-ui/index";
import { Action, Glyph, Tool } from "./controls";
import type { PendingFolder, RemoteCloneItem, WorkspaceCreator } from "./workspace-creator-state";
import { formatDisplayLabel, NAME_FORMATS, type NameFormat } from "./workspace-format";

const fieldCaption = () => ({ fontSize: 12, fontWeight: "500" as const, lineHeight: 18, color: colors.muted, numberOfLines: 1 });

function FormatMenu(props: { creator: WorkspaceCreator }) {
  const { creator } = props;
  const { t, format } = creator;
  const pick = (next: NameFormat) => {
    format.set(format() === next ? null : next);
  };
  return (
    <Menu
      align="end"
      margin={8}
      offset={4}
      {...menuPopup()}
      trigger={
        <BaseButton
          testID="workspace-creator-format"
          accessibilityLabel={t("名称格式", "Name format")}
          style={{
            height: 28,
            paddingHorizontal: 10,
            borderRadius: 7,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.inset,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
          }}
          hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}
        >
          <Text testID="wc-format-caption" style={{ ...fieldCaption(), color: format() ? colors.text : colors.muted }}>
            {format() ? formatDisplayLabel(format()!) : t("名称格式", "Name format")}
          </Text>
          <Icon name="chevron-down" size={16} tint={colors.muted} />
        </BaseButton>
      }
    >
      <Each of={NAME_FORMATS} key={(f) => f}>
        {(f) => (
          <MenuItem
            checked={format() === f()}
            onSelect={() => pick(f())}
            indicatorClass={menuIndicator}
            indicator={<MenuMark size={menuItemSize.icon} tint={colors.text} />}
            {...menuItemLook()}
          >
            <Text style={menuItemLabel()}>{formatDisplayLabel(f())}</Text>
          </MenuItem>
        )}
      </Each>
    </Menu>
  );
}

function LocalFolderRow(props: {
  creator: WorkspaceCreator;
  item: PendingFolder;
  editing: boolean;
  onStartEdit: () => void;
  onStopEdit: () => void;
}) {
  const { creator, item } = props;
  const { t, effectiveLocalName, existingByPath, localValidation, renameLocalItem, removeLocalItem } = creator;
  const draft = signal(effectiveLocalName(item));
  const exists = () => existingByPath().has(item.key);
  const invalid = () => localValidation().invalidKeys.has(item.key);
  const commit = () => {
    const val = draft().trim();
    if (val) renameLocalItem(item.key, val);
    props.onStopEdit();
  };
  return (
    <View
      testID={`wc-local-${item.key}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: invalid() ? colors.danger : colors.border,
        backgroundColor: invalid() ? alpha(colors.danger, 0.08) : colors.inset,
      }}
    >
      <Glyph name="folder" size={16} tint={colors.muted} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <If
          when={props.editing}
          else={
            <BaseButton
              accessibilityLabel={t("点击编辑名称", "Click to rename")}
              onPress={() => {
                draft.set(effectiveLocalName(item));
                props.onStartEdit();
              }}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", maxWidth: "100%" }}
              hoverStyle={{ opacity: 0.85 }}
            >
              <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
                {effectiveLocalName(item)}
              </Text>
              <If when={exists()}>
                <View style={{ borderRadius: 4, backgroundColor: alpha(colors.text, 0.08), paddingHorizontal: 6, paddingVertical: 1 }}>
                  <Text style={{ fontSize: 11, color: colors.muted }}>{t("已添加", "Added")}</Text>
                </View>
              </If>
              <Glyph name="compose" size={12} tint={colors.muted} />
            </BaseButton>
          }
        >
          <Input
            autoFocus
            selectTextOnFocus
            value={draft()}
            accessibilityLabel={t("工作区名称", "Workspace name")}
            onChange={({ value }) => draft.set(value)}
            onBlur={commit}
            onSubmit={commit}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !e.isComposing) props.onStopEdit();
            }}
            {...inputLook({ style: { height: 26, fontSize: 13 } })}
          />
        </If>
        <PathLabel path={item.path} />
      </View>
      <Tool
        name="close"
        label={t("移除", "Remove")}
        onPress={() => removeLocalItem(item.key)}
      />
    </View>
  );
}

function RemoteCloneCard(props: {
  creator: WorkspaceCreator;
  item: RemoteCloneItem;
  editingName: boolean;
  onStartEditName: () => void;
  onStopEditName: () => void;
}) {
  const { creator } = props;
  const item = () => props.item;
  const { t, effectiveRemoteName, remoteValidation, renameRemoteItem, pickRemoteTargetDir, removeRemoteItem, retryRemoteItem } = creator;
  const nameDraft = signal(effectiveRemoteName(item()));
  const invalid = () => remoteValidation().invalidIds.has(item().id);
  const editable = () => item().status === "pending" || item().status === "error";

  const commitName = () => {
    const val = nameDraft().trim();
    if (val) renameRemoteItem(item().id, val);
    props.onStopEditName();
  };

  return (
    <View
      testID={`wc-remote-${item().id}`}
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: invalid() || item().status === "error" ? colors.danger : colors.border,
        backgroundColor: invalid() ? alpha(colors.danger, 0.08) : colors.inset,
        padding: 10,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon name="globe" size={15} tint={item().status === "error" ? colors.danger : colors.muted} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <If
            when={props.editingName && editable()}
            else={
              <BaseButton
                disabled={!editable()}
                accessibilityLabel={t("工作区名称", "Workspace name")}
                onPress={editable() ? () => {
                  nameDraft.set(effectiveRemoteName(item()));
                  props.onStartEditName();
                } : undefined}
                style={{ flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", maxWidth: "100%" }}
                hoverStyle={editable() ? { opacity: 0.85 } : undefined}
              >
                <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
                  {effectiveRemoteName(item())}
                </Text>
                <If when={editable()}>
                  <Glyph name="compose" size={12} tint={colors.muted} />
                </If>
              </BaseButton>
            }
          >
            <Input
              autoFocus
              selectTextOnFocus
              value={nameDraft()}
              accessibilityLabel={t("工作区名称", "Workspace name")}
              onChange={({ value }) => nameDraft.set(value)}
              onBlur={commitName}
              onSubmit={commitName}
              onKeyDown={(e) => {
                if (e.key === "Escape" && !e.isComposing) props.onStopEditName();
              }}
              {...inputLook({ style: { height: 26, fontSize: 13 } })}
            />
          </If>
        </View>
        <If when={item().status === "cloning"}>
          <Text style={{ fontSize: 12, color: colors.muted, fontVariant: ["tabular-nums"] }}>
            {`${item().percent}%`}
          </Text>
        </If>
        <If when={item().status === "done"}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            <Icon name="check" size={13} tint={colors.text} />
            <Text style={{ fontSize: 11, color: colors.text }}>{t("已完成", "Done")}</Text>
          </View>
        </If>
        <If when={item().status === "error"}>
          <Button
            variant="ghost"
            size="small"
            label={t("重试", "Retry")}
            onPress={() => retryRemoteItem(item().id)}
          />
        </If>
        <If when={item().status !== "cloning"}>
          <Tool
            name="close"
            label={t("移除", "Remove")}
            onPress={() => removeRemoteItem(item().id)}
          />
        </If>
      </View>

      <Text style={{ fontSize: 11, color: colors.muted, numberOfLines: 1, paddingLeft: 23 }}>
        {item().url}
      </Text>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 23 }}>
        <Glyph name="folder" size={13} tint={colors.muted} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <BaseButton disabled={!editable()} accessibilityLabel={t("克隆目录", "Clone directory")}
            onPress={() => void pickRemoteTargetDir(item().id)} hoverStyle={editable() ? { opacity: 0.85 } : undefined}>
            <PathLabel path={item().targetDir} passive />
          </BaseButton>
        </View>
        <If when={editable()}>
          <Tool
            name="folder-open"
            label={t("选择克隆目录", "Choose clone directory")}
            onPress={() => { void pickRemoteTargetDir(item().id); }}
          />
        </If>
      </View>

      <If when={item().status !== "pending"}>
        <View style={{ gap: 4, paddingLeft: 23, paddingTop: 2 }}>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: alpha(colors.text, 0.1), overflow: "hidden" }}>
            <View
              style={{
                height: "100%",
                width: `${item().status === "done" ? 100 : item().percent}%`,
                borderRadius: 2,
                backgroundColor: item().status === "error" ? colors.danger : colors.text,
              }}
            />
          </View>
          <If when={item().error || item().stage}>
            <Text style={{ fontSize: 11, color: item().status === "error" ? colors.danger : colors.muted, numberOfLines: 2 }}>
              {item().error ?? item().stage}
            </Text>
          </If>
        </View>
      </If>
    </View>
  );
}

export function WorkspaceCreatorModal(props: {
  creator: WorkspaceCreator;
  provider?: WorkspaceProviderController;
  localSources?: WorkspaceCreatorSource[];
}) {
  const { creator } = props;
  const { t } = creator;
  const localSource = signal("folder");
  const remoteSource = signal<string>(creator.initialSource() ?? "clone");
  const project = signal("");
  const local = () => creator.tab() === "local";
  const localExtensions = () => props.localSources ?? [];
  const extension = () => localExtensions().find(item => item.id === localSource());
  const ssh = () => !!props.provider?.Creator && remoteSource() === "ssh";
  const source = () =>
    local() ? extension()?.Creator : ssh() ? props.provider?.Creator : undefined;
  const sourceKey = () =>
    JSON.stringify([creator.store.deviceScope(), local() ? localSource() : "ssh"]);
  const sourceName = () =>
    local()
      ? (extension()?.label ?? t("文件夹", "Folder"))
      : ssh()
        ? "SSH"
        : t("仓库", "Repository");
  const busy = () =>
    creator.submittingLocal() || (local() ? extension()?.busy() : props.provider?.busy());
  const cancel = () => {
    if (creator.picker.dialog()) creator.picker.cancel();
    else if (!busy()) creator.closeModal();
  };
  const selectTab = (next: "local" | "remote") => {
    if (busy() || creator.loadingSubfolders()) return;
    creator.error.set(null);
    creator.notice.set(null);
    creator.tab.set(next);
  };
  const newProject = () => platform.desktop && isLocalPickerDevice(creator.store) && !creator.localItems().length;
  const canImport = () => newProject() && !creator.remoteItems().length;
  const createLocal = () => newProject() ? void creator.createProject(project()) : creator.confirmLocal();
  modalEscape(creator.open, cancel);
  const urlDraft = signal("");
  const editingLocalKey = signal<string | null>(null);
  const editingRemoteNameId = signal<string | null>(null);

  const submitUrl = () => {
    const raw = urlDraft().trim();
    if (!raw) return;
    const result = creator.addRemoteUrls(raw);
    if (result.added > 0 && result.invalid.length === 0) {
      urlDraft.set("");
    }
  };

  const activeError = () => {
    if (creator.error()) return creator.error();
    return creator.tab() === "local"
      ? creator.localValidation().firstError
      : creator.remoteValidation().firstError;
  };

  const localConfirmDisabled = () =>
    creator.submittingLocal() ||
    creator.loadingSubfolders() ||
    (creator.localItems().length === 0 && !(newProject() && project().trim())) ||
    !!creator.localValidation().firstError;

  const remoteConfirmDisabled = () =>
    creator.pendingRemoteCount() === 0 || !!creator.remoteValidation().firstError;

  return (
    <Dialog
      open
      animation="fade"
      role="dialog"
      accessibilityLabel={t("新建工作区", "New workspace")}
      closeOnEscape={!busy()} closeOnBackdropPress={!busy()} closeOnSwipe={!busy()}
      onOpenChange={({ open }) => { if (!open) cancel(); }}
      backdropStyle={backdrop()}
      style={{ margin: "auto", width: 560, maxWidth: "94%", maxHeight: "90%" }}
    >
      <View testID="workspace-creator-modal" style={{ ...dialogCard(), borderRadius: 26, padding: 24, gap: 18, maxHeight: "100%" }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ ...dialogTitle(), fontSize: 22 }}>{t("新建工作区", "New workspace")}</Text>
          <Tool name="close" label={t("关闭", "Close")} disabled={busy()} onPress={cancel} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4, flexWrap: "wrap" }}>
          <Tabs style={{ flexDirection: "row", padding: 3, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.inset, gap: 2 }}>
            <Each of={["local", "remote"] as const} key={tab => tab}>
              {(tab) => {
                const selected = () => creator.tab() === tab();
                const tint = () => selected() ? colors.text : colors.muted;
                return (
                  <Tab testID={"wc-tab-" + tab()} selected={selected()} onPress={() => selectTab(tab())}
                    style={{ height: 28, minWidth: 74, paddingHorizontal: 8, borderRadius: 7, flexDirection: "row",
                      alignItems: "center", justifyContent: "center", gap: 5, backgroundColor: selected() ? colors.raised : "transparent" }}
                    hoverStyle={{ backgroundColor: colors.raised }}>
                    <Glyph name={tab() === "local" ? "monitor" : "server"} size={14} tint={tint()} />
                    <Text style={{ fontSize: 13, fontWeight: selected() ? "600" : "500", color: tint() }}>
                      {tab() === "local" ? t("本机", "Local") : t("远程", "Remote")}
                    </Text>
                  </Tab>
                );
              }}
            </Each>
          </Tabs>
          <Menu
            align="end"
            margin={8}
            offset={4}
            {...menuPopup()}
            trigger={
              <BaseButton
                testID="wc-source"
                disabled={!!busy() || creator.loadingSubfolders()}
                accessibilityLabel={sourceName()}
                style={{
                  height: 40,
                  paddingHorizontal: 8,
                  borderRadius: 8,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                }}
                hoverStyle={{ backgroundColor: colors.raised }}
              >
                <Text style={{ color: colors.text, fontSize: 13 }}>{sourceName()}</Text>
                <Icon name="chevron-down" size={13} tint={colors.muted} />
              </BaseButton>
            }
          >
            <If
              when={local()}
              else={
                <>
                  <Action
                    testID="wc-open-clone"
                    label={t("仓库", "Repository")}
                    checked={!ssh()}
                    onSelect={() => remoteSource.set("clone")}
                  />
                  <If when={!!props.provider?.Creator}>
                    <Action
                      testID="wc-open-ssh"
                      label="SSH"
                      checked={ssh()}
                      onSelect={() => remoteSource.set("ssh")}
                    />
                  </If>
                </>
              }
            >
              <Action
                testID="wc-open-folder"
                label={t("文件夹", "Folder")}
                checked={!extension()}
                onSelect={() => localSource.set("folder")}
              />
              <Each of={localExtensions()} key={(item) => item.id}>
                {(item) => (
                  <Action
                    testID={"wc-open-" + item().id}
                    label={item().label}
                    checked={item().id === localSource()}
                    onSelect={() => localSource.set(item().id)}
                  />
                )}
              </Each>
            </If>
          </Menu>
        </View>
        <If when={!source()} else={
          <Each of={source() ? [{ id: sourceKey(), Creator: source()! }] : []} key={item => item.id}>
            {component => {
              const Creator = component().Creator;
              return <Creator close={creator.closeModal} />;
            }}
          </Each>
        }>
        <View style={{ height: 28, flexDirection: "row", alignItems: "center", gap: 8, marginBottom: -10 }}>
          <Text testID="wc-field-caption" style={{ ...fieldCaption(), flex: 1, minWidth: 0 }}>
            {creator.tab() === "local" ? t("选择目录", "Select folders") : t("Git 仓库", "Git repositories")}
          </Text>
          <FormatMenu creator={creator} />
        </View>

        <If
          when={creator.tab() === "local"}
          else={
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Input
                  testID="wc-remote-url-input"
                  value={urlDraft()}
                  placeholder={t("输入 Git 仓库地址（支持粘贴多个）", "Enter Git repository URL(s)")}
                  accessibilityLabel={t("Git 仓库地址", "Git repository URL")}
                  onChange={({ value }) => {
                    urlDraft.set(value);
                    creator.error.set(null);
                  }}
                  onSubmit={submitUrl}
                  {...inputLook({ style: { flex: 1, minWidth: 0, height: 34 } })}
                />
                <View style={{ minWidth: 90 }}>
                  <Button testID="wc-remote-add" variant="secondary" label={t("添加", "Add")}
                    disabled={!urlDraft().trim()} onPress={submitUrl} />
                </View>
              </View>

              <Scroll style={{ maxHeight: 300 }} contentStyle={{ gap: 8 }}>
                <If
                  when={creator.remoteItems().length > 0}
                  else={
                    <View
                      style={{
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.inset,
                        paddingVertical: 28,
                        paddingHorizontal: 16,
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <Icon name="globe" size={22} tint={colors.muted} />
                      <Text style={{ fontSize: 12, color: colors.muted }}>
                        {t("输入远程 Git 地址后添加到列表，可修改克隆目录与工作区名称", "Add remote Git URLs above to edit target directories and names")}
                      </Text>
                    </View>
                  }
                >
                  <Each of={creator.remoteItems()} key={(item) => item.id}>
                    {(item) => (
                      <RemoteCloneCard
                        creator={creator}
                        item={item()}
                        editingName={editingRemoteNameId() === item().id}
                        onStartEditName={() => editingRemoteNameId.set(item().id)}
                        onStopEditName={() => {
                          if (editingRemoteNameId() === item().id) editingRemoteNameId.set(null);
                        }}
                      />
                    )}
                  </Each>
                </If>
              </Scroll>
            </View>
          }
        >
          <View style={{ gap: 10 }}>
            <Scroll style={{ maxHeight: 260 }} contentStyle={{ gap: 8 }}>
              <If
                when={creator.localItems().length > 0}
                else={
                  <View style={{ gap: 16 }}>
                    <BaseButton {...fieldLook({ style: { height: 40, gap: 8, paddingHorizontal: 10 } })}
                      testID="wc-pick-path" disabled={creator.loadingSubfolders() || creator.submittingLocal()}
                      onPress={() => void creator.pickLocalFolders()}>
                      <Icon name="folder" size={16} tint={colors.muted} />
                      <Text style={{ flex: 1, color: colors.muted, fontSize: 13 }}>{t("/设备上的路径", "/Path on this device")}</Text>
                      <Icon name="chevron" size={12} tint={colors.muted} />
                    </BaseButton>
                    <If when={newProject()}>
                      <View style={{ gap: 8 }}>
                        <Text style={{ ...dialogText(), fontSize: 12 }}>{t("或新建项目", "Or create a project")}</Text>
                        <Input {...inputLook({ style: { height: 40 } })} testID="wc-project-name" value={project()}
                          placeholder={t("项目名称", "Project name")} readonly={creator.submittingLocal()}
                          onChange={({ value }) => { project.set(value); creator.error.set(null); }}
                          onSubmit={() => { if (!localConfirmDisabled()) createLocal(); }} />
                      </View>
                    </If>
                  </View>
                }
              >
                <Each of={creator.localItems()} key={(item) => item.key}>
                  {(item) => (
                    <LocalFolderRow
                      creator={creator}
                      item={item()}
                      editing={editingLocalKey() === item().key}
                      onStartEdit={() => editingLocalKey.set(item().key)}
                      onStopEdit={() => {
                        if (editingLocalKey() === item().key) editingLocalKey.set(null);
                      }}
                    />
                  )}
                </Each>
              </If>
            </Scroll>

            <View style={{ flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <If when={canImport()}>
                  <View style={{ flexGrow: 1, alignItems: "flex-start" }}>
                    <Button
                      testID="wc-import-dsh"
                      variant="ghost"
                      label={t("从 DSH 导入", "Import from DSH")}
                      disabled={creator.loadingSubfolders() || creator.submittingLocal()}
                      onPress={() => {
                        if (!canImport()) return;
                        batch(() => {
                          creator.closeModal();
                          creator.store.overlay.set("workspace-import");
                        });
                      }}
                    />
                  </View>
                </If>
              <Button testID="wc-add-folder" variant="secondary" icon="plus" label={t("添加目录", "Add Folder")}
                disabled={creator.loadingSubfolders() || creator.submittingLocal()}
                onPress={() => void creator.pickLocalFolders()} />
              <Button testID="wc-add-subfolders" variant="secondary" icon="folder-open" label={t("添加所有子目录", "Add Subfolders")}
                disabled={creator.loadingSubfolders() || creator.submittingLocal()}
                onPress={() => void creator.pickLocalSubfolders()} />
            </View>
          </View>
        </If>

        <If when={creator.notice() && !activeError()}>
          <Text style={{ ...dialogText(), fontSize: 12, color: colors.muted }}>{creator.notice()}</Text>
        </If>
        <If when={activeError()}>
          <Text style={{ ...dialogText(), fontSize: 12, color: colors.danger }}>{activeError()}</Text>
        </If>

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8, marginHorizontal: -24, paddingHorizontal: 24, paddingTop: 12, borderTopWidth: 1, borderColor: colors.border, flexWrap: "wrap" }}>
          <If
            when={creator.tab() === "local"}
            else={
              <If
                when={creator.isCloning()}
                else={
                  <If
                    when={creator.pendingRemoteCount() > 0}
                    else={<Button variant="secondary" label={t("关闭", "Close")} onPress={creator.closeModal} />}
                  >
                    <Button variant="secondary" disabled={creator.submittingLocal()} label={t("取消", "Cancel")} onPress={creator.closeModal} />
                    <Button
                      testID="wc-remote-confirm"
                      variant="primary"
                      disabled={remoteConfirmDisabled()}
                      label={t(`确认克隆并添加 (${creator.pendingRemoteCount()})`, `Clone & Add (${creator.pendingRemoteCount()})`)}
                      onPress={() => creator.startClones()}
                    />
                  </If>
                }
              >
                <Button
                  testID="wc-minimize"
                  variant="secondary"
                  label={t("最小化", "Minimize")}
                  onPress={creator.minimize}
                />
                <Button
                  variant="primary"
                  busy
                  disabled
                  onPress={() => {}}
                  label={t("正在克隆…", "Cloning…")}
                />
              </If>
            }
          >
            <Button variant="secondary" disabled={creator.submittingLocal()} label={t("取消", "Cancel")} onPress={creator.closeModal} />
            <Button
              testID="wc-local-confirm"
              variant="primary"
              disabled={localConfirmDisabled()}
              busy={creator.submittingLocal()}
              label={
                creator.localItems().length > 0
                  ? t(`确认添加 (${creator.localItems().length})`, `Add (${creator.localItems().length})`)
                  : t("创建", "Create")
              }
              onPress={createLocal}
            />
          </If>
        </View>
        </If>
      </View>
      <DialogNotice />
      <FilePickerDialog picker={creator.picker} />
    </Dialog>
  );
}

export function CloneProgressTray(props: { creator: WorkspaceCreator }) {
  const { creator } = props;
  const { t } = creator;
  const items = () => creator.activeOrFinishedRemoteItems();
  const visible = () => creator.minimized() && items().length > 0;
  const summary = () => {
    const total = items().length;
    const done = creator.doneRemoteCount();
    const failed = creator.errorRemoteCount();
    if (creator.isCloning()) {
      return t(`正在克隆 ${done}/${total}`, `Cloning ${done}/${total}`);
    }
    if (failed > 0) {
      return t(`克隆结束 · ${failed} 个失败`, `${failed} clone${failed === 1 ? "" : "s"} failed`);
    }
    return t(`克隆完成 (${done}/${total})`, `Cloned (${done}/${total})`);
  };

  return (
    <If when={visible()}>
      <View
        testID="clone-progress-tray"
        style={{
          marginHorizontal: 10,
          marginBottom: 8,
          padding: 10,
          borderRadius: 10,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: creator.errorRemoteCount() > 0 && !creator.isCloning() ? alpha(colors.danger, 0.5) : colors.border,
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <BaseButton
            accessibilityLabel={t("展开克隆进度", "Expand clone progress")}
            onPress={creator.restore}
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 7 }}
            hoverStyle={{ opacity: 0.85 }}
          >
            <If
              when={creator.isCloning()}
              else={
                <Icon
                  name={creator.errorRemoteCount() > 0 ? "flag" : "check"}
                  size={14}
                  tint={creator.errorRemoteCount() > 0 ? colors.danger : colors.text}
                />
              }
            >
              <Spinner size={13} tint={colors.muted} />
            </If>
            <Text style={{ flex: 1, fontSize: 12, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>
              {summary()}
            </Text>
          </BaseButton>
          <If when={!creator.isCloning()}>
            <Tool name="close" label={t("清除", "Dismiss")} onPress={creator.dismissMinimized} />
          </If>
        </View>

        <Scroll style={{ maxHeight: 120 }} contentStyle={{ gap: 7 }}>
          <Each of={items()} key={(item) => item.id}>
            {(item) => (
              <BaseButton
                onPress={creator.restore}
                style={{ gap: 3 }}
                hoverStyle={{ opacity: 0.9 }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={{ flex: 1, fontSize: 11, color: colors.text, numberOfLines: 1 }}>
                    {creator.effectiveRemoteName(item())}
                  </Text>
                  <Text
                    style={{
                      fontSize: 11,
                      color: item().status === "error" ? colors.danger : colors.muted,
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    {item().status === "done"
                      ? t("完成", "Done")
                      : item().status === "error"
                        ? t("失败", "Failed")
                        : `${item().percent}%`}
                  </Text>
                </View>
                <View style={{ height: 3, borderRadius: 2, backgroundColor: alpha(colors.text, 0.1), overflow: "hidden" }}>
                  <View
                    style={{
                      height: "100%",
                      width: `${item().status === "done" ? 100 : item().percent}%`,
                      borderRadius: 2,
                      backgroundColor: item().status === "error" ? colors.danger : colors.text,
                    }}
                  />
                </View>
              </BaseButton>
            )}
          </Each>
        </Scroll>
      </View>
    </If>
  );
}
