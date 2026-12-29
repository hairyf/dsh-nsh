import { composerSuggestions } from "../features/chat/composer-suggestions";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { createDshStore } from "../../shared/app-store";
import { composerFiles, DraftFiles } from "../features/chat/composer-files";
import { Files } from "../features/files/files";
import { projectTurns } from "../features/workspace/session-data";
import { FilePickerDialog } from "../ui/file-picker";

mount(() => {
  const calls = signal<string[]>([]), show = signal(true);
  const cwd = "/repo";
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify({
      runtime: { connected: true, profile: "test" }, settings: { lang: "en", colorScheme: "system" },
      sessions: [], terminals: [], workspaces: [], folders: [], pairedComputers: [], models: [],
      skills: [], shells: [], channels: [], presets: [], permissions: [], remoteHosts: [],
    }),
    dispatch(action, args) {
      const params = JSON.parse(args);
      const ok = (value: unknown) => JSON.stringify({ ok: true, value });
      if (!action.startsWith("files/")) return ok(null);
      queueMicrotask(() => calls.update(log => [...log, `${action}:${params.cwd}:${params.path}`]));
      if (action === "files/search") return ok([{ name: "hit.ts", path: "hit.ts", isDir: false }]);
      if (params.cwd !== cwd || params.path.startsWith("/") || params.path.includes("..")) throw Error("Invalid scope");
      if (action === "files/preview") return ok({ name: params.path, kind: "text", content: "const number = 2;" });
      if (params.path === "src") return ok([{ name: "index.ts", path: "/repo/src/index.ts", isDir: false }]);
      return ok([{ name: "src", path: "/repo/src", isDir: true }, { name: "README.md", path: "/repo/README.md", isDir: false }]);
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "test", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  store.newDraft(cwd);
  const suggestions = composerSuggestions(store, () => undefined, () => {}, () => false);
  const model = { store, now: Date.now, data: () => projectTurns(store.transcript()), t: (_: string, en: string) => en };
  const remote = () => { store.activateDevice("remote"); store.newDraft(cwd); };
  function Attach() {
    const files = composerFiles(store, () => undefined);
    const interrupt = (change: () => void) => { files.pick(); change(); };
    const dropDocument = () => {
      const name = "报告 1.docx";
      const type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const file = new File([new Uint8Array([80, 75, 3, 4])], name, { type });
      files.drop({ files: [{ file, name, type, size: file.size, status: "read" }], uris: [], links: [], mimeTypes: [type] });
    };
    return <>
      <Button testID="pick-bytes" onPress={files.pick}><Text>{files.loading() ? "Pending" : "Attach"}</Text></Button>
      <Button testID="pick-unmount" onPress={() => interrupt(() => show.set(false))}><Text>Unmount</Text></Button>
      <Button testID="pick-draft" onPress={() => interrupt(() => store.newDraft(cwd))}><Text>Draft</Text></Button>
      <Button testID="pick-remote" onPress={() => interrupt(remote)}><Text>Switch</Text></Button>
      <Button testID="drop-document" onPress={dropDocument}><Text>Drop</Text></Button>
      <Button testID="drop-remote" onPress={() => { dropDocument(); remote(); }}><Text>Move</Text></Button>
      <FilePickerDialog picker={files.picker} />
    </>;
  }
  return <View style={{ flex: 1 }}>
    <View style={{ flexDirection: "row", gap: 10 }}>
      <If when={show()}><Attach /></If>
      <Button testID="mention" onPress={suggestions.mention}><Text>@</Text></Button>
      <Button testID="remote" onPress={remote}><Text>Remote</Text></Button>
    </View>
    <Text>{suggestions.choices().map(c => c.label).join(",")}</Text>
    <Text>{calls().join(",")}</Text>
    <Text>{store.notice()?.detail ?? ""}</Text>
    <DraftFiles store={store} />
    <Files model={model} />
  </View>;
});
