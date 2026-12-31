import { host, mount, signal, Text, View } from "nsh";
import { botApi } from "../../shared/api";
import type { Workspace } from "../../shared/creation";
import { Folder } from "../../app/sidebar/folder";
import { PickOne } from "../../app/selectors/choices";
import { WorkingFolder } from "../../app/creation/create-folder";

mount(() => {
  const named = !!host.params.named;
  const t = (zh: string, en: string) => named ? zh : en;
  const api = botApi({
    workspaces: signal(named ? [
      { id: "agent", name: "代理工作区", path: "/work/beta", order: 0, execHostId: null, gitBranch: null },
    ] : []),
    requestAsync: async <T,>(_method: string, params?: unknown) => {
      const { body } = params as {
        body: {
          endpoint: string;
          payload: { path: string; name?: string; includeHidden?: boolean };
        };
      };
      if (body.endpoint === "folders")
        return {
          ok: true,
          value: {
            team: "/work",
            picker: "browse",
            folders: [
              ...(named ? [
                { title: "workspace", path: "/home/.dsh/bot/workspace" },
                { title: "default-workspace", path: "/home/default-workspace" },
                { title: "automations", path: "/automations" },
              ] : []),
              { title: "Alpha", path: "/work/alpha" },
              { title: "Beta", path: "/work/beta" },
            ],
          },
        } as T;
      if (body.endpoint === "folder-mkdir")
        return { ok: true, value: { path: `${body.payload.path}/${body.payload.name}` } } as T;
      if (body.endpoint === "folder-list")
        return {
          ok: true,
          value: {
            path: body.payload.path || "/work",
            crumbs:
              body.payload.path && body.payload.path !== "/work"
                ? [{ path: "/work" }, { path: body.payload.path }]
                : [{ path: "/work" }],
            entries:
              body.payload.path && body.payload.path !== "/work"
                ? []
                : [
                    { name: "Project", path: "/work/project" },
                    ...(body.payload.includeHidden
                      ? [{ name: ".hidden", path: "/work/.hidden" }]
                      : []),
                  ],
          },
        } as T;
      throw Error(body.endpoint);
    },
  });
  const writes = signal(0);
  const saved = signal<Workspace>({ workDir: "", extraDirs: [] });
  const team = signal(named ? "/home/.dsh/bot/workspace" : "/work");
  const mode = signal("auto");
  let failMode = true;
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
      <PickOne
        id="mode"
        t={t}
        label="Who answers"
        value={mode()}
        disabled={false}
        items={[
          { value: "auto", title: "Auto" },
          { value: "all", title: "Everyone" },
        ]}
        pick={async (value) => {
          if (failMode) {
            failMode = false;
            return false;
          }
          mode.set(value);
        }}
      />
    </View>
  );
});
