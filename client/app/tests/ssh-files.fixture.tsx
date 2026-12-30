import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { bindFileOpener } from "../../components/file-opener";
import type { DshStore } from "../../shared/app-store";
import { trackRemote } from "../features/ssh-workspace/active";
import type { Remote } from "../features/ssh-workspace/rpc";
import { Files } from "../features/files/files";

mount(() => {
  const workspace = {
    id: "test",
    path: "C:/test/dsh-nsh/ssh-projects/" + "a".repeat(64),
    name: "SSH · test · /repo",
  };
  const files = new Map([
    ["hello.py", "print(42)\r\n"],
    ["other.py", "print(43)\n"],
    ["photo.png", "\0binary"],
  ]);
  const log = signal<string[]>([]);
  const quotedText = signal("");
  const local = signal(false);
  const store = {
    runtime: () => ({ connected: true }),
    deviceScope: () => JSON.stringify(["local", null, "test"]),
    draftGeneration: () => 0,
    transcript: () => ({ cwd: local() ? "/local" : "/stale" }),
    activeSessionId: () => "session",
    sessions: () => [{ id: "session", workspaceId: local() ? "local" : workspace.id }],
    workspaces: () => [workspace],
    overlay: () => null,
    onSessionDone: () => () => {},
    draftComments: () => [],
    quotedText,
    async requestAsync(action: string, args: { cwd: string; path?: string }) {
      await Promise.resolve();
      log.update((events) => [...events, "local:" + action]);
      if (!local() || args.cwd !== "/local") throw Error("Unexpected local request");
      if (action === "files/list")
        return [{ name: "local.txt", path: "/local/local.txt", isDir: false, sizeBytes: 4 }];
      if (action === "files/preview" && args.path === "local.txt")
        return { name: args.path, kind: "text", content: "test" };
      throw Error("Unexpected local operation: " + action);
    },
  } as unknown as DshStore;
  let version = 1;
  let resumeUpload: (() => void) | undefined;
  const connect = (id: string) =>
    trackRemote({
      id,
      workspace,
      root: "/repo",
      user: "test",
      hostname: "fixture",
      endpoint: "fixture",
      closed: () => false,
      async call(
        op: string,
        args: {
          path: string;
          local?: string;
          query: string;
          version?: string;
          versionOnly?: boolean;
          text: string;
          to: string;
        },
      ) {
        const { path } = args;
        await Promise.resolve();
        log.update((events) => [...events, op + ":" + (path ?? args.query)]);
        switch (op) {
          case "list": {
            const entries = [...files.keys()]
              .filter((key) => key.substring(0, key.lastIndexOf("/")) === path)
              .map((key) => ({ name: key.split("/").pop()!, path: key, kind: "file", size: 1 }));
            if (!path) entries.push({ name: "src", path: "src", kind: "dir", size: 0 });
            return { truncated: false, entries };
          }
          case "upload":
            if (args.local !== "C:/drop/" + path.split("/").pop()) throw Error("local-read");
            if (files.has(path)) throw Error("already-exists");
            if (path === "slow.txt") await new Promise<void>((resolve) => (resumeUpload = resolve));
            files.set(path, "uploaded");
            return { bytes: 8 };
          case "findFiles":
            return { paths: [...files.keys()].filter((name) => name.includes(args.query)) };
          case "search":
            return {
              matches: [{ path: "hello.py", line: 1, text: "print(42)" }],
              truncated: false,
            };
          case "read":
            if (args.versionOnly) return { version: String(version) };
            if (files.get(path)?.includes("\0"))
              throw Error("binary: cannot open binary data as text");
            return { text: files.get(path), version: String(version) };
          case "write":
            if (args.version !== (files.has(path) ? String(version) : null))
              throw Error("conflict: changed");
            files.set(path, args.text);
            return { version: String(++version) };
          case "rename":
            files.set(args.to, files.get(path)!);
            files.delete(path);
            return {};
          case "delete":
            if (args.version !== String(version)) throw Error("conflict: changed");
            files.delete(path);
            return {};
        }
        throw Error("Unexpected operation: " + op);
      },
    } as unknown as Remote);
  const disconnect = connect("initial");
  const opener = bindFileOpener(store, () => {});
  return (
    <View style={{ flex: 1 }}>
      <Files
        selection={opener.selection}
        model={{
          store,
          t: (cn) => cn,
          data: () => {
            throw Error();
          },
          now: Date.now,
        }}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Button testID="open-link" onPress={() => void opener.workspace("hello.py")}>
          <Text>Link</Text>
        </Button>
        <Button testID="disconnect" onPress={disconnect}>
          <Text>Disconnect</Text>
        </Button>
        <Button
          testID="reconnect"
          onPress={() => {
            connect("other");
            resumeUpload?.();
          }}
        >
          <Text>Reconnect</Text>
        </Button>
        <Button
          testID="changed"
          onPress={() => {
            version++;
          }}
        >
          <Text>Change</Text>
        </Button>
        <Button testID="local" onPress={() => local.set(true)}>
          <Text>Local</Text>
        </Button>
      </View>
      <Text testID="log" style={{ numberOfLines: 1 }}>
        {log().join(",")}
      </Text>
      <Text testID="quote" style={{ numberOfLines: 1 }}>
        {quotedText()}
      </Text>
    </View>
  );
});
