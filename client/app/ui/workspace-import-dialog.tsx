import { View } from "nsh";
import { backdrop, dialogCard } from "../../components/gallery-ui";
import { Dialog } from "../../components/native/dialog";
import { WorkspaceImport } from "../../components/native/workspace-import";
import type { DshStore } from "../../shared/app-store";
import { FileBreadcrumbs } from "./breadcrumb";
import { createFilePicker, FilePickerDialog, storePickerSource } from "./file-picker";
import { pickerCrumbs } from "./file-picker-source";
import { DialogNotice } from "./notice-toast";

export function WorkspaceImportDialog(p: { store: DshStore; onClose: () => void }) {
  const t = (zh: string, en: string) => (p.store.settings().lang === "zh-CN" ? zh : en);
  // The default source is a hidden folder. Show dot-directories in the app picker.
  const picker = createFilePicker(t, { paths: null });
  async function chooseFolder(directory?: string) {
    const source = storePickerSource(p.store, directory);
    if (!source.local) return;
    const [picked] = await picker.pick({
      ...source,
      mode: "directory",
      currentFolderOnly: true,
      showHidden: true,
      title: t("选择 DSH 数据目录", "Choose a DSH data folder"),
    });
    if (source.valid?.()) return picked;
  }

  return (
    <Dialog
      open
      role="dialog"
      animation="fade"
      accessibilityLabel={t("导入工作区", "Import workspaces")}
      closeOnEscape={false}
      closeOnBackdropPress={false}
      closeOnSwipe={false}
      backdropStyle={backdrop()}
      style={{ ...dialogCard(540), maxWidth: "92%", maxHeight: "88%" }}
    >
      <WorkspaceImport
        store={p.store}
        onClose={p.onClose}
        chooseFolder={chooseFolder}
        sourceBar={(path, browse) => {
          const crumbs = pickerCrumbs({ path, entries: [] });
          return (
            <View class="flex-row items-center">
              <FileBreadcrumbs
                labels={crumbs.map((c) => (c.name === "/" ? t("根目录", "Root") : c.name))}
                testID="import-source"
                crumbID={(i) => "import-crumb-" + i}
                onNavigate={(i) => browse(crumbs[i]!.path)}
              />
            </View>
          );
        }}
      />
      <FilePickerDialog picker={picker} />
      <DialogNotice />
    </Dialog>
  );
}
