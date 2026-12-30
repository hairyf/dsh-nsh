import { cleanup, computed, effect, keymap, List, signal, Text, View, type ListRef } from "nsh";
import { Checkbox } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import type { DshStore } from "../../shared/app-store";
import { isLocalPickerDevice } from "../../shared/workspace-access";
import { Button, CheckboxMark, checkboxLook, dialogTitle, terminal } from "../gallery-ui";
import { modalEscape } from "./modal-escape";
import { PathLabel } from "./path-label";

type Project = { name: string; path: string; missing: boolean; sessionCount: number };
type Preview = { token: string; source: string; workspaces: Project[] };
type Result = { workspaces: number; sessions: number; failed: number };

export function WorkspaceImport(p: { store: DshStore; onClose: () => void }) {
  const s = p.store;
  const t = (zh: string, en: string) => (s.settings().lang === "zh-CN" ? zh : en);
  const scope = s.deviceScope();
  const plan = signal<Preview | null>(null),
    error = signal(""),
    loading = signal(false),
    applying = signal(false);
  const selected = signal(new Set<number>());
  const cursor = signal(0);
  const sameHome = signal(false);
  let list: ListRef | undefined;
  let source: string | undefined,
    disposed = false;
  const valid = () => !disposed && scope === s.deviceScope() && isLocalPickerDevice(s);
  cleanup(() => {
    disposed = true;
  });
  effect(() => {
    if (!valid()) p.onClose();
  });
  const cancel = () => {
    if (!applying()) p.onClose();
  };
  modalEscape(() => true, cancel);
  const rows = computed(() => plan()?.workspaces ?? []);
  function toggle(index: number) {
    const project = rows()[index];
    if (!project || applying() || project.missing) return;
    const next = new Set(selected());
    if (!next.delete(index)) next.add(index);
    selected.set(next);
  }
  async function scan(pick = false) {
    if (loading() || applying() || !valid()) return;
    loading.set(true);
    try {
      if (pick) {
        const folder = await FileDialog.openFolder({
          title: t("选择 DSH 数据目录", "Choose a DSH data folder"),
        });
        if (!folder || !valid()) return;
        source = folder;
      }
      error.set("");
      sameHome.set(false);
      plan.set(null);
      selected.set(new Set());
      cursor.set(0);
      const preview = await s.requestAsync<Preview>(
        "workspaceImport/preview",
        source ? { source } : {},
      );
      if (valid()) plan.set(preview);
    } catch (e) {
      if (!valid()) return;
      const msg = String(e);
      sameHome.set(msg.includes("import/same-home"));
      error.set(
        sameHome()
          ? t("已在使用这个目录中的工作区。", "These workspaces are already in use.")
          : msg.includes("import/not-found")
            ? t("未找到 DSH 数据目录。", "No DSH data folder found.")
            : t(
                "无法读取工作区，请检查目录和访问权限。",
                "Could not read workspaces. Check the folder and permissions.",
              ),
      );
    } finally {
      if (!disposed) loading.set(false);
    }
  }
  async function apply() {
    const preview = plan();
    if (!valid() || !preview || loading() || applying() || !selected().size) return;
    applying.set(true);
    try {
      const result = await s.requestAsync<Result>("workspaceImport/apply", {
        token: preview.token,
        confirmed: true,
        selected: [...selected()],
      });
      if (!valid()) return;
      s.refreshBootstrap();
      if (result.failed) {
        plan.set(null);
        selected.set(new Set());
        error.set(
          t(
            `${result.failed} 项导入失败，请检查源文件后重试。`,
            `${result.failed} imports failed. Check the source files and retry.`,
          ),
        );
        return;
      }
      p.onClose();
      s.showNotice(
        t("导入完成", "Import complete"),
        t(
          `${result.workspaces} 个工作区，${result.sessions} 个会话`,
          `${result.workspaces} workspaces, ${result.sessions} chats`,
        ),
        "success",
      );
    } catch (e) {
      if (!valid()) return;
      plan.set(null);
      selected.set(new Set());
      error.set(
        String(e).includes("import/local-only")
          ? t("请先连接本机 DSH。", "Connect to local DSH first.")
          : t("请刷新列表后重试。", "Refresh the list and try again."),
      );
    } finally {
      if (!disposed) applying.set(false);
    }
  }
  void scan();
  if (terminal) {
    const move = (by: number) => {
      const index = Math.min(rows().length - 1, Math.max(0, cursor() + by));
      if (index < 0) return;
      cursor.set(index);
      list?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    };
    keymap.bind(
      {
        up: () => move(-1),
        down: () => move(1),
        space: () => toggle(cursor()),
        enter: () => void (sameHome() ? cancel() : error() ? scan() : apply()),
      },
      { when: "notEditing" },
    );
  }
  const sessionCount = computed(() =>
    [...selected()].reduce((n, index) => n + (rows()[index]?.sessionCount ?? 0), 0),
  );
  return (
    <View
      testID="workspace-import"
      class={terminal ? "flex-1 gap-1" : "min-h-0 gap-3"}
      style={
        terminal
          ? {}
          : { flexShrink: 1, height: Math.min(480, 126 + Math.max(rows().length, 2) * 48) }
      }
    >
      <View class="flex-row items-center justify-between">
        <Text style={dialogTitle()}>{t("导入工作区", "Import workspaces")}</Text>
        <If when={!terminal}>
          <Button
            size="small"
            variant="ghost"
            icon="folder-open"
            label={t("选择数据目录", "Choose data folder")}
            disabled={loading() || applying()}
            onPress={() => void scan(true)}
          />
        </If>
      </View>
      <If when={!!plan()}>
        <PathLabel path={plan()!.source} passive />
      </If>
      <List
        ref={(r) => {
          list = r;
        }}
        class="flex-1 min-h-0"
        each={rows()}
        keyExtractor={(r) => r.path}
        estimatedItemSize={terminal ? 2 : 48}
        empty={
          <View class="flex-1 items-center justify-center gap-2">
            <Text class="text-muted-foreground">
              {loading()
                ? t("正在读取工作区…", "Reading workspaces…")
                : error() || t("没有可导入的工作区", "No workspaces to import")}
            </Text>
            <If when={!!error() && !sameHome() && !loading()}>
              <Button
                variant="secondary"
                size="small"
                label={t("重试", "Retry")}
                onPress={() => void scan()}
              />
            </If>
          </View>
        }
      >
        {(r, i) => (
          <Checkbox
            {...checkboxLook({ disabled: () => r().missing || applying() })}
            testID={"import-workspace-" + i()}
            class={
              terminal
                ? cursor() === i()
                  ? "flex-row items-center gap-1 bg-sidebar-accent"
                  : "flex-row items-center gap-1"
                : "flex-row items-center gap-3 py-2"
            }
            checked={selected().has(i())}
            disabled={r().missing || applying()}
            accessibilityLabel={r().name}
            indicator={<CheckboxMark mark={selected().has(i()) ? "check" : null} />}
            onChange={() => toggle(i())}
          >
            <View class="flex-1 min-w-0">
              <Text
                class={r().missing ? "text-muted-foreground" : "text-foreground"}
                style={{ numberOfLines: 1 }}
              >
                {r().name}
              </Text>
              <PathLabel path={r().path} passive />
            </View>
            <Text class="text-muted-foreground">
              {r().missing
                ? t("目录不可用", "Unavailable")
                : t(
                    r().sessionCount + " 个会话",
                    r().sessionCount + (r().sessionCount === 1 ? " chat" : " chats"),
                  )}
            </Text>
          </Checkbox>
        )}
      </List>
      <If when={terminal && !!rows().length}>
        <Text class="text-muted-foreground">
          {t("空格选择 · 回车导入", "Space select · Enter import")}
        </Text>
      </If>
      <View class="flex-row items-center gap-2">
        <Text class="flex-1 text-muted-foreground">
          {selected().size
            ? t(
                `${selected().size} 个工作区，${sessionCount()} 个会话`,
                `${selected().size} ${selected().size === 1 ? "workspace" : "workspaces"}, ${sessionCount()} ${sessionCount() === 1 ? "chat" : "chats"}`,
              )
            : ""}
        </Text>
        <Button
          testID="import-cancel"
          variant="secondary"
          label={sameHome() ? t("关闭", "Close") : t("取消", "Cancel")}
          disabled={applying()}
          onPress={cancel}
        />
        <If when={!sameHome()}>
          <Button
            testID="import-confirm"
            label={t("导入", "Import")}
            disabled={!selected().size || loading()}
            busy={applying()}
            onPress={() => void apply()}
          />
        </If>
      </View>
    </View>
  );
}
