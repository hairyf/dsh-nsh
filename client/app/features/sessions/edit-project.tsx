import { cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  backdrop,
  Button,
  dialogCard,
  dialogTitle,
  inputLook,
} from "../../../components/gallery-ui/index";
import { Dialog } from "../../../components/native/dialog";
import { modalEscape } from "../../../components/native/modal-escape";
import type { WorkspaceRecord } from "../../../shared/domain-types";
import { Note } from "../../pages/layout";
import { createFilePicker, FilePickerDialog, storePickerSource } from "../../ui/file-picker";
import { Glyph, Tool } from "./controls";
import type { Sidebar } from "./sidebar-state";
import { normalizePathKey, parentPath, pathBasename } from "./workspace-format";

const resources = (paths: string[]) => paths.map((path) => ({ kind: "dir", path }));

export function EditProject(props: { sidebar: Sidebar }) {
  const { store, t, editingProject } = props.sidebar;
  const original = editingProject()!;
  const owner = store.deviceScope();
  const current = computed(() => store.workspaces().find((row) => row.id === original.id));
  const name = signal<string | undefined>(undefined);
  const edited = signal<string[] | undefined>(undefined);
  const title = () => name() ?? current()?.name ?? original.name;
  const saved = () => current()?.directories;
  const paths = computed(() => edited() ?? (saved()?.length ? saved()! : [original.path]));
  const missing = signal<string[]>([]);
  const busy = signal(false);
  const error = signal("");
  const picker = createFilePicker(t);
  let mounted = true;
  const live = () => mounted && store.deviceScope() === owner && editingProject() === original;
  const close = () => editingProject.set(null);
  cleanup(() => {
    mounted = false;
    picker.cancel();
  });
  modalEscape(
    () => true,
    () => {
      if (!busy()) close();
    },
  );
  effect(() => {
    if (store.deviceScope() !== owner || !current()) close();
  });
  function rpc<T>(method: string, request: object) {
    return store.requestAsync<T>("dsh/rpc", { method, args: { request } });
  }
  async function check(folders: string[]) {
    const result = await rpc<{ unavailable: { path: string }[] }>("workspace/checkResources", {
      resources: resources(folders),
    }).catch(() => null);
    if (live() && folders === paths())
      missing.set(result?.unavailable.map((row) => row.path) ?? []);
  }
  effect(() => {
    void check(paths());
  });
  async function add() {
    try {
      const source = storePickerSource(store, undefined, live);
      const selected = await picker.pick({
        ...source,
        mode: "directory",
        multiple: true,
        title: t("添加文件夹", "Add folder"),
      });
      if (!live() || !selected.length) return;
      const unique = new Map(
        [...paths(), ...selected].map((path) => [normalizePathKey(path), path]),
      );
      edited.set([...unique.values()]);
    } catch (cause) {
      if (live()) error.set(String(cause));
    }
  }
  async function save() {
    const project = current();
    const value = title().trim();
    if (!live() || busy() || !project || !value) return;
    busy.set(true);
    error.set("");
    try {
      if (edited() && JSON.stringify(edited()) !== JSON.stringify(saved())) {
        if (
          !saved()?.length ||
          !project.environmentId ||
          project.environmentId !== original.environmentId
        )
          throw Error(t("请重新打开项目", "Reopen the project"));
        await rpc("workspace/updateEnvironment", {
          environmentId: project.environmentId,
          resources: resources(paths()),
        });
        if (!live()) return;
        const changed = paths();
        store.workspaces.update((rows) =>
          rows.map((row) =>
            row.id === project.id ? { ...row, directories: changed, path: changed[0] } : row,
          ),
        );
        edited.set(undefined);
      }
      if (name() !== undefined && value !== project.name) {
        await rpc("workspace/rename", { workspaceId: project.id, title: value });
        if (!live()) return;
        store.workspaces.update((rows) =>
          rows.map((row) => (row.id === project.id ? { ...row, name: value } : row)),
        );
        name.set(undefined);
      }
      const rows = await store.requestAsync<WorkspaceRecord[]>("workspaces/list");
      if (!live()) return;
      store.workspaces.set(rows);
      close();
    } catch (cause) {
      if (!live()) return;
      error.set(String(cause));
      void check(paths());
      busy.set(false);
    }
  }
  const editable = () => !!current()?.environmentId && !!saved()?.length;
  const label = t("编辑工作区", "Edit workspace");
  return (
    <Dialog
      open
      animation="fade"
      role="dialog"
      accessibilityLabel={label}
      backdropStyle={backdrop()}
      closeOnEscape={!busy()}
      closeOnBackdropPress={!busy()}
      closeOnSwipe={!busy()}
      onOpenChange={({ open }) => {
        if (!open && !busy()) close();
      }}
      style={{ margin: "auto", width: 480, maxWidth: "88%", maxHeight: "88%" }}
    >
      <View testID="edit-project" style={{ ...dialogCard(), gap: 12, maxHeight: "100%" }}>
        <View class="flex-row items-center justify-between">
          <Text style={dialogTitle()}>{label}</Text>
          <Tool name="close" label={t("关闭", "Close")} disabled={busy()} onPress={close} />
        </View>
        <Input
          {...inputLook()}
          testID="project-name"
          autoFocus
          disabled={busy()}
          accessibilityLabel={t("工作区名称", "Workspace name")}
          value={title()}
          onChange={({ value }) => name.set(value)}
          onSubmit={save}
        />
        <Note text={t("目录", "Folders")} />
        <Scroll style={{ flexShrink: 1 }}>
          <Each of={paths()}>
            {(path) => (
              <View class="flex-row items-center gap-2 py-1">
                <Glyph name="folder" size={16} />
                <View class="flex-1 flex-row items-center gap-1">
                  <Text class="text-foreground" style={{ numberOfLines: 1, flexShrink: 1 }}>
                    {pathBasename(path()) || path()}
                  </Text>
                  <Text
                    class={
                      missing().includes(path()) ? "text-destructive" : "text-muted-foreground"
                    }
                    style={{ numberOfLines: 1, flex: 1 }}
                  >
                    {missing().includes(path())
                      ? t("目录不可用", "Unavailable")
                      : parentPath(path())}
                  </Text>
                </View>
                <If when={paths().length > 1 && paths()[0] === path()}>
                  <Note text={t("主目录", "Main")} />
                </If>
                <If when={editable()}>
                  <If when={paths()[0] !== path()}>
                    <Button
                      size="small"
                      variant="secondary"
                      label={t("设为主目录", "Make main")}
                      disabled={busy() || missing().includes(path())}
                      onPress={() =>
                        edited.set([path(), ...paths().filter((item) => item !== path())])
                      }
                    />
                  </If>
                  <Tool
                    name="close"
                    label={t("移除 ", "Remove ") + path()}
                    disabled={busy() || paths().length === 1}
                    onPress={() => edited.set(paths().filter((item) => item !== path()))}
                  />
                </If>
              </View>
            )}
          </Each>
        </Scroll>
        <If when={editable()}>
          <Button
            variant="secondary"
            disabled={busy()}
            label={t("添加文件夹", "Add folder")}
            onPress={add}
          />
          <Note
            text={t(
              "目录的修改对这个工作区的全部会话生效，已有会话从下一轮开始使用新的目录。",
              "Folder changes apply to every session in this workspace. Existing sessions use the new folders from the next turn.",
            )}
          />
        </If>
        <If when={error()}>
          <Note error text={error()} />
        </If>
        <View class="flex-row justify-end gap-2">
          <Button
            variant="secondary"
            disabled={busy()}
            label={t("取消", "Cancel")}
            onPress={close}
          />
          <Button
            testID="save-project"
            variant="primary"
            disabled={busy() || !title().trim()}
            busy={busy()}
            label={t("保存", "Save")}
            onPress={save}
          />
        </View>
      </View>
      <FilePickerDialog picker={picker} />
    </Dialog>
  );
}
