// Adapted from Fei-Craft/DS-Bot a6b1ddc mobile/src/team/announcements-core.ts (Apache-2.0).
import { parseFeed, type Announcement } from "./announcements";

export const sources = [
  "https://dsbot.app/announcements.json",
  "https://raw.githubusercontent.com/Fei-Craft/DS-Bot/main/announcements.json",
];
const maxBytes = 256 * 1024;
export const pollInterval = 30 * 60_000;
export interface Feed {
  entries: Announcement[];
  fetchedAt: number;
  source: string;
  etag?: string;
}

export function readFeed(raw: string | null): Feed | undefined {
  if (!raw) return;
  try {
    const value = JSON.parse(raw);
    if (
      !sources.includes(value.source) ||
      !Number.isFinite(value.fetchedAt) ||
      value.fetchedAt > Date.now()
    )
      return;
    return {
      source: value.source,
      fetchedAt: value.fetchedAt,
      etag: typeof value.etag === "string" ? value.etag : undefined,
      entries: parseFeed({ schemaVersion: 1, announcements: value.entries }),
    };
  } catch {
    return;
  }
}

async function readDocument(response: Response) {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw Error("Invalid DS Bot announcement response");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  const reader = response.body.getReader();
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maxBytes) throw Error("DS Bot announcement size exceeded");
      text += decoder.decode(part.value, { stream: true });
    }
    return parseFeed(JSON.parse(text + decoder.decode()));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function refreshFeed(
  cached: Feed | undefined,
  signal: AbortSignal,
  request = fetch,
): Promise<Feed> {
  for (const source of sources) {
    signal.throwIfAborted();
    const etag = cached?.source === source ? cached.etag : undefined;
    const timeout = AbortSignal.timeout(10_000);
    try {
      const response = await request(source, {
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([signal, timeout]),
        headers: etag ? { "If-None-Match": etag } : {},
      });
      const unchanged = !!etag && cached && response.status === 304;
      const entries = unchanged ? cached.entries : await readDocument(response);
      return {
        source,
        entries,
        fetchedAt: Date.now(),
        etag: response.headers.get("etag") ?? (unchanged ? etag : undefined),
      };
    } catch {
      signal.throwIfAborted();
    }
  }
  throw Error("DS Bot announcements unavailable");
}
