import { PathLabel } from "../../../components/native/path-label";
import { modalEscape } from "../../../components/native/modal-escape";
import { Canvas, platform, Scroll, signal, Text, View } from "nsh";
import { Dialog, Input, Menu, MenuItem } from "nsh/base";
import {
  alpha,
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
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
import { Glyph, Tool } from "./controls";
import type { PendingFolder, RemoteCloneItem, WorkspaceCreator } from "./workspace-creator-state";
import { formatDisplayLabel, NAME_FORMATS, type NameFormat } from "./workspace-format";

function CloudGlyph(props: { size?: number; tint?: string }) {
  const size = props.size ?? 16;
  return (
    <Canvas
      style={{ width: size, height: size, pointerEvents: "none" }}
      draw={(c, { width }) => {
        c.scale(width / 20, width / 20);
        c.lineWidth = 1.5;
        c.strokeStyle = props.tint ?? colors.muted;
        c.lineJoin = c.lineCap = "round";
        c.beginPath();
        c.moveTo(5.8, 15.2);
        c.lineTo(14.5, 15.2);
        c.bezierCurveTo(17.2, 15.2, 18.6, 13.4, 18.4, 11.2);
        c.bezierCurveTo(18.2, 9.2, 16.5, 7.8, 14.4, 7.9);
        c.bezierCurveTo(13.8, 5.2, 11.4, 3.6, 8.8, 4.1);
        c.bezierCurveTo(6.4, 4.5, 4.8, 6.4, 4.6, 8.7);
        c.bezierCurveTo(2.7, 9.1, 1.5, 10.6, 1.6, 12.4);
        c.bezierCurveTo(1.7, 14.1, 3.5, 15.2, 5.8, 15.2);
        c.closePath();
        c.stroke();
      }}
    />
  );
}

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
        <View
          role="button"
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
          <Text style={{ fontSize: 12, color: format() ? colors.text : colors.muted }}>
            {format() ? formatDisplayLabel(format()!) : t("名称格式", "Name format")}
          </Text>
          <Icon name="chevron-down" size={16} tint={colors.muted} />
        </View>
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
            <View
              role="button"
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
            </View>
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
  editingDir: boolean;
  onStartEditName: () => void;
  onStopEditName: () => void;
  onStartEditDir: () => void;
  onStopEditDir: () => void;
}) {
  const { creator, item } = props;
  const { t, effectiveRemoteName, remoteValidation, renameRemoteItem, setRemoteTargetDir, pickRemoteTargetDir, removeRemoteItem, retryRemoteItem } = creator;
  const nameDraft = signal(effectiveRemoteName(item));
  const dirDraft = signal(item.targetDir);
  const invalid = () => remoteValidation().invalidIds.has(item.id);
  const editable = () => item.status === "pending" || item.status === "error";

  const commitName = () => {
    const val = nameDraft().trim();
    if (val) renameRemoteItem(item.id, val);
    props.onStopEditName();
  };
  const commitDir = () => {
    const val = dirDraft().trim();
    if (val) setRemoteTargetDir(item.id, val);
    props.onStopEditDir();
  };

  return (
    <View
      testID={`wc-remote-${item.id}`}
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: invalid() || item.status === "error" ? colors.danger : colors.border,
        backgroundColor: invalid() ? alpha(colors.danger, 0.08) : colors.inset,
        padding: 10,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <CloudGlyph size={15} tint={item.status === "error" ? colors.danger : colors.muted} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <If
            when={props.editingName && editable()}
            else={
              <View
                role={editable() ? "button" : undefined}
                accessibilityLabel={t("工作区名称", "Workspace name")}
                onPress={editable() ? () => {
                  nameDraft.set(effectiveRemoteName(item));
                  props.onStartEditName();
                } : undefined}
                style={{ flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", maxWidth: "100%" }}
                hoverStyle={editable() ? { opacity: 0.85 } : undefined}
              >
                <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
                  {effectiveRemoteName(item)}
                </Text>
                <If when={editable()}>
                  <Glyph name="compose" size={12} tint={colors.muted} />
                </If>
              </View>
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
        <If when={item.status === "cloning"}>
          <Text style={{ fontSize: 12, color: colors.muted, fontVariant: ["tabular-nums"] }}>
            {`${item.percent}%`}
          </Text>
        </If>
        <If when={item.status === "done"}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            <Icon name="check" size={13} tint={colors.text} />
            <Text style={{ fontSize: 11, color: colors.text }}>{t("已完成", "Done")}</Text>
          </View>
        </If>
        <If when={item.status === "error"}>
          <Button
            variant="ghost"
            size="small"
            label={t("重试", "Retry")}
            onPress={() => retryRemoteItem(item.id)}
          />
        </If>
        <If when={item.status !== "cloning"}>
          <Tool
            name="close"
            label={t("移除", "Remove")}
            onPress={() => removeRemoteItem(item.id)}
          />
        </If>
      </View>

      <Text style={{ fontSize: 11, color: colors.muted, numberOfLines: 1, paddingLeft: 23 }}>
        {item.url}
      </Text>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 23 }}>
        <Glyph name="folder" size={13} tint={colors.muted} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <If
            when={props.editingDir && editable()}
            else={
              <View
                role={editable() ? "button" : undefined}
                accessibilityLabel={t("克隆目录", "Clone directory")}
                onPress={editable() ? () => {
                  dirDraft.set(item.targetDir);
                  props.onStartEditDir();
                } : undefined}
                hoverStyle={editable() ? { opacity: 0.85 } : undefined}
              >
                <Text style={{ fontSize: 12, color: colors.text, numberOfLines: 1 }}>
                  {item.targetDir}
                </Text>
              </View>
            }
          >
            <Input
              autoFocus
              selectTextOnFocus
              value={dirDraft()}
              accessibilityLabel={t("克隆目录", "Clone directory")}
              onChange={({ value }) => dirDraft.set(value)}
              onBlur={commitDir}
              onSubmit={commitDir}
              onKeyDown={(e) => {
                if (e.key === "Escape" && !e.isComposing) props.onStopEditDir();
              }}
              {...inputLook({ style: { height: 24, fontSize: 12 } })}
            />
          </If>
        </View>
        <If when={editable() && platform.desktop}>
          <Tool
            name="folder-open"
            label={t("选择克隆目录", "Choose clone directory")}
            onPress={() => { void pickRemoteTargetDir(item.id); }}
          />
        </If>
      </View>

      <If when={item.status !== "pending"}>
        <View style={{ gap: 4, paddingLeft: 23, paddingTop: 2 }}>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: alpha(colors.text, 0.1), overflow: "hidden" }}>
            <View
              style={{
                height: "100%",
                width: `${item.status === "done" ? 100 : item.percent}%`,
                borderRadius: 2,
                backgroundColor: item.status === "error" ? colors.danger : colors.text,
              }}
            />
          </View>
          <If when={item.error || item.stage}>
            <Text style={{ fontSize: 11, color: item.status === "error" ? colors.danger : colors.muted, numberOfLines: 2 }}>
              {item.error ?? item.stage}
            </Text>
          </If>
        </View>
      </If>
    </View>
  );
}

export function WorkspaceCreatorModal(props: { creator: WorkspaceCreator }) {
  const { creator } = props;
  const { t } = creator;
  const cancel = () => { if (!creator.submittingLocal()) creator.closeModal(); };
  modalEscape(creator.open, cancel);
  const urlDraft = signal("");
  const localPathDraft = signal("");
  const editingLocalKey = signal<string | null>(null);
  const editingRemoteNameId = signal<string | null>(null);
  const editingRemoteDirId = signal<string | null>(null);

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
    creator.localItems().length === 0 ||
    !!creator.localValidation().firstError;

  const remoteConfirmDisabled = () =>
    creator.pendingRemoteCount() === 0 || !!creator.remoteValidation().firstError;

  return (
    <Dialog
      open
      animation="fade"
      role="dialog"
      accessibilityLabel={t("创建项目", "Create project")}
      closeOnEscape={!creator.submittingLocal()} closeOnBackdropPress={!creator.submittingLocal()} closeOnSwipe={!creator.submittingLocal()}
      onOpenChange={({ open }) => { if (!open) cancel(); }}
      backdropStyle={backdrop()}
      style={{ margin: "auto", width: 540, maxWidth: "92%", maxHeight: "88%" }}
    >
      <View testID="workspace-creator-modal" style={{ ...dialogCard(), gap: 14, maxHeight: "100%" }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={dialogTitle()}>{t("创建项目", "Create project")}</Text>
          <Tool name="close" label={t("关闭", "Close")} onPress={cancel} />
        </View>

        <View
          role="tablist"
          style={{
            flexDirection: "row",
            padding: 3,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.inset,
            gap: 2,
          }}
        >
          <View
            role="tab"
            testID="wc-tab-local"
            accessibilityState={{ selected: creator.tab() === "local" }}
            onPress={() => {
              creator.error.set(null);
              creator.notice.set(null);
              creator.tab.set("local");
            }}
            style={{
              flex: 1,
              height: 32,
              borderRadius: 999,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              backgroundColor: creator.tab() === "local" ? colors.surface : "transparent",
              borderWidth: creator.tab() === "local" ? 1 : 0,
              borderColor: colors.border,
            }}
            hoverStyle={creator.tab() === "local" ? undefined : { backgroundColor: alpha(colors.text, 0.05) }}
          >
            <Glyph name="monitor" size={14} tint={creator.tab() === "local" ? colors.text : colors.muted} />
            <Text style={{ fontSize: 13, fontWeight: creator.tab() === "local" ? "600" : "500", color: creator.tab() === "local" ? colors.text : colors.muted }}>
              {t("此计算机", "This computer")}
            </Text>
          </View>
          <View
            role="tab"
            testID="wc-tab-remote"
            accessibilityState={{ selected: creator.tab() === "remote" }}
            onPress={() => {
              creator.error.set(null);
              creator.notice.set(null);
              creator.tab.set("remote");
            }}
            style={{
              flex: 1,
              height: 32,
              borderRadius: 999,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              backgroundColor: creator.tab() === "remote" ? colors.surface : "transparent",
              borderWidth: creator.tab() === "remote" ? 1 : 0,
              borderColor: colors.border,
            }}
            hoverStyle={creator.tab() === "remote" ? undefined : { backgroundColor: alpha(colors.text, 0.05) }}
          >
            <CloudGlyph size={14} tint={creator.tab() === "remote" ? colors.text : colors.muted} />
            <Text style={{ fontSize: 13, fontWeight: creator.tab() === "remote" ? "600" : "500", color: creator.tab() === "remote" ? colors.text : colors.muted }}>
              {t("远程", "Remote")}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.muted }}>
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
                <Button
                  testID="wc-remote-add"
                  variant="secondary"
                  label={t("添加", "Add")}
                  disabled={!urlDraft().trim()}
                  onPress={submitUrl}
                />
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
                      <CloudGlyph size={22} tint={colors.muted} />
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
                        editingDir={editingRemoteDirId() === item().id}
                        onStartEditName={() => editingRemoteNameId.set(item().id)}
                        onStopEditName={() => {
                          if (editingRemoteNameId() === item().id) editingRemoteNameId.set(null);
                        }}
                        onStartEditDir={() => editingRemoteDirId.set(item().id)}
                        onStopEditDir={() => {
                          if (editingRemoteDirId() === item().id) editingRemoteDirId.set(null);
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
                    <Glyph name="folder" size={22} tint={colors.muted} />
                    <Text style={{ fontSize: 12, color: colors.muted }}>
                      {t("暂未添加目录，点击下方按钮选择", "No folders selected yet. Use the actions below to add.")}
                    </Text>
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

            <If
              when={platform.desktop}
              else={
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Input
                    value={localPathDraft()}
                    placeholder={t("输入文件夹路径", "Enter folder path")}
                    onChange={({ value }) => localPathDraft.set(value)}
                    onSubmit={() => {
                      if (creator.addLocalPath(localPathDraft())) localPathDraft.set("");
                    }}
                    {...inputLook({ style: { flex: 1, minWidth: 0, height: 34 } })}
                  />
                  <Button
                    variant="secondary"
                    label={t("添加", "Add")}
                    disabled={!localPathDraft().trim()}
                    onPress={() => {
                      if (creator.addLocalPath(localPathDraft())) localPathDraft.set("");
                    }}
                  />
                </View>
              }
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Button
                  testID="wc-add-folder"
                  variant="secondary"
                  icon="plus"
                  label={t("添加目录", "Add Folder")}
                  disabled={creator.loadingSubfolders() || creator.submittingLocal()}
                  onPress={() => { void creator.pickLocalFolders(); }}
                />
                <Button
                  testID="wc-add-subfolders"
                  variant="secondary"
                  icon="folder-open"
                  label={creator.loadingSubfolders() ? t("正在读取子目录…", "Loading subfolders…") : t("添加所有子目录", "Add Subfolders")}
                  busy={creator.loadingSubfolders()}
                  disabled={creator.submittingLocal()}
                  onPress={() => { void creator.pickLocalSubfolders(); }}
                />
              </View>
            </If>
          </View>
        </If>

        <If when={creator.notice() && !activeError()}>
          <Text style={{ ...dialogText(), fontSize: 12, color: colors.muted }}>{creator.notice()}</Text>
        </If>
        <If when={activeError()}>
          <Text style={{ ...dialogText(), fontSize: 12, color: colors.danger }}>{activeError()}</Text>
        </If>

        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: 2 }}>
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
                  : t("确认添加", "Add")
              }
              onPress={() => creator.confirmLocal()}
            />
          </If>
        </View>
      </View>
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
          <View
            role="button"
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
          </View>
          <If when={!creator.isCloning()}>
            <Tool name="close" label={t("清除", "Dismiss")} onPress={creator.dismissMinimized} />
          </If>
        </View>

        <Scroll style={{ maxHeight: 120 }} contentStyle={{ gap: 7 }}>
          <Each of={items()} key={(item) => item.id}>
            {(item) => (
              <View
                role="button"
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
              </View>
            )}
          </Each>
        </Scroll>
      </View>
    </If>
  );
}
