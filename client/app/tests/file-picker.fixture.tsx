import { mount, signal, Text, View } from "nsh";
import { Button } from "../../components/gallery-ui";
import {
  createFilePicker,
  FilePickerDialog,
  relative,
  storePickerSource,
  type FilePickerListing,
} from "../ui/file-picker";
import type { DshStore } from "../../shared/app-store";

mount(() => {
  const result = signal("ready"),
    valid = signal(true),
    calls = signal(0);
  let denied = true;
  async function list(path: string, hidden: boolean): Promise<FilePickerListing> {
    calls.update((v) => v + 1);
    if (path === "/home/beta" && denied) {
      denied = false;
      throw Error("offline");
    }
    if (path === "/home/stale") valid.set(false);
    return {
      path,
      entries:
        path === "/home"
          ? [
              { name: "alpha", path: "/home/alpha" },
              { name: "beta", path: "/home/beta" },
              { name: "stale", path: "/home/stale" },
              { name: "escape", path: "/home2" },
              { name: "data.ts", path: "/home/data.ts", isDir: false },
              ...(hidden ? [{ name: ".env", path: "/home/.env", isDir: false }] : []),
            ]
          : [],
    };
  }
  const picker = createFilePicker((zh) => zh, {
    paths: {
      openFolder: async () => null,
      openFolders: async (options) => {
        if (!options?.directory && options?.title === "missing")
          throw Object.assign(Error("no system picker"), {
            code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM",
          });
        return ["C:\\folder"];
      },
      openFile: async () => "/home2/not-allowed",
    },
    pickFiles: null,
    pickImages: async (opts) => {
      if (opts.maxDimension !== 160 || opts.quality !== 0.9) throw Error("options");
      return [];
    },
    files: {
      list: () => list("/home", false),
      read: async (path, maxSize) => ({
        status: "read",
        name: path,
        type: "text/plain",
        size: 1,
        file: new File([String(maxSize)], path),
      }),
    },
  });
  const system = createFilePicker((zh) => zh);
  const unavailable = createFilePicker((zh) => zh, { pickFiles: null });
  const actions = [
    "no-grants",
    "official",
    "photo",
    "folders",
    "file",
    "cancel",
    "native",
    "outside",
    "bytes",
    "images",
    "remote",
    "default",
    "bounds",
  ];
  async function start(action: string) {
    valid.set(true);
    calls.set(0);
    const shared = {
      local: false,
      directory: "/home",
      root: "/home",
      list,
      valid: () => valid(),
      createFolder: async (parent: string, name: string) => ({ path: parent + "/" + name }),
    };
    try {
      if (action === "no-grants") {
        result.set(`files:${(await unavailable.pickFiles()).length}`);
        return;
      }
      if (action === "official") {
        const [picked] = await system.pickFiles({ multiple: true, maxSize: 2, limit: 3 });
        result.set(picked ? `${picked.status}:${picked.file === null}` : "cancelled");
        return;
      }
      if (action === "photo") {
        result.set(
          `photos:${(await system.pickImages({ maxDimension: 160, quality: 0.9 })).length}`,
        );
        return;
      }
      if (action === "bytes") {
        const [picked] = await picker.pickFiles({ multiple: true, maxSize: 512, limit: 1 });
        result.set(picked?.file ? `${picked.name}:${await picked.file.text()}` : "cancelled");
        return;
      }
      if (action === "images") {
        result.set(
          `images:${(await picker.pickImages({ maxDimension: 160, quality: 0.9 })).length}`,
        );
        return;
      }
      if (action === "bounds") {
        const r = relative;
        result.set(
          String(
            r("c:\\repo", "\\\\?\\C:\\Repo\\lib\\a.ts") === "lib/a.ts" &&
              r("/", "/file") === "file" &&
              r("/home", "/home2") === null &&
              r("/home", "/home/../tmp") === null &&
              r("/home", "/home") === "",
          ),
        );
        return;
      }
      const remote = action === "remote";
      const store = {
        deviceScope: () => JSON.stringify([remote ? "remote" : "local", null, "default"]),
        runtime: () => ({ dshPid: 1 }),
        transcript: () => ({}),
        settings: () => ({ lang: "zh-CN" }),
        workspaces: () => (remote ? [{ name: "server", path: "/server" }] : []),
        requestAsync: async () => {
          calls.update((v) => v + 1);
          return [{ path: "/default/a", name: "a", isDir: true }];
        },
      } as unknown as DshStore;
      const paths = await picker.pick(
        remote || action === "default"
          ? { ...storePickerSource(store), mode: "directory", multiple: !remote, title: "missing" }
          : action === "native"
            ? { mode: "directory", local: true, multiple: true, list, selected: ["C:\\one"] }
            : {
                ...shared,
                mode: action === "file" || action === "outside" ? "file" : "directory",
                local: action === "cancel" || action === "outside",
                multiple: action === "folders",
                limit: 2,
              },
      );
      result.set(paths.join("|") || "cancelled");
    } catch {
      result.set("rejected");
    }
  }
  return (
    <View style={{ flex: 1 }}>
      <Each of={actions} key={(x) => x}>
        {(a) => <Button testID={a()} size="small" label={a()} onPress={() => void start(a())} />}
      </Each>
      <Text>{`result:${result()}`}</Text>
      <Text>{`calls:${calls()}`}</Text>
      <FilePickerDialog picker={picker} />
      <FilePickerDialog picker={system} />
      <FilePickerDialog picker={unavailable} />
    </View>
  );
});
