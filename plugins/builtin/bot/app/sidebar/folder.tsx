import { View } from "nsh";
import { Note } from "../../../../../client/app/pages/layout";
import type { botApi } from "../../shared/api";
import type { Workspace } from "../../shared/creation";
import { WorkingFolder } from "../creation/create-folder";
import type { Translate } from "../contracts";

type Save = void | boolean | Promise<void | boolean>;

// folder-menu.js WorkingFolders: group and ordinary Bot changes are atomic.
// Neither private Bots nor the team's workspace accept extra directories.
export function Folder(p: {
  api: ReturnType<typeof botApi>;
  t: Translate;
  kind: "team" | "room" | "bot";
  current?: string;
  extraDirs?: string[];
  disabled: boolean;
  testID?: string;
  title?: string;
  pick: (path: string) => Save;
  commit?: (next: Workspace) => Save;
}) {
  const team = p.kind === "team";
  return (
    <View style={{ gap: 6 }}>
      <Note
        text={
          p.title ||
          (team ? p.t("团队工作区", "Team workspace") : p.t("工作文件夹", "Working folder"))
        }
      />
      <WorkingFolder
        testID={p.testID ?? (team ? "bot-workspace" : "bot-folder")}
        kind={p.kind}
        t={p.t}
        api={p.api}
        disabled={p.disabled}
        multiple={!team && !!p.commit}
        value={{
          workDir: p.current ?? "",
          extraDirs: !team && p.commit ? (p.extraDirs ?? []) : [],
        }}
        commit={(next) => (!team && p.commit ? p.commit(next) : p.pick(next.workDir))}
      />
    </View>
  );
}
