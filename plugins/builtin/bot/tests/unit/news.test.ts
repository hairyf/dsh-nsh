import { expect, test } from "bun:test";
import {
  cleanSemver,
  compareSemver,
  eligible,
  localized,
  parseFeed,
} from "../../shared/news/announcements";
import { readFeed, refreshFeed, sources } from "../../shared/news/feed";
import { releaseFor, shouldShowRelease } from "../../shared/news/releases";
const locales = { zh: { title: "你好", body: "更新" }, en: { title: "Hello", body: "Updates" } };
const document = (...rows: object[]) => ({
  schemaVersion: 1,
  announcements: rows.map((row) => ({ locales, ...row })),
});

test("Bot announcements scope platform, channel, version, time and stable severity order", () => {
  const rows = parseFeed(
    document(
      { id: "az" },
      { id: "az" },
      { id: "zz", severity: "warning", publishedAt: "2026-01-03" },
      {
        id: "mobile",
        platforms: ["mobile"],
        channels: ["alpha"],
        minVersion: "0.5.0-alpha.2",
        maxVersion: "0.5.0-alpha.6",
        severity: "critical",
      },
      { id: "desktop", platforms: ["plugin"] },
      { id: "soon", startsAt: "2027-01-01" },
      { id: "old", expiresAt: "2026-06-01" },
      { id: "invalid", startsAt: "2026-02-30" },
      { id: "empty", platforms: [] },
      { id: "blank", locales: { en: { title: "Title only" } } },
      { id: "xx", severity: "warning", publishedAt: "2026-04-02" },
    ),
  );
  const now = Date.parse("2026-06-01");
  expect(eligible(rows, "0.5.0-alpha.5", "android", now).map((x) => x.id)).toEqual([
    "mobile",
    "xx",
    "zz",
    "az",
  ]);
  expect(eligible(rows, "0.5.0-alpha.11", "ios", now).map((x) => x.id)).toEqual(["xx", "zz", "az"]);
  expect(eligible(rows, "0.5.0", "windows", now).map((x) => x.id)).toEqual([
    "xx",
    "zz",
    "az",
    "desktop",
  ]);
  expect(localized(rows[0], "zh-CN").title).toBe("你好");
  expect(localized(rows[0], "fr").title).toBe("Hello");
});
test("Bot announcements discard malformed entries and unsafe actions", () => {
  expect(() => parseFeed({ schemaVersion: 2, announcements: [] })).toThrow();
  const urls = [
    "javascript:alert(1)",
    "http://example.org/",
    "https://evil.invalid@example.org",
    "https://example.org/info",
  ];
  const rows = parseFeed(
    document(
      ...urls.map((url, i) => ({
        id: "news-" + i,
        locales: { en: { title: "News", items: ["Updates"], action: { label: "More", url } } },
      })),
    ),
  );
  expect(rows.map((x) => x.locales.en.action?.url)).toEqual([
    undefined,
    undefined,
    undefined,
    urls[3],
  ]);
});
test("Bot release notes show only on upgrades, skip duplicate prerelease notes and allow stable promotion", () => {
  const target = "0.5.0-alpha.5";
  expect(cleanSemver("v0.5.0-alpha.5+build")).toBe(target);
  expect(releaseFor(target)?.version).toBe("0.5.0");
  expect(compareSemver("0.5.0-alpha.11", target)).toBeGreaterThan(0);
  expect(shouldShowRelease(target, null)).toBe(false);
  expect(shouldShowRelease(target, "0.4.15")).toBe(true);
  expect(shouldShowRelease(target, "0.5.0-alpha.2")).toBe(false);
  expect(shouldShowRelease("0.5.0", target)).toBe(true);
  expect(shouldShowRelease("0.4.15", target)).toBe(false);
  expect(shouldShowRelease("0.6.0", target)).toBe(false);
});
test("Bot feeds fall back to a mirror, revalidate only its ETag and reject an oversized body", async () => {
  const abort = new AbortController();
  const seen: string[] = [];
  const request = async (url: string, init: RequestInit) => {
    const etag = new Headers(init.headers).get("If-None-Match");
    seen.push(url + " " + (etag ?? ""));
    if (url === sources[0]) return new Response("x".repeat(256 * 1024 + 1));
    if (etag) return new Response(null, { status: 304 });
    return Response.json(document({ id: "abc" }), { headers: { etag: "abc" } });
  };
  const first = await refreshFeed(undefined, abort.signal, request as typeof fetch);
  const second = await refreshFeed(
    readFeed(JSON.stringify(first)),
    abort.signal,
    request as typeof fetch,
  );
  expect(second.entries).toEqual(first.entries);
  expect(seen).toEqual([sources[0] + " ", sources[1] + " ", sources[0] + " ", sources[1] + " abc"]);
  abort.abort();
  await expect(refreshFeed(first, abort.signal, request as typeof fetch)).rejects.toThrow();
  expect(seen).toHaveLength(4);
});
