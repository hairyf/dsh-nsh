// Adapted from Fei-Craft/DS-Bot a6b1ddc shared/{announcements,semver}.js (Apache-2.0).
// Pure SemVer parsing and comparison utilities (zero dependencies, browser/Node/RN safe).
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u;

/** Parse a semver string, stripping leading `v` and ignoring `+build` metadata. */
export function parseSemver(value: unknown) {
  if (typeof value !== "string") return null;
  const match = SEMVER_RE.exec(value.trim());
  if (match === null) return null;
  const pre = match[4] === undefined ? null : match[4].split(".");
  if (pre !== null && pre.some((part) => part === "")) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre,
    clean: `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}${pre ? `-${pre.join(".")}` : ""}`,
  };
}

/** Return the normalized semver string without leading `v` or `+build` metadata, or null. */
export function cleanSemver(value: unknown) {
  return parseSemver(value)?.clean ?? null;
}

/** Standard SemVer comparison ignoring build metadata: -1 (a < b), 0 (a == b), 1 (a > b). */
export function compareSemver(a: string, b: string) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (left === null || right === null) return 0;
  if (left.major !== right.major) return left.major > right.major ? 1 : -1;
  if (left.minor !== right.minor) return left.minor > right.minor ? 1 : -1;
  if (left.patch !== right.patch) return left.patch > right.patch ? 1 : -1;
  if (left.pre === null && right.pre === null) return 0;
  if (left.pre === null) return 1;
  if (right.pre === null) return -1;
  const len = Math.max(left.pre.length, right.pre.length);
  for (let i = 0; i < len; i += 1) {
    const l = left.pre[i];
    const r = right.pre[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const lNum = /^\d+$/u.test(l);
    const rNum = /^\d+$/u.test(r);
    if (lNum && rNum) {
      const diff = Number(l) - Number(r);
      if (diff !== 0) return diff > 0 ? 1 : -1;
      continue;
    }
    if (lNum !== rNum) return lNum ? -1 : 1;
    return l > r ? 1 : -1;
  }
  return 0;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|([+-])(\d{2}):(\d{2})))?$/;

function hasDisallowedControl(text: string, { allowNewlines = false } = {}) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (allowNewlines && (code === 0x0a || code === 0x0d)) continue;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function cleanSingleLine(value: unknown, maxChars: number) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed === "" || hasDisallowedControl(trimmed)) return "";
  return trimmed.slice(0, maxChars);
}

function cleanMultiline(value: unknown, maxChars: number) {
  if (typeof value !== "string") return "";
  const normalized = value.replace(/\r\n?/g, "\n").trim();
  if (normalized === "" || hasDisallowedControl(normalized, { allowNewlines: true })) return "";
  return normalized.slice(0, maxChars);
}

function isValidCalendarDate(year: number, month: number, day: number) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function parseTimestampMs(raw: unknown) {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (text === "") return null;
  const match = ISO_TIMESTAMP_RE.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return null;
  if (match[4] === undefined) {
    return Date.UTC(year, month - 1, day);
  }
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (match[9] !== undefined) {
    const offH = Number(match[10]);
    const offM = Number(match[11]);
    if (offH > 23 || offM > 59) return null;
  }
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

function cleanDateLabel(raw: unknown) {
  if (typeof raw !== "string") return undefined;
  const text = raw.trim();
  if (text === "") return undefined;
  const dateOnly = ISO_DATE_RE.exec(text);
  if (dateOnly) {
    return isValidCalendarDate(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]))
      ? text
      : undefined;
  }
  const ms = parseTimestampMs(text);
  if (ms === null) return undefined;
  return new Date(ms).toISOString().slice(0, 10);
}

export interface NoticeContent {
  title: string;
  body: string;
  items: string[];
  footer: string;
  action?: { label: string; url: string };
}
export interface Announcement {
  id: string;
  severity: "info" | "warning" | "critical";
  publishedAt?: string;
  startsAt?: string;
  expiresAt?: string;
  minVersion?: string;
  maxVersion?: string;
  channels?: string[];
  platforms?: string[];
  locales: Record<string, NoticeContent>;
}

function record(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}
function content(raw: unknown): NoticeContent | undefined {
  if (!record(raw)) return;
  const title = cleanSingleLine(raw.title, 120);
  if (!title) return;
  const items = Array.isArray(raw.items)
    ? raw.items
        .slice(0, 12)
        .map((x) => cleanSingleLine(x, 280))
        .filter(Boolean)
    : [];
  const out: NoticeContent = {
    title,
    body: cleanMultiline(raw.body, 1200),
    items,
    footer: cleanSingleLine(raw.footer, 280),
  };
  if (!out.body && !items.length) return;
  if (record(raw.action)) {
    const label = cleanSingleLine(raw.action.label, 60);
    const url = raw.action.url;
    if (
      label &&
      typeof url === "string" &&
      /^https:\/\/[^\s@\\/]+(?:[/?#]|$)/i.test(url) &&
      !/[\s\\]/.test(url) &&
      !hasDisallowedControl(url)
    ) {
      const parsed = URL.parse(url);
      if (parsed?.hostname && !parsed.username && !parsed.password)
        out.action = { label, url: parsed.href };
    }
  }
  return out;
}
function tokens(raw: unknown, allowed: string[]) {
  if (!Array.isArray(raw)) return;
  return raw
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.toLowerCase().trim())
    .filter((s) => allowed.includes(s));
}
function notice(raw: unknown): Announcement | undefined {
  if (!record(raw) || !record(raw.locales)) return;
  const id = cleanSingleLine(raw.id, 82);
  if (!/^[a-z0-9][a-z0-9._-]{1,80}$/i.test(id)) return;
  const severity =
    raw.severity === undefined ? "info" : cleanSingleLine(raw.severity, 12).toLowerCase();
  if (severity !== "critical" && severity !== "warning" && severity !== "info") return;
  const publishedAt = cleanDateLabel(raw.publishedAt);
  const start = parseTimestampMs(raw.startsAt);
  const expiry = parseTimestampMs(raw.expiresAt);
  if (
    (raw.publishedAt !== undefined && !publishedAt) ||
    (raw.startsAt !== undefined && start === null) ||
    (raw.expiresAt !== undefined && expiry === null)
  )
    return;
  if (start !== null && expiry !== null && start >= expiry) return;
  const startsAt = start !== null ? new Date(start).toISOString() : undefined;
  const expiresAt = expiry !== null ? new Date(expiry).toISOString() : undefined;
  const platforms = tokens(raw.platforms, ["desktop", "plugin", "mobile", "ios", "android", "web"]);
  const channels = tokens(raw.channels, ["alpha", "stable"]);
  if (
    (raw.platforms !== undefined && !platforms?.length) ||
    (raw.channels !== undefined && !channels?.length)
  )
    return;
  const minVersion = cleanSemver(raw.minVersion) ?? undefined;
  const maxVersion = cleanSemver(raw.maxVersion) ?? undefined;
  if (
    (raw.minVersion !== undefined && !minVersion) ||
    (raw.maxVersion !== undefined && !maxVersion)
  )
    return;
  if (minVersion && maxVersion && compareSemver(minVersion, maxVersion) > 0) return;
  const locales: Record<string, NoticeContent> = {};
  for (const [key, value] of Object.entries(raw.locales)) {
    if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(key)) continue;
    const localized = content(value);
    if (localized) locales[key.toLowerCase()] = localized;
  }
  if (!Object.keys(locales).length) return;
  return {
    id,
    publishedAt,
    startsAt,
    expiresAt,
    severity,
    platforms,
    channels,
    minVersion,
    maxVersion,
    locales,
  };
}
export function parseFeed(raw: unknown) {
  if (!record(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.announcements))
    throw Error("Invalid DS Bot announcements");
  const entries = new Map<string, Announcement>();
  for (const item of raw.announcements.slice(0, 50)) {
    const entry = notice(item);
    if (entry && !entries.has(entry.id)) entries.set(entry.id, entry);
  }
  return [...entries.values()];
}
const priority = { critical: 3, warning: 2, info: 1 };
const time = (entry: Announcement) => Date.parse(entry.startsAt ?? entry.publishedAt ?? "") || 0;
export function eligible(
  entries: Announcement[],
  version: string,
  platform: string,
  now = Date.now(),
) {
  const current = cleanSemver(version);
  const channel = current?.includes("-") ? "alpha" : "stable";
  const targets = ["ios", "android"].includes(platform) ? ["mobile", platform] : ["plugin"];
  return entries
    .filter((entry) => {
      if (entry.startsAt && Date.parse(entry.startsAt) > now) return false;
      if (entry.expiresAt && Date.parse(entry.expiresAt) <= now) return false;
      if (entry.platforms && !entry.platforms.some((p) => targets.includes(p))) return false;
      if (entry.channels && !entry.channels.includes(channel)) return false;
      if (entry.minVersion && (!current || compareSemver(current, entry.minVersion) < 0))
        return false;
      if (entry.maxVersion && (!current || compareSemver(current, entry.maxVersion) > 0))
        return false;
      return true;
    })
    .sort((a, b) => priority[b.severity] - priority[a.severity] || time(b) - time(a));
}
export function localized(entry: Announcement, locale: string) {
  const lang = locale.toLowerCase().replace("_", "-");
  return (
    entry.locales[lang] ??
    entry.locales[lang.split("-")[0]] ??
    entry.locales.en ??
    Object.values(entry.locales)[0]
  );
}
