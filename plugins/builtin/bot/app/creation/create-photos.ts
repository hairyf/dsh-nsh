// DS-Bot e818174f1 client/avatar-library.js — NSH file selection is in create-look.
export type Photo = { image: string; name: string };
export type Entry = Photo & { id: string };
export type Report = {
  imported: unknown[];
  duplicates: unknown[];
  failed: { name: string; message: string }[];
};
export type PhotoActions = {
  importAvatars: (items: Photo[]) => Promise<Report>;
  avatarLibrary: (args: {
    offset: number;
    limit: number;
  }) => Promise<{ items: Entry[]; total: number; next: number }>;
};
const CHUNK = 20;
// How many photos the window asks for at a time.
const PAGE = 24;

// Imports the photos in small batches. A batch the host refuses does not stop the
// ones after it: every photo of that batch is named, and nothing is sent twice.
export async function importPhotos(photos: Photo[], actions: PhotoActions) {
  const imported = [];
  const duplicates = [];
  const failed = [];
  for (let index = 0; index < photos.length; index += CHUNK) {
    const chunk = photos.slice(index, index + CHUNK);
    try {
      const result = await actions.importAvatars(chunk);
      imported.push(...(result?.imported ?? []));
      duplicates.push(...(result?.duplicates ?? []));
      failed.push(...(result?.failed ?? []));
    } catch (failure) {
      // The batch did not land. Every photo in it is reported, so none of them is
      // silently lost, and the batch is not sent again.
      failed.push(
        ...chunk.map((photo) => ({
          name: photo.name,
          message: failure instanceof Error ? failure.message : String(failure),
        })),
      );
    }
  }
  return { imported, duplicates, failed };
}

// One page of the library: the host keeps its answer small, so a window asks for the
// photos it shows and for the next ones when the user wants more.
export async function loadLibrary(actions: PhotoActions, { offset = 0, limit = PAGE } = {}) {
  const value = await actions.avatarLibrary({ offset, limit });
  const items = value?.items ?? [];
  return { items, total: value?.total ?? items.length, next: value?.next ?? offset + items.length };
}
