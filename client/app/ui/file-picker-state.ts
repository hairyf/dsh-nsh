import {
  cleanup,
  effect,
  Picker,
  platform,
  signal,
  type PickFilesOptions,
  type PickImagesOptions,
} from "nsh";
import { FileDialog } from "nsh/desktop";
import { normalizePathKey } from "../features/sessions/workspace-format";
import { authorizedFiles, imageExtensions, readPhoto, rememberFolders } from "./file-picker-bytes";
import { relative } from "./file-picker-source";
import type {
  FilePickerAdapters,
  FilePickerOptions,
  PickerContext,
  PickerText,
} from "./file-picker-types";

export interface PickerRequest {
  options: FilePickerOptions;
  submit: (paths: string[]) => Promise<void>;
  active: () => boolean;
}
export const inside = (p: FilePickerOptions, path: string) =>
  !p.root || relative(p.root, path) !== null;
export function allowed(p: FilePickerOptions, path: string) {
  return (
    !!path &&
    inside(p, path) &&
    (p.accept?.(path) ?? true) &&
    (p.mode === "directory" ||
      !p.filters?.length ||
      p.filters.some((f) =>
        f.extensions.some((e) =>
          path.toLowerCase().endsWith("." + e.replace(/^\*?\./, "").toLowerCase()),
        ),
      ))
  );
}
export const limit = (o: FilePickerOptions) => (o.multiple ? (o.limit ?? Infinity) : 1);
export const unique = (paths: readonly string[]) => [
  ...new Map(paths.map((path) => [normalizePathKey(path), path])).values(),
];

let sequence = 0;
export function createFilePicker(t: PickerText, adapters: FilePickerAdapters = {}) {
  const instance = `picker:${++sequence}`;
  const dialog = signal<PickerRequest | null>(null);
  const pending = signal<PickerContext | null>(null);
  let disposed = false;
  let cancel = () => {};
  cleanup(() => {
    disposed = true;
    cancel();
  });
  effect(() => {
    if (pending()?.valid?.() === false) void Promise.resolve().then(cancel);
  });

  function run<T>(
    p: FilePickerOptions,
    native: (() => Promise<T[]>) | undefined,
    convert: (paths: string[], active: () => boolean) => Promise<T[]>,
  ) {
    if (disposed || pending() || p.valid?.() === false) return Promise.resolve<T[]>([]);
    return new Promise<T[]>((resolve, reject) => {
      const active = () => !disposed && pending() === p && p.valid?.() !== false;
      function finish(value: T[], error?: unknown) {
        if (pending() !== p) return;
        const valid = active();
        cancel = () => {};
        dialog.set(null);
        pending.set(null);
        if (valid && error !== undefined) reject(error);
        else resolve(valid ? value : []);
      }
      cancel = () => finish([]);
      pending.set(p);
      function browse() {
        if (!active()) return finish([]);
        dialog.set({
          options: p,
          active,
          submit: async (paths) => {
            if (!active()) return finish([]);
            finish(await convert(paths, active));
          },
        });
      }
      if (!native) return browse();
      // Empty results are terminal cancellations, never a capability probe.
      void (async () => {
        try {
          finish(await native());
        } catch (e) {
          const code = (e as { code?: string })?.code;
          if (
            code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" ||
            code === "ENOSYS" ||
            code === "ERR_NOT_SUPPORTED"
          )
            browse();
          else if (
            code === "ABORT_ERR" ||
            code === "ECANCELED" ||
            (e as Error)?.name === "AbortError"
          )
            finish([]);
          else finish([], e);
        }
      })();
    });
  }

  function pick(options: FilePickerOptions) {
    const p = { ...options };
    if (p.root && (!p.directory || !inside(p, p.directory))) p.directory = p.root;
    const paths =
      adapters.paths === undefined ? (platform.desktop ? FileDialog : null) : adapters.paths;
    const folder = p.mode === "directory";
    const method = !p.local
      ? null
      : folder
        ? p.multiple
          ? paths?.openFolders
          : paths?.openFolder
        : p.multiple
          ? paths?.openFiles
          : paths?.openFile;
    return run<string>(
      p,
      method
        ? async () => {
            const result = await method({
              title: p.title,
              directory: p.directory || undefined,
              ...(!folder && p.filters ? { filters: p.filters } : {}),
            });
            if (!result?.length || pending() !== p || p.valid?.() === false) return [];
            const picked = typeof result === "string" ? [result] : result;
            const next = unique([...(p.multiple ? (p.selected ?? []) : []), ...picked]);
            if (next.length > limit(p))
              throw Error(t(`最多选择 ${limit(p)} 项`, `Choose at most ${limit(p)} items`));
            if (!next.every((path) => allowed(p, path)))
              throw Error(t("所选路径不在允许范围内", "Selection outside the allowed range"));
            if (folder && adapters.paths === undefined)
              rememberFolders(p.scope ?? instance, picked);
            return next;
          }
        : undefined,
      async (paths) => paths,
    );
  }

  function bytes<T>(
    options: PickFilesOptions,
    context: PickerContext,
    native: (() => Promise<T[]>) | undefined,
    load: (source: ReturnType<typeof authorizedFiles>, path: string) => Promise<T>,
  ) {
    const source = adapters.files ?? authorizedFiles(context.scope ?? instance, t);
    const p: FilePickerOptions = {
      ...context,
      local: true,
      mode: "file",
      list: source.list,
      multiple: !!options.multiple,
      limit: options.limit ?? 100,
      filters: options.filters ?? undefined,
    };
    return run(p, native, async (paths, active) => {
      const result: T[] = [];
      for (const path of paths) {
        if (!active()) return [];
        result.push(await load(source, path));
      }
      return result;
    });
  }
  function pickFiles(options: PickFilesOptions = {}, context: PickerContext = {}) {
    const open = adapters.pickFiles === undefined ? Picker?.pickFiles : adapters.pickFiles;
    return bytes(options, context, open ? () => open(options) : undefined, (source, path) =>
      source.read(path, options.maxSize ?? 512 * 1024 * 1024),
    );
  }
  function pickImages(options: PickImagesOptions = {}, context: PickerContext = {}) {
    const open = adapters.pickImages === undefined ? Picker?.pickImages : adapters.pickImages;
    return bytes(
      { ...options, filters: [{ name: t("图片", "Images"), extensions: imageExtensions }] },
      { ...context, title: context.title ?? t("选择图片", "Choose images") },
      open ? () => open(options) : undefined,
      (source, path) => readPhoto(source, path, options, t),
    );
  }
  return { t, dialog, pick, pickFiles, pickImages, cancel: () => cancel() };
}
