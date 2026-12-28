import { computed, List, Scroll, type ScrollRef, signal, Text, View } from "nsh";
import { Dialog } from "../../components/native/dialog";
import { Button as BaseButton, Input } from "nsh/base";
import {
  alpha,
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogTitle,
  Icon,
  inputLook,
  Spinner,
} from "../../components/gallery-ui";
import { BreadcrumbItem } from "./breadcrumb";
import { modalEscape } from "../../components/native/modal-escape";
import { FileGlyph } from "../features/files/file-tree";
import { normalizePathKey, pathBasename } from "../features/sessions/workspace-format";
import { pickerCrumbs } from "./file-picker-source";
import {
  allowed,
  createFilePicker,
  inside,
  limit,
  unique,
  type PickerRequest,
} from "./file-picker-state";
import type { FilePickerListing } from "./file-picker-types";

export { createFilePicker };
export { isLocalPickerDevice, relative, storePickerSource } from "./file-picker-source";
export type * from "./file-picker-types";

type Controller = ReturnType<typeof createFilePicker>;
export function FilePickerDialog(p: { picker: Controller }) {
  return (
    <If when={!!p.picker.dialog()}>
      <Browser picker={p.picker} request={p.picker.dialog()!} />
    </If>
  );
}

const row = { flexDirection: "row", alignItems: "center", gap: 6 } as const;
const note = () => ({ fontSize: 13, color: colors.muted });
function Browser(props: { picker: Controller; request: PickerRequest }) {
  const { picker, request } = props,
    { options: p, active } = request,
    { t } = picker;
  const id = (part: string) => `${p.testID ?? "file-picker"}-${part}`;
  const folders = p.mode === "directory";
  const title =
    p.title ?? (folders ? t("选择目录", "Select folders") : t("选择文件", "Select files"));
  const listing = signal<FilePickerListing | null>(null),
    busy = signal(false),
    hidden = signal(false);
  const creating = signal(false),
    name = signal(""),
    problem = signal(""),
    failed = signal(false);
  const selected = signal(unique(p.selected ?? []));
  const checked = (path: string) =>
    selected().some((s) => normalizePathKey(s) === normalizePathKey(path));
  const blocked = (path: string) =>
    busy() ||
    !allowed(p, path) ||
    (!!p.multiple && selected().length >= limit(p) && !checked(path));
  const current = () => listing()?.path ?? "";
  const crumbs = computed(() => (listing() ? pickerCrumbs(listing()!, p.root) : []));
  const entries = computed(() =>
    (listing()?.entries ?? []).filter(
      (e) =>
        inside(p, e.path) &&
        (hidden() || !e.name.startsWith(".")) &&
        (e.isDir !== false || (!folders && allowed(p, e.path))),
    ),
  );
  const choice = () => (folders && !p.multiple && !selected().length ? [current()] : selected());
  const ready = () =>
    !!listing() &&
    !busy() &&
    !creating() &&
    !failed() &&
    choice().length > 0 &&
    choice().length <= limit(p) &&
    choice().every((path) => allowed(p, path));
  let retryPath = p.directory ?? "";
  const trail = signal<string[]>([]);
  let bar: ScrollRef | undefined;
  function error(e: unknown) {
    problem.set(e instanceof Error ? e.message : String(e));
  }
  function toggle(path: string) {
    if (!active() || busy() || (!checked(path) && blocked(path))) return;
    problem.set("");
    if (checked(path))
      selected.set(selected().filter((s) => normalizePathKey(s) !== normalizePathKey(path)));
    else selected.set(p.multiple ? [...selected(), path] : [path]);
  }
  async function load(path: string) {
    if (!active() || busy() || !inside(p, path)) return;
    retryPath = path;
    busy.set(true);
    problem.set("");
    failed.set(false);
    creating.set(false);
    try {
      const result = await p.list(path, hidden());
      if (!active()) return;
      if (!inside(p, result.path)) throw Error(t("无法访问此目录", "Cannot access this folder"));
      if (listing() && current() !== result.path) {
        const index = trail().lastIndexOf(result.path);
        trail.set(index >= 0 ? trail().slice(0, index) : [...trail(), current()]);
      }
      if (!p.multiple) selected.set([]);
      listing.set(result);
    } catch (e) {
      if (active()) {
        failed.set(true);
        error(e);
      }
    } finally {
      if (active()) busy.set(false);
    }
  }
  function back() {
    if (busy()) return;
    if (creating()) {
      creating.set(false);
      problem.set("");
      return;
    }
    if (failed() && listing()) {
      failed.set(false);
      problem.set("");
      return;
    }
    const target = trail().at(-1) ?? crumbs().at(-2)?.path;
    if (target !== undefined) void load(target);
  }
  async function create() {
    if (!p.createFolder || !active() || busy() || !current()) return;
    const value = name().trim();
    if (!value || /[\\/\0]/.test(value) || value === "." || value === "..")
      return error(Error(t("请输入有效的文件夹名称", "Enter a valid folder name")));
    busy.set(true);
    try {
      const res = await p.createFolder(current(), value);
      if (!active()) return;
      const path = typeof res === "string" ? res : res.path;
      if (!inside(p, path)) throw Error(t("无法访问此目录", "Cannot access this folder"));
      busy.set(false);
      void load(path || current());
    } catch (e) {
      if (active()) {
        busy.set(false);
        error(e);
      }
    }
  }
  async function confirm() {
    if (!ready() || !active()) return;
    busy.set(true);
    problem.set("");
    try {
      await request.submit(choice());
    } catch (e) {
      if (active()) {
        busy.set(false);
        error(e);
      }
    }
  }
  modalEscape(() => true, picker.cancel);
  void load(retryPath);
  return (
    <Dialog
      open
      animation="fade"
      accessibilityLabel={title}
      onOpenChange={({ open }) => {
        if (!open && active()) picker.cancel();
      }}
      backdropStyle={backdrop()}
      style={{ margin: "auto", width: 560, maxWidth: "94%", height: 530, maxHeight: "90%" }}
    >
      <View
        testID={id("dialog")}
        style={{ ...dialogCard(), padding: 14, gap: 8, flex: 1, minHeight: 0 }}
      >
        <Text style={{ ...dialogTitle(), numberOfLines: 1 }}>{title}</Text>
        <View style={row}>
          <Button
            testID={id("back")}
            size="small"
            variant="ghost"
            label={t("返回", "Back")}
            onPress={back}
            disabled={
              busy() ||
              (!creating() && !(failed() && listing()) && !trail().length && crumbs().length < 2)
            }
          />
          <Scroll
            horizontal
            ref={(node) => {
              bar = node;
            }}
            testID={id("path")}
            scrollbar={false}
            style={{ flex: 1, minWidth: 0 }}
          >
            <View style={{ ...row, gap: 1 }} onLayout={() => bar?.scrollToEnd({ animated: false })}>
              <Each of={crumbs()} key="index">
                {(c, i) => (
                  <BreadcrumbItem
                    testID={id(`crumb-${i()}`)}
                    label={c().name}
                    separator={i() > 0}
                    current={i() === crumbs().length - 1}
                    onPress={() => void load(c().path)}
                  />
                )}
              </Each>
            </View>
          </Scroll>
        </View>
        <If when={!!listing()}>
          <View style={{ ...row, flexWrap: "wrap" }}>
            <Button
              testID={id("hidden")}
              size="small"
              variant="ghost"
              selected={hidden()}
              label={t("显示隐藏项", "Show hidden")}
              disabled={busy()}
              onPress={() => {
                hidden.set(!hidden());
                void load(current());
              }}
            />
            <If when={!!p.createFolder && !!current() && !failed()}>
              <Button
                testID={id("new")}
                size="small"
                variant="ghost"
                label={t("新建文件夹", "New folder")}
                disabled={busy()}
                selected={creating()}
                onPress={() => {
                  name.set("");
                  problem.set("");
                  creating.set(!creating());
                }}
              />
            </If>
          </View>
        </If>
        <If when={creating()}>
          <View style={row}>
            <Input
              testID={id("name")}
              autoFocus
              value={name()}
              {...inputLook({ style: { flex: 1 } })}
              placeholder={t("文件夹名称", "Folder name")}
              onChange={(e) => name.set(e.value)}
              onSubmit={create}
            />
            <Button
              testID={id("create")}
              size="small"
              label={t("创建", "Create")}
              disabled={busy() || !name().trim()}
              onPress={create}
            />
          </View>
        </If>
        <If when={!!problem()}>
          <View style={row}>
            <Text style={{ ...note(), flex: 1, color: colors.danger, numberOfLines: 3 }}>
              {problem()}
            </Text>
            <If when={failed()}>
              <Button
                testID={id("retry")}
                size="small"
                variant="secondary"
                label={t("重试", "Retry")}
                onPress={() => void load(retryPath)}
              />
            </If>
          </View>
        </If>
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <If when={busy()}>
            <Spinner size={18} tint={colors.muted} />
          </If>
          <If when={!busy() && !failed() && !!listing()}>
            <View style={{ gap: 2 }}>
              <If when={folders && !!p.multiple && !!current()}>
                <View style={row}>
                  <Button
                    testID={id("current")}
                    variant="secondary"
                    size="small"
                    label={
                      checked(current())
                        ? t("移除此目录", "Remove this folder")
                        : t("添加此目录", "Add this folder")
                    }
                    disabled={blocked(current())}
                    onPress={() => toggle(current())}
                  />
                </View>
              </If>
              <List
                viewport="parent"
                each={entries()}
                keyExtractor={(e) => e.path}
                estimatedItemSize={38}
              >
                {(e, i) => (
                  <View style={row}>
                    <BaseButton
                      testID={id(`entry-${i()}`)}
                      accessibilityLabel={e().name}
                      disabled={busy() || (e().isDir === false && blocked(e().path))}
                      style={{
                        ...row,
                        flex: 1,
                        minWidth: 0,
                        padding: 8,
                        borderRadius: 6,
                        backgroundColor: checked(e().path)
                          ? alpha(colors.text, 0.08)
                          : "transparent",
                      }}
                      hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}
                      onPress={() => (e().isDir !== false ? void load(e().path) : toggle(e().path))}
                    >
                      <FileGlyph path={e().path} folder={e().isDir !== false} />
                      <Text style={{ fontSize: 14, flex: 1, numberOfLines: 1, color: colors.text }}>
                        {e().name}
                      </Text>
                      <If when={e().isDir !== false}>
                        <Icon name="chevron" size={16} tint={colors.muted} />
                      </If>
                    </BaseButton>
                    <If when={folders || !!p.multiple}>
                      <Button
                        testID={id(`toggle-${i()}`)}
                        size="small"
                        variant="ghost"
                        selected={checked(e().path)}
                        label={checked(e().path) ? t("移除", "Remove") : t("选择", "Select")}
                        disabled={blocked(e().path)}
                        onPress={() => toggle(e().path)}
                      />
                    </If>
                  </View>
                )}
              </List>
              <If when={!entries().length}>
                <Text style={note()}>
                  {folders
                    ? t("没有子目录", "No subfolders")
                    : t("没有可选文件", "No files available")}
                </Text>
              </If>
              <If when={!!listing()?.truncated}>
                <Text style={note()}>{t("部分条目未显示", "Some entries are not shown")}</Text>
              </If>
            </View>
          </If>
        </Scroll>
        <If when={!!selected().length}>
          <Scroll horizontal scrollbar={false} style={{ height: 34, flexShrink: 0 }}>
            <View style={row}>
              <Each of={selected()} key={(s) => s}>
                {(path, i) => (
                  <Button
                    testID={id(`remove-${i()}`)}
                    size="small"
                    variant="secondary"
                    label={`× ${pathBasename(path())}`}
                    accessibilityLabel={path()}
                    disabled={busy()}
                    onPress={() => toggle(path())}
                  />
                )}
              </Each>
            </View>
          </Scroll>
        </If>
        <View style={{ ...row, justifyContent: "flex-end" }}>
          <Button
            testID={id("cancel")}
            label={t("取消", "Cancel")}
            variant="secondary"
            onPress={picker.cancel}
          />
          <Button
            testID={id("choose")}
            label={
              p.multiple
                ? t(`选择 (${selected().length})`, `Select (${selected().length})`)
                : t("选择", "Select")
            }
            disabled={!ready()}
            onPress={confirm}
          />
        </View>
      </View>
    </Dialog>
  );
}
