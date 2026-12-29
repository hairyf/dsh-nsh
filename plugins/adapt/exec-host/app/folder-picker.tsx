import { cleanup } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RemoteHost } from "../../../../client/shared/domain-types";
import { translator } from "../../../../client/app/pages/layout";
import { createFilePicker, FilePickerDialog } from "../../../../client/app/ui/file-picker";
import { childPath } from "../../../../client/app/features/ssh-workspace/buffers";
import { connectRemote, type Remote } from "../../../../client/app/features/ssh-workspace/rpc";
import { describeFailure } from "../../../../client/app/features/ssh-workspace/workbench-state";

export function FolderPicker(p: {
  store: DshStore;
  host: RemoteHost;
  path: string;
  password: () => string | undefined;
  done: (path?: string) => void;
}) {
  const t = translator(p.store);
  const picker = createFilePicker(t);
  let remote: Remote | undefined;
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });

  // The picker uses absolute paths. Its temporary SSH session is rooted at /.
  async function browse<T>(operation: (session: Remote) => Promise<T>) {
    try {
      if (!remote || remote.closed()) {
        remote = await connectRemote(p.store, p.host, "/", true, p.password());
        if (disposed || !picker.dialog()) {
          await remote.close();
          throw Error("picker/expired");
        }
      }
      return await operation(remote);
    } catch (error) {
      throw Error(describeFailure(error, t));
    }
  }

  void picker
    .pick({
      mode: "directory",
      testID: "ssh-folder",
      title: t("选择远程目录", "Choose remote folder") + " · " + p.host.name,
      local: false,
      directory: p.path,
      currentFolderOnly: true,
      showHidden: true,
      home: "~",
      list: (target) =>
        browse(async (session) => {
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
        }),
      createFolder: (parent, name) =>
        browse(async (session) => {
          const path = childPath(parent.slice(1), name);
          if (!path) throw Error(t("请输入有效的文件夹名称", "Enter a valid folder name"));
          await session.call("mkdir", { path });
          return "/" + path;
        }),
    })
    .then(async ([path]) => {
      // Close the browsing session before opening a workspace, including on cancellation.
      await remote?.close().catch(() => {});
      if (!disposed) p.done(path);
    });
  return <FilePickerDialog picker={picker} />;
}
