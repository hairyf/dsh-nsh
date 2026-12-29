import { reportFailure } from "../../../failure";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/project/components/edit-repository-modal.tsx */
import { effect, signal, Text, View } from "nsh";
import { createMutation, useQueryClient } from "nsh-query";
import { patchApiSupermeshProjectId, patchApiSupermeshRepositoryId } from "../../../apis";
import type { GetApiSupermeshProjectResponse } from "../../../apis/index.type";
import { Button, colors, Input, Modal, Segmented } from "../../../components/primitives";
import { keys } from "../../../config/query-keys";
import { useTranslation } from "../../../hooks/use-translation";
import { fromUiVideoDemoChoice, toUiVideoDemoChoice, type UiVideoDemoChoice } from "../model";

type ProjectItem = GetApiSupermeshProjectResponse[number];
type RepoItem = ProjectItem["repositories"][number];

export function EditRepositoryModal(props: {
  open: boolean;
  repository: RepoItem | null;
  project?: ProjectItem | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const name = signal("");
  const defaultBranch = signal("");
  const uiVideoDemo = signal<UiVideoDemoChoice>("inherit");

  effect(() => {
    const repo = props.repository;
    const proj = props.project;
    if (!props.open || !repo) return;
    name.set(repo.name);
    defaultBranch.set(repo.defaultBranch ?? "");
    uiVideoDemo.set(toUiVideoDemoChoice(proj?.uiVideoDemo));
  });

  const saveMutation = createMutation(() => ({
    mutationFn: async () => {
      await patchApiSupermeshRepositoryId(
        { id: encodeURIComponent(props.repository!.id) },
        {
          name: name().trim(),
          ...(props.repository?.gitAvailable === false
            ? {}
            : { defaultBranch: defaultBranch().trim() || null }),
        },
      );
      if (props.project) {
        const resolvedUiVideoDemo = fromUiVideoDemoChoice(uiVideoDemo());
        if (resolvedUiVideoDemo !== (props.project.uiVideoDemo ?? null)) {
          await patchApiSupermeshProjectId(
            { id: encodeURIComponent(props.project.id) },
            { uiVideoDemo: resolvedUiVideoDemo },
          );
        }
      }
    },
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.project }),
      client.invalidateQueries({ queryKey: keys.repository }),
      client.invalidateQueries({ queryKey: keys.ticket }),
      client.invalidateQueries({ queryKey: keys.pending }),
    ]),
  }));

  const handleSave = async () => {
    if (!props.repository || !name().trim() || saveMutation.isPending) return;
    try {
      await saveMutation.mutateAsync();
      props.onClose();
    } catch (reason) {
      reportFailure(reason instanceof Error ? reason.message : t("commonError"));
    }
  };

  const inputStyle = {
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    fontSize: 12,
    color: colors.text,
    placeholderColor: colors.faint,
  };

  return (
    <Modal
      open={props.open}
      onClose={() => { if (!saveMutation.isPending) props.onClose(); }}
      title={t("projectRepoEditTitle")}
      closeLabel={t("commonCancel")}
      footer={
        <>
          <Button
            size="small"
            variant="secondary"
            disabled={saveMutation.isPending}
            label={t("commonCancel")}
            onPress={props.onClose}
          />
          <Button
            size="small"
            variant="primary"
            busy={saveMutation.isPending}
            disabled={saveMutation.isPending || !name().trim()}
            label={t(saveMutation.isPending ? "commonSaving" : "commonSave")}
            onPress={() => void handleSave()}
          />
        </>
      }
    >
      <View style={{ gap: 14 }}>
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("projectAddRepoName")}</Text>
          <Input
            value={name()}
            disabled={saveMutation.isPending}
            accessibilityLabel={t("projectAddRepoName")}
            style={inputStyle}
            onChange={({ value }) => name.set(value)}
          />
        </View>

        <If
          when={props.repository?.gitAvailable !== false}
          else={<Text class="text-xs text-muted-foreground">{t("projectRepoPlainEditHint")}</Text>}
        >
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>
              {t("projectAddRepoDefaultBranch")}
            </Text>
            <Input
              value={defaultBranch()}
              disabled={saveMutation.isPending}
              placeholder={t("projectAddRepoDefaultBranchPlaceholder")}
              accessibilityLabel={t("projectAddRepoDefaultBranch")}
              style={inputStyle}
              onChange={({ value }) => defaultBranch.set(value)}
            />
          </View>
        </If>

        <If when={!!props.project}>
          <View style={{ gap: 6, alignItems: "flex-start" }}>
            <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("projectUiVideoDemo")}</Text>
            <View style={{ opacity: saveMutation.isPending ? 0.5 : 1, pointerEvents: saveMutation.isPending ? "none" : "auto" }}>
              <Segmented
                size="small"
                value={uiVideoDemo()}
                onChange={next => uiVideoDemo.set(next)}
                options={[
                  { value: "inherit", label: t("projectUiVideoDemoInherit") },
                  { value: "on", label: t("projectUiVideoDemoOn") },
                  { value: "off", label: t("projectUiVideoDemoOff") },
                ]}
              />
            </View>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("projectUiVideoDemoHelp")}</Text>
          </View>
        </If>

      </View>
    </Modal>
  );
}
