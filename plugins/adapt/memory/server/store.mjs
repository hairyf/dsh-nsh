import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export const defaults = {
  capture: false,
  recall: true,
  review: false,
  learning: false,
  approval: true,
  analysis: null,
  embedding: "",
};
export const categories = ["activity", "context", "identity", "preference", "rule"];
export const statuses = ["active", "paused", "ended", "fragment"];
export function check(ok, code = "invalid") {
  if (!ok) throw new Error(code);
}
export function normalize(value) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, "");
}
export function subject(text) {
  if (/\b(bun|npm|pnpm|yarn)\b/i.test(text) && !/(比较|对比|迁移|compare|migrat)/i.test(text))
    return "package-manager";
  if (
    /(回答|回复|交流|答复|speak|reply|respond)/i.test(text) &&
    /(中文|英文|chinese|english)/i.test(text)
  )
    return "reply-language";
  if (/(缩进|indent)/i.test(text)) return "indent";
  return "";
}
export function classify(text) {
  if (/(偏好|喜欢|倾向|习惯|prefer|always|默认|以后|必须)/i.test(text) || subject(text))
    return "preference";
  if (/(我是|担任|任职|职业|来自|擅长|i am|my name)/i.test(text)) return "identity";
  if (/(完成了|昨天|今天|决定|已完成|decided|finished)/i.test(text)) return "activity";
  return "context";
}
export function uniqueKey(row) {
  return row.kind === "activity"
    ? ""
    : (["preference", "rule"].includes(row.kind) && subject(row.text)) || row.key;
}
export function createEntry(input, previous, origin = "manual") {
  const text = input.text?.trim();
  const kind = input.kind;
  check(
    typeof text === "string" && text.length && text.length <= 4000 && categories.includes(kind),
  );
  check(!previous || (previous.kind === "rule") === (kind === "rule"));
  const status = input.status ?? "active";
  check(statuses.includes(status));
  const date = input.date ?? previous?.date ?? Date.now();
  check(Number.isSafeInteger(date) && date >= 0 && date < 8640000000000000);
  const title = typeof input.title === "string" ? input.title.trim().slice(0, 100) : "";
  const tags = Array.isArray(input.tags)
    ? [...new Set(input.tags.filter((tag) => typeof tag === "string" && tag.length <= 40))].slice(
        0,
        12,
      )
    : [];
  const row = previous ?? {
    id: randomUUID(),
    version: 0,
    origin,
    state: "enabled",
    sources: [],
    uses: [],
    revisions: [],
  };
  const { revisions, sources: _sources, uses: _uses, vector, ...prior } = row;
  return {
    ...row,
    title,
    kind,
    identityType:
      kind === "identity"
        ? ["professional", "demographic"].includes(input.identityType)
          ? input.identityType
          : "personal"
        : undefined,
    text,
    status,
    tags,
    date,
    updated: Date.now(),
    version: row.version + 1,
    nextSteps:
      kind === "context" && typeof input.nextSteps === "string"
        ? input.nextSteps.trim().slice(0, 1000)
        : undefined,
    openQuestions:
      kind === "context" && typeof input.openQuestions === "string"
        ? input.openQuestions.trim().slice(0, 1000)
        : undefined,
    key: typeof input.key === "string" ? input.key.slice(0, 100) : (previous?.key ?? ""),
    vector: previous?.text === text ? vector : undefined,
    revisions: previous ? [prior, ...revisions] : [],
  };
}

// The SQLite file belongs to the active DSH profile. Network calls run outside transactions.
export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS documents (scope TEXT PRIMARY KEY, data TEXT NOT NULL)",
  );
  const read = db.prepare("SELECT data FROM documents WHERE scope=?");
  const write = db.prepare("INSERT OR REPLACE INTO documents(scope,data) VALUES(?,?)");
  function load(scope) {
    const row = read.get(scope);
    return row
      ? JSON.parse(row.data)
      : { rows: [], seen: {}, ignored: [], share: false, revision: 0 };
  }
  function update(scope, modify) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const doc = load(scope);
      modify(doc);
      doc.revision++;
      write.run(scope, JSON.stringify(doc));
      db.exec("COMMIT");
      return doc;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function policy() {
    return { ...defaults, ...load("settings").policy };
  }
  return { load, update, policy, close: () => db.close() };
}

function tokens(text) {
  const words = text.toLowerCase().match(/[a-z0-9_+#-]+|[\p{Script=Han}]+/gu) ?? [];
  return new Set(
    words.flatMap((word) => {
      if (word.length < 2 || !/\p{Script=Han}/u.test(word)) return [word];
      return Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2));
    }),
  );
}
function similarity(a, b) {
  if (!a || a.model !== b?.model || a.values.length !== b.values.length) return 0;
  return a.values.reduce((sum, v, i) => sum + v * b.values[i], 0);
}
// Resolve competing facts in scope order before ranking.
export function rank(groups, query, vector, recall = true) {
  const wanted = tokens(query);
  const found = [];
  const seen = new Set();
  for (const { scope, rows } of groups) {
    const ordered = rows
      .filter((row) => !recall || (row.state === "enabled" && !row.remote?.expired))
      .sort(
        (a, b) => Number(a.origin === "ai") - Number(b.origin === "ai") || b.updated - a.updated,
      );
    for (const row of ordered) {
      const key = uniqueKey(row);
      const text = normalize(row.text);
      if (recall && (seen.has(text) || (key && seen.has(key)))) continue;
      seen.add(text);
      if (key) seen.add(key);
      const content = [row.title, row.text, row.nextSteps, row.openQuestions, ...row.tags]
        .join(" ")
        .toLowerCase();
      const matches = [...tokens(content)].filter((token) => wanted.has(token)).length;
      const semantic = similarity(vector, row.vector);
      const exact = query && content.includes(query.toLowerCase()) ? 4 : 0;
      const base = recall && ["rule", "identity", "preference"].includes(row.kind) ? 1 : 0;
      if (matches || exact || base || semantic > 0.42) {
        found.push({
          scope,
          row,
          score: exact + matches + base + semantic + (recall && row.kind === "rule" ? 2 : 0),
        });
      }
    }
  }
  return found.sort((a, b) => b.score - a.score);
}
