/** The editor, diff and server snapshot of one path are distinct tabs. */
export type BufferKind = "file" | "diff" | "server";
export interface Document {
  kind: BufferKind;
  path: string;
  text: string;
  original: string;
  // A lost reply can leave the server ahead of the last confirmed version.
  unconfirmed?: string;
  version: string;
  newline: string;
  mixed?: string[];
  truncated?: boolean;
}

export function document(
  path: string,
  source: { text: string; version?: string; truncated?: boolean },
  kind: BufferKind = "file",
): Document {
  // NSH's Editor normalizes CRLF/CR to LF. Preserve the server's line endings
  // on save and keep the editor and dirty baseline in the same representation.
  const raw = source.text;
  const text = raw.replace(/\r\n?/g, "\n");
  const newline = raw.match(/\r\n?|\n/)?.[0] || "\n";
  const mixed =
    raw.includes("\r") && text.replaceAll("\n", newline) !== raw
      ? (raw.match(/\r\n?|\n/g) ?? undefined)
      : undefined;
  return {
    kind,
    path,
    text,
    original: text,
    newline,
    mixed,
    version: source.version ?? "",
    truncated: source.truncated,
  };
}

export function remoteText(d: Document) {
  if (!d.mixed) return d.newline === "\n" ? d.text : d.text.replaceAll("\n", d.newline);
  let index = 0;
  return d.text.replace(/\n/g, () => d.mixed![index++] ?? d.newline);
}

export const tabId = (d: Pick<Document, "kind" | "path">) => d.kind + ":" + d.path;
export const dirty = (d: Document) =>
  d.kind === "file" && (d.unconfirmed !== undefined || d.text !== d.original);
export const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const dirname = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const inside = (path: string, parent: string) =>
  path === parent || path.startsWith(parent + "/");

/** Never implicitly trim a remote file name or allow a name to change directories. */
export function childPath(directory: string, name: string) {
  if (!name.trim() || name === "." || name === ".." || /[\\/\p{Cc}]/u.test(name)) return null;
  return directory ? directory + "/" + name : name;
}

function updateSave(docs: Document[], sent: Document, patch: Partial<Document>) {
  return docs.map((d) =>
    tabId(d) === tabId(sent) && d.version === sent.version ? { ...d, ...patch } : d,
  );
}

export function pendingSave(docs: Document[], sent: Document, unconfirmed: string | undefined) {
  return updateSave(docs, sent, { unconfirmed });
}

/** A concurrent keystroke during save belongs to the next edit. The new
 * version represents only the snapshot that was sent, not the current text. */
export function saved(docs: Document[], sent: Document, version: string) {
  return updateSave(docs, sent, { original: sent.text, version, unconfirmed: undefined });
}

export function relocated(docs: Document[], path: string, to: string | null) {
  return docs.flatMap((d) => {
    if (!inside(d.path, path)) return [d];
    if (to === null || d.kind !== "file") return [];
    return [{ ...d, path: to + d.path.slice(path.length) }];
  });
}

// Reconnects issue a new transport id. Never write source code to local
// storage, and never restore a draft using a display label or directory alone.
type Identity = { endpoint: string; hostname: string; user: string; root: string };
function key(host: Identity) {
  return JSON.stringify([host.endpoint, host.hostname, host.user, host.root]);
}
const drafts = new Map<string, Document[]>();
export function keepDrafts(host: Identity, docs: Document[]) {
  const changed = docs.filter(dirty);
  if (changed.length) drafts.set(key(host), changed);
  else drafts.delete(key(host));
}
export function takeDrafts(host: Identity) {
  const identity = key(host);
  const docs = drafts.get(identity) ?? [];
  drafts.delete(identity);
  return docs;
}
