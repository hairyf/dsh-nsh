/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/project/components/add-repository-modal.tsx */
import { linkedSignal, Scroll, signal, Text, View } from "nsh";
import { translator } from "../../../../../../../client/app/pages/layout";
import { createFilePicker, FilePickerDialog, storePickerSource } from "../../../../../../../client/app/ui/file-picker";
import { PathLabel } from "../../../../../../../client/components/native/path-label";
import { createMutation, useQueryClient } from "nsh-query";
import { postApiSupermeshRepository } from "../../../apis";
import { Button, colors, Input, Modal, smColor } from "../../../components/primitives";
import { formatActionError } from "../../../components/action-error";
import { keys } from "../../../config/query-keys";
import { readPluginContext } from "../../../config/context";
import { parseRepositoryRemote } from "../../../utils/repository";

export function AddRepositoryModal(props: {
  gitlabHost: string;
  onClose: () => void;
  onAdded: () => void;
}) {
  const { t, ctx: { store } } = readPluginContext();
  const picker = createFilePicker(translator(store));
  const client = useQueryClient();
  const remote = signal("");
  const name = signal<string | null>(null);
  const path = linkedSignal((): string => { store.deviceScope(); return ""; });

  const url = () => remote().trim();
  const repository = () => {
    const u = url();
    if (!u) return null;
    try {
      return parseRepositoryRemote(u, props.gitlabHost);
    } catch {
      return null;
    }
  };
  const workspaceName = () =>
    name() ?? (url() ? repository()?.defaultName ?? "" : path().split(/[\\/]/).filter(Boolean).at(-1) ?? "");
  const valid = () => (url() ? Boolean(repository()) : Boolean(path())) && Boolean(workspaceName().trim());

  const addMutation = createMutation(() => ({
    mutationFn: () => postApiSupermeshRepository({
      sourceKind: url() ? "clone" : "local",
      remoteUrl: url() || undefined,
      directory: path() || undefined,
      name: workspaceName().trim(),
    }),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.project }),
      client.invalidateQueries({ queryKey: keys.repository }),
    ]),
  }));

  const setDirectory = (value: string) => {
    path.set(value);
    if (addMutation.isError) addMutation.reset();
  };
  const chooseDirectory = async () => {
    const source = storePickerSource(store, path());
    try {
      const [selected] = await picker.pick({
        ...source,
        mode: "directory",
        title: t("projectChooseDirectory"),
        testID: "supermesh-repo-picker",
      });
      if (selected && source.valid?.() !== false) setDirectory(selected);
    } catch (error) {
      store.showNotice(t("projectChooseDirectory"), error instanceof Error ? error.message : t("commonError"), "error");
    }
  };

  const inputStyle = (invalid = false) => ({
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: invalid ? smColor("red") : colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    fontSize: 12,
    color: colors.text,
    placeholderColor: colors.faint,
  });

  return (
    <Modal
      open={true}
      onClose={() => { if (!addMutation.isPending) props.onClose(); }}
      title={t("projectAddRepoTitle")}
      description={t("projectAddRepoDesc")}
      closeLabel={t("commonCancel")}
      footer={
        <>
          <Button
            size="small"
            variant="secondary"
            disabled={addMutation.isPending}
            label={t("commonCancel")}
            onPress={props.onClose}
          />
          <Button
            size="small"
            variant="primary"
            testID="supermesh-add-repo"
            busy={addMutation.isPending}
            disabled={addMutation.isPending || !valid()}
            label={t(addMutation.isPending ? "projectAddRepoSubmitting" : "projectAddRepoButton")}
            onPress={() => addMutation.mutate(undefined, { onSuccess: props.onAdded })}
          />
        </>
      }
    >
      <Scroll style={{ flexShrink: 1, minWidth: 0 }} contentStyle={{ gap: 14 }}>
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("settingRemoteUrl")}</Text>
          <Input
            value={remote()}
            disabled={addMutation.isPending}
            placeholder="https://github.com/owner/repository.git"
            autoComplete="off"
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel={t("settingRemoteUrl")}
            style={inputStyle(Boolean(url()) && !repository())}
            onChange={({ value }) => {
              remote.set(value);
              if (addMutation.isError) addMutation.reset();
            }}
          />
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("settingRepositoryRemoteHelp")}</Text>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("settingWorkspaceName")}</Text>
          <Input
            value={workspaceName()}
            placeholder={t("settingWorkspaceNamePlaceholder")}
            disabled={addMutation.isPending}
            maxLength={120}
            accessibilityLabel={t("settingWorkspaceName")}
            style={inputStyle()}
            onChange={({ value }) => {
              name.set(value);
              if (addMutation.isError) addMutation.reset();
            }}
          />
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
            {t(url() ? "settingRepositoryNameHelp" : "projectLocalNameHelp")}
          </Text>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("projectAddRepoDirectory")}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <Button testID="supermesh-choose-directory" size="small" variant="secondary" icon="folder"
              label={t("projectChooseDirectory")} disabled={addMutation.isPending} onPress={chooseDirectory} />
            <If when={!!path()}>
              <Button testID="supermesh-clear-directory" size="small" variant="ghost"
                label={t("projectClearDirectory")} disabled={addMutation.isPending} onPress={() => setDirectory("")} />
            </If>
          </View>
          <If when={!!path()}>
            <PathLabel path={path()} zh={store.settings().lang === "zh-CN"} />
          </If>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
            {t(url() ? "projectClonePathHelp" : "projectLocalPathHelp")}
          </Text>
        </View>

        <If when={addMutation.isError}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
            {addMutation.error instanceof Error
              ? formatActionError(addMutation.error, t)
              : t(url() ? "settingRepositoryAddFailed" : "projectAddRepoFailed")}
          </Text>
        </If>
      </Scroll>
      <FilePickerDialog picker={picker} />
    </Modal>
  );
}
