import {
  cleanup,
  computed,
  effect,
  keymap,
  List,
  signal,
  Text,
  View,
  type JSX,
  type ListRef,
} from "nsh";
import { Checkbox } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { isLocalPickerDevice } from "../../shared/workspace-access";
import {
  Button,
  CheckboxMark,
  checkboxLook,
  colors,
  controlSize,
  dialogText,
  dialogTitle,
  listRow,
  RowDivider,
  RowLabel,
  ROW_BLEED,
  Spinner,
  Status,
  terminal,
  TERMINAL_ROW,
} from "../gallery-ui";
import { modalEscape } from "./modal-escape";
import { PathLabel } from "./path-label";

type Project = { name: string; path: string; missing: boolean; sessionCount: number };
type Preview = { token: string; source: string; workspaces: Project[] };
type Result = { workspaces: number; sessions: number; failed: number };

export function WorkspaceImport(p: {
  store: DshStore;
  onClose: () => void;
  chooseFolder?: (directory?: string) => Promise<string | undefined>;
  sourceBar?: (path: string, browse: (path: string) => void) => JSX.Element;
}) {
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
  async function scan(pick = false, directory?: string) {
    if (loading() || applying() || !valid()) return;
    loading.set(true);
    try {
      if (pick) {
        const folder = await p.chooseFolder?.(directory ?? plan()?.source ?? source);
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
  const rowHeight = terminal ? 2 * TERMINAL_ROW : controlSize.row + controlSize.padding;
  return (
    <View
      testID="workspace-import"
      class={terminal ? "flex-1 gap-1" : "min-h-0 gap-3"}
      style={terminal ? {} : { flexShrink: 1 }}
    >
      <View class="flex-row items-center justify-between">
        <Text style={dialogTitle()}>{t("导入工作区", "Import workspaces")}</Text>
        <If when={!!p.chooseFolder}>
          <Button
            testID="import-choose-folder"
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
        {p.sourceBar ? (
          p.sourceBar(plan()!.source, (path) => void scan(true, path))
        ) : (
          <PathLabel path={plan()!.source} passive />
        )}
      </If>
      <List
        ref={(r) => {
          list = r;
        }}
        style={
          terminal
            ? { flex: 1, minHeight: 0 }
            : {
                flexShrink: 1,
                minHeight: 0,
                marginHorizontal: -ROW_BLEED,
                height: Math.max(2, Math.min(7, rows().length)) * rowHeight,
              }
        }
        each={rows()}
        keyExtractor={(r) => r.path}
        estimatedItemSize={rowHeight}
        empty={
          <View class="flex-1 items-center justify-center gap-2">
            <If when={loading()}>
              <Spinner size={18} tint={colors.muted} />
            </If>
            <Text
              style={
                error() && !sameHome() ? { ...dialogText(), color: colors.danger } : dialogText()
              }
            >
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
          <View style={{ paddingHorizontal: ROW_BLEED }}>
            <Checkbox
              {...listRow({ first: i() === 0, disabled: () => r().missing || applying() })}
              {...checkboxLook({ disabled: () => r().missing || applying() })}
              testID={"import-workspace-" + i()}
              class={terminal && cursor() === i() ? "group bg-sidebar-accent" : "group"}
              focusable={!terminal}
              checked={selected().has(i())}
              disabled={r().missing || applying()}
              accessibilityLabel={r().name}
              indicator={<CheckboxMark mark={selected().has(i()) ? "check" : null} />}
              onChange={() => toggle(i())}
            >
              <RowDivider show={i() > 0} />
              <View class="flex-1 min-w-0">
                <View class="flex-row">
                  <RowLabel label={r().name} />
                </View>
                <PathLabel path={r().path} passive />
              </View>
              <If
                when={r().missing}
                else={
                  <Text style={dialogText()}>
                    {t(
                      r().sessionCount + " 个会话",
                      r().sessionCount + (r().sessionCount === 1 ? " chat" : " chats"),
                    )}
                  </Text>
                }
              >
                <Status tone="warn" label={t("目录不可用", "Unavailable")} />
              </If>
            </Checkbox>
          </View>
        )}
      </List>
      <If when={terminal && !!rows().length}>
        <Text class="text-muted-foreground">
          {t("空格选择 · 回车导入", "Space select · Enter import")}
        </Text>
      </If>
      <View class="flex-row items-center gap-2">
        <Text class="flex-1" style={dialogText()}>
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
