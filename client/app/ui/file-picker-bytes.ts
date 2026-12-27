import fs from "fs/promises";
import { Image, type PickImagesOptions, type PickedFile, type PickedImage } from "nsh";
import { pathBasename } from "../features/sessions/workspace-format";
import { pickerCrumbs, relative } from "./file-picker-source";
import type { LocalFileSource, PickerText } from "./file-picker-types";

// Only FileDialog.openFolder(s) grants recursive read access. Keep those client
// roots in memory, never seed them from a transcript, a listing or a remote path.
const grants = new Map<string, Set<string>>();
export function rememberFolders(scope: string, paths: string[]) {
  const roots = grants.get(scope) ?? new Set<string>();
  for (const path of paths) roots.add(path);
  grants.set(scope, roots);
}

export const imageExtensions = ["png", "jpg", "jpeg", "gif", "webp"];
function mediaType(name: string) {
  const ext = name.split(".").at(-1)?.toLowerCase() ?? "";
  return imageExtensions.includes(ext)
    ? `image/${ext === "jpg" ? "jpeg" : ext}`
    : "application/octet-stream";
}
export function authorizedFiles(scope: string, t: PickerText): LocalFileSource {
  const home = { path: "", name: t("已授权目录", "Allowed folders") };
  const roots = () => [...(grants.get(scope) ?? [])];
  const guard = (path: string) => {
    const root = roots().find((r) => relative(r, path) !== null);
    if (!root) throw Error(t("未授权访问此目录", "Folder access not granted"));
    return root;
  };
  return {
    async list(path) {
      if (!path) {
        const entries = roots().map((path) => ({ path, name: path, isDir: true }));
        if (!entries.length)
          throw Error(t("暂无已授权的本机目录", "No local folders have been authorized"));
        return { path, entries, crumbs: [home] };
      }
      const root = guard(path);
      const prefix = /[\\/]$/.test(path) ? path : path + (path.includes("\\") ? "\\" : "/");
      const entries = (await fs.readdir(path, { withFileTypes: true })).map((e) => ({
        name: e.name,
        path: prefix + e.name,
        isDir: e.isDirectory(),
      }));
      return { path, entries, crumbs: [home, ...pickerCrumbs({ path, entries }, root)] };
    },
    async read(path, maxSize): Promise<PickedFile> {
      guard(path);
      const stat = await fs.stat(path);
      if (!stat.isFile()) throw Error(t("不是文件", "Not a file"));
      const name = pathBasename(path),
        type = mediaType(name);
      if (stat.size > maxSize)
        return { name, type, size: stat.size, file: null, status: "tooLarge" };
      const bytes = await fs.readFile(path);
      const size = bytes.length;
      if (size > maxSize) return { name, type, size, file: null, status: "tooLarge" };
      return { name, type, size, file: new File([bytes], name, { type }), status: "read" };
    },
  };
}

export async function readPhoto(
  source: LocalFileSource,
  path: string,
  options: PickImagesOptions,
  t: PickerText,
): Promise<PickedImage> {
  if (source.image) return source.image(path, options);
  const { file } = await source.read(path, 25 * 1024 * 1024);
  if (!file) throw Error(t("图片超过 25 MB", "Image exceeds 25 MB"));
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 3072)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 3072))));
  const size = await Image.getSize(`data:${mediaType(file.name)};base64,${chunks.join("")}`);
  // NSH 0.11 exposes re-encoding only through the system photo picker.
  const max = options.maxDimension;
  if (max && Math.max(size.width, size.height) > max)
    throw Error(
      t(
        `无法缩放，请选择长边不超过 ${max} 像素的图片`,
        `Cannot resize here. Choose an image up to ${max} px on its longest side.`,
      ),
    );
  return { file, size };
}
