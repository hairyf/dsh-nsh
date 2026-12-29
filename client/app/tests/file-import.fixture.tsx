import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { createDshStore } from "../../shared/app-store";
import { Files } from "../features/files/files";
import { projectTurns } from "../features/workspace/session-data";

mount(() => {
  const cwd = "/repo";
  const entries = new Map<string, boolean>([["src", true], ["src/old.ts", false], ["empty", true]]);
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify({
      runtime: { connected: true, profile: "test" }, settings: { lang: "en", colorScheme: "system" },
      workspaces: [{ id: "repo", path: cwd, name: "repo" }], sessions: [], terminals: [], folders: [], pairedComputers: [],
      models: [], skills: [], shells: [], channels: [], presets: [], permissions: [], remoteHosts: [],
    }),
    dispatch(action, args) {
      const params = JSON.parse(args);
      if (!action.startsWith("files/")) return ok(null);
      if (params.cwd !== cwd) throw Error("Invalid scope");
      if (action === "files/list") {
        const prefix = params.path ? params.path + "/" : "";
        return ok([...entries].filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/"))
          .map(([path, isDir]) => ({ name: path.slice(prefix.length), path: cwd + "/" + path, isDir })));
      }
      if (action === "files/preview") return ok({ kind: "text", name: params.path, content: params.path });
      if (action === "files/manage") {
        const { action: operation, path, name, directory } = params;
        const join = (dir: string, name: string) => dir ? dir + "/" + name : name;
        const create = operation === "createDirectory" || operation === "createFile";
        if (!create && !entries.has(path)) throw Error("No such file");
        if (operation === "delete") {
          entries.delete(path);
          return ok({ path });
        }
        const parts = path.split("/");
        const base = parts.pop();
        let next = join(path, name);
        if (operation === "copy") next = join(directory, base);
        if (operation === "rename") next = join(parts.join("/"), name);
        if (entries.has(next)) return JSON.stringify({ ok: false, error: "files/exists" });
        entries.set(next, create ? operation === "createDirectory" : entries.get(path)!);
        if (operation === "rename") entries.delete(path);
        return ok({ path: next });
      }
      if (action === "files/import") {
        const copies = [], failedFiles = [];
        for (const source of params.paths) {
          if (source === "/missing") failedFiles.push({ path: source, error: "Missing file" });
          else {
            const path = [params.directory, source.split("/").at(-1)].filter(Boolean).join("/");
            entries.set(path, source === "/My Folder");
            copies.push(path);
          }
        }
        return ok({ successCount: copies.length, copies, failedFiles });
      }
      throw Error("Unexpected " + action);
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "test", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  store.newDraft(cwd);
  const model = { store, now: Date.now, data: () => projectTurns(store.transcript()), t: (_: string, en: string) => en };
  return <View class="flex-1">
    <Button testID="remote" onPress={() => { store.activateDevice("remote"); store.newDraft(cwd); }}><Text>Switch</Text></Button>
    <Text>{store.notice()?.detail ?? ""}</Text>
    <Files model={model} />
  </View>;
});
