import { InlineChoiceMenu } from "../../../components/inline-choice-menu";
import { reportFailure } from "../../../failure";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/project/components/project-modal.tsx */
import { effect, signal, Text, View } from "nsh";
import { createMutation, useQueryClient } from "nsh-query";
import { patchApiSupermeshProjectId, postApiSupermeshProject } from "../../../apis";
import type { GetApiSupermeshMainAgentResponse, GetApiSupermeshProjectResponse } from "../../../apis/index.type";
import {
  Button,
  colors,
  Input,
  Modal,
  Segmented,
} from "../../../components/primitives";
import { keys } from "../../../config/query-keys";
import { useTranslation } from "../../../hooks/use-translation";
import { fromUiVideoDemoChoice, toUiVideoDemoChoice, type UiVideoDemoChoice } from "../model";

type ProjectItem = GetApiSupermeshProjectResponse[number];
type MainAgentItem = GetApiSupermeshMainAgentResponse[number];

export function ProjectModal(props: {
  open: boolean;
  project: ProjectItem | null;
  mainAgents: readonly MainAgentItem[];
  agentsLoading: boolean;
  agentsError: string | null;
  reloadAgents: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const name = signal("");
  const mainAgentId = signal<string>("__auto__");
  const uiVideoDemo = signal<UiVideoDemoChoice>("inherit");

  effect(() => {
    const project = props.project;
    if (!props.open) return;
    name.set(project?.name ?? "");
    mainAgentId.set(project?.defaultMainAgentId ?? "__auto__");
    uiVideoDemo.set(toUiVideoDemoChoice(project?.uiVideoDemo));
  });

  const saveMutation = createMutation(() => ({
    mutationFn: async () => {
      const trimmed = name().trim();
      const resolvedAgent = mainAgentId() === "__auto__" ? null : mainAgentId();
      const resolvedUiVideoDemo = fromUiVideoDemoChoice(uiVideoDemo());
      if (props.project) {
        return patchApiSupermeshProjectId(
          { id: encodeURIComponent(props.project.id) },
          {
            name: trimmed,
            defaultMainAgentId: resolvedAgent,
            uiVideoDemo: resolvedUiVideoDemo,
          },
        );
      }
      return postApiSupermeshProject({
        name: trimmed,
        ...(resolvedAgent ? { defaultMainAgentId: resolvedAgent } : {}),
        ...(resolvedUiVideoDemo !== null ? { uiVideoDemo: resolvedUiVideoDemo } : {}),
      });
    },
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.project }),
      props.project ? client.invalidateQueries({ queryKey: keys.ticket }) : undefined,
      props.project ? client.invalidateQueries({ queryKey: keys.pending }) : undefined,
      props.project ? client.invalidateQueries({ queryKey: keys.node }) : undefined,
    ]),
  }));

  const handleSave = async () => {
    if (!name().trim() || saveMutation.isPending) return;
    try {
      await saveMutation.mutateAsync();
      props.onClose();
    } catch (reason) {
      reportFailure(reason instanceof Error ? reason.message : t(props.project ? "projectEditFailed" : "projectCreateFailed"));
    }
  };

  return (
    <Modal
      open={props.open}
      onClose={() => { if (!saveMutation.isPending) props.onClose(); }}
      title={t(props.project ? "projectEditTitle" : "projectCreateTitle")}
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
            label={t(saveMutation.isPending ? "commonSaving" : props.project ? "commonSave" : "projectCreateSubmit")}
            onPress={() => void handleSave()}
          />
        </>
      }
    >
      <View style={{ gap: 14 }}>
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("projectCreateName")}</Text>
          <Input
            value={name()}
            disabled={saveMutation.isPending}
            placeholder={t("projectCreateNamePlaceholder")}
            maxLength={120}
            accessibilityLabel={t("projectCreateName")}
            style={{
              height: 32,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              paddingHorizontal: 10,
              fontSize: 12,
              color: colors.text,
              placeholderColor: colors.faint,
            }}
            onChange={({ value }) => {
              name.set(value);
            }}
          />
        </View>

        <View style={{ gap: 6, alignItems: "flex-start" }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("projectCreateMainAgent")}</Text>
          <InlineChoiceMenu label={t("projectCreateMainAgent")} value={mainAgentId()}
            placeholder={mainAgentId()} disabled={saveMutation.isPending}
            loading={props.agentsLoading} error={props.agentsError} onReload={props.reloadAgents}
            empty={!props.mainAgents.length ? t("settingNoMatchingProjects") : undefined}
            options={[{ id: "__auto__", label: t("settingProjectMainAgentAuto") }, ...props.mainAgents.map(item => ({ id: item.id, label: item.name }))]}
            onChange={id => mainAgentId.set(id)} />
        </View>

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

      </View>
    </Modal>
  );
}
