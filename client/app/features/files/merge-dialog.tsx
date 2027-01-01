import { signal, Text, View } from "nsh";
import { DiffView } from "nsh/base";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
} from "../../../components/gallery-ui";
import { diffViewStyles } from "../../../components/gallery-ui/look/workspace";
import { Dialog } from "../../../components/native/dialog";
import { modalEscape } from "../../../components/native/modal-escape";
import { PathLabel } from "../../../components/native/path-label";
import { Tool } from "../sessions/controls";
import type { Side } from "../ssh-workspace/merge";
import type { MergeRequest, RemoteFiles } from "../ssh-workspace/workbench-state";
import { row } from "../workspace/parts";

export function MergeDialog(p: { s: RemoteFiles; active: boolean; op: MergeRequest }) {
  const { s, op } = p;
  const { t } = s;
  const { conflicts } = op.merge;
  const title = t("对比并合并", "Compare and merge");
  const index = signal(0);
  const all = signal(!conflicts.length);
  const choices = signal<Side[]>([]);
  const ready = () => conflicts.every((_, i) => !!choices()[i]);
  const width = signal(0);
  function choose(side: Side) {
    const next = choices().slice();
    next[index()] = side;
    choices.set(next);
  }
  function content(side: Side) {
    if (all()) return op[side].text;
    const lines = conflicts[index()][side];
    // Distinguish deleting a line from keeping an empty one.
    return lines.length ? lines.join("\n") + "\n" : "";
  }
  modalEscape(() => p.active, s.dismiss, true);
  return (
    <Dialog
      open={p.active}
      animation="fade"
      accessibilityLabel={title}
      backdropStyle={backdrop()}
      closeOnSwipe={false}
      onOpenChange={({ open }) => {
        if (!open && p.active) s.dismiss();
      }}
      style={{ width: 900, maxWidth: "94%", height: 640, maxHeight: "94%", margin: "auto" }}
    >
      <View
        testID="ssh-merge-dialog"
        style={{ ...dialogCard(), flex: 1 }}
        onLayout={({ bounds }) => width.set(bounds.size.width)}
      >
        <View style={row}>
          <Text style={dialogTitle()}>{title}</Text>
          <View style={{ flex: 1, minWidth: 0 }}>
            <PathLabel path={op.path} passive />
          </View>
        </View>
        <View style={{ ...row, flexWrap: "wrap" }}>
          <Text style={{ ...dialogText(), color: colors.down }}>
            {t("− 服务器版本", "− Server")}
          </Text>
          <Text style={{ ...dialogText(), color: colors.up }}>{t("+ 我的草稿", "+ My draft")}</Text>
          <If when={conflicts.length}>
            <Button
              testID="ssh-merge-toggle"
              size="small"
              variant="ghost"
              label={all() ? t("处理冲突", "Resolve conflicts") : t("全部更改", "All changes")}
              onPress={() => all.set(!all())}
            />
          </If>
        </View>
        <If when={!conflicts.length}>
          <Text style={dialogText()}>
            {t("没有冲突，双方的更改可自动合并。", "Changes can be merged without conflicts.")}
          </Text>
        </If>
        <If when={!all()}>
          <View style={row}>
            <Text style={{ ...dialogText(), flex: 1 }}>
              {`${t("冲突", "Conflict")} ${index() + 1} / ${conflicts.length} · L${conflicts[index()].line}`}
            </Text>
            <If when={conflicts.length > 1}>
              <Tool
                name="chevron-up"
                label={t("上一处冲突", "Previous conflict")}
                testID="ssh-merge-prev"
                disabled={!index()}
                onPress={() => index.update((i) => i - 1)}
              />
              <Tool
                name="chevron-down"
                label={t("下一处冲突", "Next conflict")}
                testID="ssh-merge-next"
                disabled={index() === conflicts.length - 1}
                onPress={() => index.update((i) => i + 1)}
              />
            </If>
          </View>
        </If>
        <DiffView
          testID="ssh-merge-diff"
          oldValue={content("server")}
          newValue={content("draft")}
          language={op.path}
          layout={width() >= 760 ? "split" : "unified"}
          indicators="classic"
          lineNumbers={all()}
          softWrap
          inline="wordAlt"
          styles={diffViewStyles()}
          style={{ flex: 1, minHeight: 0 }}
        />
        <View style={{ ...row, flexWrap: "wrap" }}>
          <If when={!all()}>
            <View style={{ ...row, flexWrap: "wrap", maxWidth: "100%" }}>
              <Button
                testID="ssh-merge-server"
                label={t("采用服务器版本", "Use server version")}
                variant="secondary"
                selected={choices()[index()] === "server"}
                onPress={() => choose("server")}
              />
              <Button
                testID="ssh-merge-draft"
                label={t("保留我的草稿", "Keep my draft")}
                variant="secondary"
                selected={choices()[index()] === "draft"}
                onPress={() => choose("draft")}
              />
            </View>
          </If>
          <View
            style={{
              ...row,
              marginLeft: "auto",
              maxWidth: "100%",
              justifyContent: "flex-end",
              flexWrap: "wrap",
            }}
          >
            <Button
              testID="ssh-merge-cancel"
              label={t("取消", "Cancel")}
              variant="secondary"
              onPress={s.dismiss}
            />
            <Button
              testID="ssh-merge-apply"
              label={t("应用到草稿", "Apply to draft")}
              disabled={!ready()}
              onPress={() => s.applyMerge(choices())}
            />
          </View>
        </View>
      </View>
    </Dialog>
  );
}
