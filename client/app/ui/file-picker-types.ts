import type { PickedFile, PickedImage, PickFilesOptions, PickImagesOptions } from "nsh";
import type { FileDialogModule, FileFilter } from "nsh/desktop";

export type PickerText = (zh: string, en: string) => string;
export interface FilePickerListing {
  path: string;
  /** If provided, only these ancestors are navigable. */
  crumbs?: { path: string; name?: string }[];
  /** Directory-only sources may omit isDir. */
  entries: { name: string; path: string; isDir?: boolean }[];
  truncated?: boolean;
}

export interface PickerContext {
  scope?: string;
  valid?: () => boolean;
  testID?: string;
  title?: string;
}
export interface FilePickerSource {
  scope?: string;
  /** Only true if paths refer to this client, not its paired computer. */
  local: boolean;
  directory?: string;
  list: (path: string, includeHidden: boolean) => Promise<FilePickerListing>;
  createFolder?: (parent: string, name: string) => Promise<string | { path: string }>;
  valid?: () => boolean;
}
export interface FilePickerOptions extends FilePickerSource, PickerContext {
  mode: "file" | "directory";
  /** The first directory may already have been read by the connection form. */
  initialListing?: FilePickerListing;
  home?: string;
  currentFolderOnly?: boolean;
  showHidden?: boolean;
  root?: string;
  multiple?: boolean;
  limit?: number;
  selected?: readonly string[];
  accept?: (path: string) => boolean;
  filters?: FileFilter[];
}

/** Local byte grants are independent of any remote path source. */
export interface LocalFileSource {
  list: FilePickerSource["list"];
  read: (path: string, maxSize: number) => Promise<PickedFile>;
  image?: (path: string, options: PickImagesOptions) => Promise<PickedImage>;
}
export interface FilePickerAdapters {
  paths?: Partial<
    Pick<FileDialogModule, "openFile" | "openFiles" | "openFolder" | "openFolders">
  > | null;
  pickFiles?: ((options: PickFilesOptions) => Promise<PickedFile[]>) | null;
  pickImages?: ((options: PickImagesOptions) => Promise<PickedImage[]>) | null;
  files?: LocalFileSource;
}
