import { mount, signal, Text, View } from "nsh";
import { botApi } from "./api";
import type { Workspace } from "./creation";
import { Folder } from "./app/folder";
import { WorkingFolder } from "./app/create-folder";

mount(() => {
  const t = (_zh: string, en: string) => en;
  const api = botApi({
    requestAsync: async <T,>(_method: string, params?: unknown) => {
      const { body } = params as { body: { endpoint: string; payload: { path: string } } };
      if (body.endpoint === "folders")
        return {
          ok: true,
          value: {
            team: "/work",
            picker: "browse",
            folders: [
              { title: "Alpha", path: "/work/alpha" },
              { title: "Beta", path: "/work/beta" },
            ],
          },
        } as T;
      if (body.endpoint === "folder-list")
        return {
          ok: true,
          value: {
            path: body.payload.path,
            entries: [{ name: "Project", path: "/work/project" }],
          },
        } as T;
      throw Error(body.endpoint);
    },
  });
  const writes = signal(0);
  const saved = signal<Workspace>({ workDir: "", extraDirs: [] });
  const team = signal("/work");
  const save = async (next: Workspace) => {
    writes.set(writes() + 1);
    if (next.workDir === "/work/beta" && writes() === 1) throw Error("Try saving again");
    saved.set(next);
  };
  const single = (workDir: string) => save({ workDir, extraDirs: [] });
  return (
    <View style={{ padding: 16, gap: 10 }}>
      <Folder
        kind="bot"
        api={api}
        t={t}
        disabled={false}
        current={saved().workDir}
        extraDirs={saved().extraDirs}
        pick={single}
        commit={save}
      />
      <Folder
        kind="room"
        testID="room"
        api={api}
        t={t}
        disabled={false}
        current={saved().workDir}
        extraDirs={saved().extraDirs}
        pick={single}
        commit={save}
      />
      <Folder
        kind="team"
        api={api}
        t={t}
        disabled={false}
        current={team()}
        pick={(path) => team.set(path)}
      />
      <Folder
        kind="bot"
        testID="private"
        api={api}
        t={t}
        disabled={false}
        current={saved().workDir}
        pick={single}
      />
      <WorkingFolder testID="new" api={api} t={t} disabled={false} value={saved()} commit={save} />
      <Folder kind="bot" testID="locked" api={api} t={t} disabled pick={single} />
      <Text>{`writes:${writes()} primary:${saved().workDir} extras:${saved().extraDirs.join(",")}`}</Text>
      <Text>{`team:${team()}`}</Text>
    </View>
  );
});
