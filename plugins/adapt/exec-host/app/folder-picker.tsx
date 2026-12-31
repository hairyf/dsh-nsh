import { cleanup } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RemoteHost } from "../../../../client/shared/domain-types";
import { translator } from "../../../../client/app/pages/layout";
import { createFilePicker, FilePickerDialog } from "../../../../client/app/ui/file-picker";
import { childPath } from "../../../../client/app/features/ssh-workspace/buffers";
import {
  connectRemote,
  openingRequest,
  type Remote,
} from "../../../../client/app/features/ssh-workspace/rpc";
import { hostError } from "./host-error";

export function FolderPicker(p: {
  store: DshStore;
  host: RemoteHost;
  path: string;
  password: () => string | undefined;
  ready: () => void;
  unlock: () => void;
  failed: (message: string) => void;
  done: (path?: string) => void;
}) {
  const t = translator(p.store);
  const host = p.host;
  const owner = p.store.deviceScope();
  const picker = createFilePicker(t);
  let remote: Remote | undefined;
  let opening: Promise<Remote> | undefined;
  let pending: ReturnType<typeof openingRequest> | undefined;
  let disposed = false;
  let locked = false;
  cleanup(() => {
    disposed = true;
    if (locked) p.unlock();
    void pending?.cancel();
    void remote?.close().catch(() => {});
  });

  // The picker uses absolute paths. Its temporary SSH session is rooted at /.
  async function browse<T>(operation: (session: Remote) => Promise<T>) {
    try {
      if (!remote || remote.closed()) {
        if (remote) await remote.close().catch(() => {});
        if (disposed) throw Error("picker/expired");
        if (!opening) {
          pending = openingRequest(p.store);
          opening = connectRemote(
            p.store,
            host,
            "/",
            true,
            p.password(),
            pending.requestId,
          ).finally(() => {
            pending = undefined;
            opening = undefined;
          });
        }
        remote = await opening;
        if (disposed) {
          await remote.close();
          throw Error("picker/expired");
        }
      }
      return await operation(remote);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw Error(hostError(host.kind, message, t), { cause: message });
    }
  }

  function list(target: string) {
    return browse(async (session) => {
      const absolute = target.replace(/^~(?=\/|$)/, () => session.home);
      const parts = absolute.split("/").filter((x) => x && x !== ".");
      const path = parts.includes("..") ? "" : parts.join("/");
      const { entries, truncated } = await session.call("list", { path });
      return {
        path: "/" + path,
        truncated,
        entries: entries
          .filter((e) => e.kind === "dir" && !/\p{Cc}/u.test(e.name))
          .map((e) => ({ name: e.name, path: "/" + e.path })),
      };
    });
  }

  async function open() {
    const initialListing = await list(p.path);
    if (disposed || p.store.deviceScope() !== owner) return;
    locked = true;
    p.ready();
    const [path] = await picker.pick({
      mode: "directory",
      testID: "ssh-folder",
      title: t("选择远程目录", "Choose remote folder") + " · " + host.name,
      local: false,
      directory: initialListing.path,
      initialListing,
      currentFolderOnly: true,
      showHidden: true,
      home: "~",
      list,
      createFolder: (parent, name) =>
        browse(async (session) => {
          const path = childPath(parent.slice(1), name);
          if (!path) throw Error(t("请输入有效的文件夹名称", "Enter a valid folder name"));
          await session.call("mkdir", { path });
          return "/" + path;
        }),
    });
    // Close the browsing session before opening a workspace, including on cancellation.
    await remote?.close().catch(() => {});
    if (!disposed) p.done(path);
  }
  void open().catch(async (error) => {
    await remote?.close().catch(() => {});
    if (!disposed)
      p.failed(error instanceof Error ? String(error.cause ?? error.message) : String(error));
  });
  return <FilePickerDialog picker={picker} />;
}
