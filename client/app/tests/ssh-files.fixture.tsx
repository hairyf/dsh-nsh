import { cleanup, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { bindFileOpener } from "../../components/file-opener";
import type { DshStore } from "../../shared/app-store";
import { trackRemote, workspaceOfflineReason } from "../features/ssh-workspace/active";
import { connectRemote } from "../features/ssh-workspace/rpc";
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
    ["merge.txt", "one\nmiddle\nthree\nend\n"],
  ]);
  const log = signal<string[]>([]);
  const quotedText = signal("");
  const local = signal(false);
  let drop = false;
  let finish: (success: boolean) => void = () => {};
  let serial = 0;
  type Args = {
    cwd: string;
    path: string;
    query: string;
    version?: string;
    text: string;
    to: string;
  };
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
    async requestAsync(action: string, args: Args) {
      await Promise.resolve();
      if (action.startsWith("sshWorkspace/"))
        return call(action.slice("sshWorkspace/".length), args);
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
  async function call(op: string, args: Args) {
    if (op === "open")
      return {
        id: String(++serial),
        workspace,
        root: "/repo",
        user: "test",
        hostname: "fixture",
        endpoint: "fixture",
        recoverable: true,
      };
    if (op === "close") return {};
    if (op === "status") return { latencyMs: 12 };
    const { path } = args;
    await Promise.resolve();
    log.update((events) => [...events, op + ":" + (path ?? args.query)]);
    switch (op) {
      case "recover":
        return new Promise((resolve, reject) => {
          finish = (ok) => (ok ? resolve({}) : reject(Error("ssh/authentication-failed")));
        });
      case "list":
        return {
          truncated: false,
          entries: [...files.keys()].map((name) => ({
            name,
            path: name,
            kind: "file",
            size: 1,
          })),
        };
      case "findFiles":
        return { paths: [...files.keys()].filter((name) => name.includes(args.query)) };
      case "search":
        return {
          matches: [{ path: "hello.py", line: 1, text: "print(42)" }],
          truncated: false,
        };
      case "read":
        return { text: files.get(path), version: String(version) };
      case "write":
        if (args.version !== (files.has(path) ? String(version) : null))
          throw Error("conflict: changed");
        files.set(path, args.text);
        if (drop) {
          drop = false;
          version++;
          throw Error("ssh/timeout");
        }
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
  }
  let disconnect = () => {};
  async function connect() {
    const remote = await connectRemote(
      store,
      { id: "fixture", address: "fixture", port: 22 } as Parameters<typeof connectRemote>[1],
      "/repo",
    );
    const untrack = trackRemote(remote);
    disconnect = () => {
      untrack();
      void remote.close();
    };
  }
  void connect();
  cleanup(() => disconnect());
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
        <Button testID="disconnect" onPress={() => disconnect()}>
          <Text>Disconnect</Text>
        </Button>
        <Button
          testID="reconnect"
          onPress={() => {
            void connect();
          }}
        >
          <Text>Reconnect</Text>
        </Button>
        <Button
          testID="changed"
          onPress={() => {
            version++;
            files.set(
              "merge.txt",
              "remote one\r\nmiddle\r\nremote three\r\nend\r\n" + "added\r\n".repeat(version - 1),
            );
          }}
        >
          <Text>Change</Text>
        </Button>
        <Button testID="local" onPress={() => local.set(true)}>
          <Text>Local</Text>
        </Button>
        <Button
          testID="lose-reply"
          onPress={() => {
            drop = true;
          }}
        >
          <Text>Drop</Text>
        </Button>
        <Button testID="recover" onPress={() => finish(true)}>
          <Text>Recover</Text>
        </Button>
        <Button testID="reject" onPress={() => finish(false)}>
          <Text>Fail</Text>
        </Button>
        <Text testID="network">{workspaceOfflineReason(store) ?? "connected"}</Text>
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
