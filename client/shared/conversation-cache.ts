import { QueryClient, type QueryKey } from "nsh-query";

// Only retain a short tail for the first frame. Tool results and embedded views
// can dwarf the text, so count nested values too, without serializing the log.
function remaining(value: unknown, budget: number, depth = 0): number {
  if (budget < 0 || depth > 24) return -1;
  if (typeof value === "string") return budget - value.length;
  if (!value || typeof value !== "object") return budget - 8;
  if (Array.isArray(value) && value.length * 16 > budget) return -1;
  for (const key in value) {
    budget = remaining(
      (value as Record<string, unknown>)[key],
      budget - key.length - 16,
      depth + 1,
    );
    if (budget < 0) break;
  }
  return budget;
}

// Bound each group independently so a large report cannot evict the task strip.
export function previewValue<T>(value: T, fallback: T): T {
  return remaining(value, 16 * 1024) >= 0 ? value : fallback;
}

export const previewLimit = 48;

export function previewItems<T>(items: T[]) {
  let start = items.length;
  let budget = 128 * 1024;
  while (start > 0 && items.length - start < previewLimit) {
    budget = remaining(items[start - 1], budget);
    if (budget < 0) break;
    start--;
  }
  return items.slice(start);
}

export function createPreviewCache<T>() {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: 5 * 60_000, structuralSharing: false } },
  });
  const cache = client.getQueryCache();
  function remove(queryKey: QueryKey) {
    client.removeQueries({ queryKey, exact: true });
  }
  function save(key: QueryKey, page: T) {
    // Reinsert on departure to renew expiry and keep the most recent chats.
    remove(key);
    client.setQueryData(key, page);
    const entries = cache.getAll();
    if (entries.length > 8) cache.remove(entries[0]);
  }
  return {
    read: (key: QueryKey) => client.getQueryData<T>(key),
    save,
    remove,
    clear: () => client.clear(),
  };
}

export function createConversationCache<T extends { items: unknown[] }>() {
  const previews = createPreviewCache<T>();
  return {
    ...previews,
    save(key: QueryKey, page: T) {
      const items = previewItems(page.items);
      if (!items.length && page.items.length) return previews.remove(key);
      previews.save(key, { ...page, items });
    },
  };
}
