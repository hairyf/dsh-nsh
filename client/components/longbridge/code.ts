/** Small deterministic lexer: highlighting never changes the copied source. */
export interface CodeToken {
  text: string;
  kind:
    | "plain"
    | "keyword"
    | "string"
    | "number"
    | "comment"
    | "property"
    | "punctuation";
}
const keywords = new Set(
  "const let var function return if else for while do break continue switch case default class extends new this super import from export async await try catch finally throw typeof instanceof in of true false null undefined interface type public private static readonly impl fn pub use mod struct enum match mut self Self Some None Ok Err trait async move where def lambda elif except with as pass raise True False None print select from where join left right inner outer on group by order asc desc limit insert into update delete values create table and or not is having distinct union set echo cd export sudo cargo npm python git then fi done esac".split(
    /\s+/,
  ),
);
export function highlight(source: string, language: string): CodeToken[] {
  if (
    !/^(?:js|jsx|javascript|ts|tsx|typescript|json|jsonc|rust|rs|python|py|sql|bash|sh|shell|zsh|css|html|xml|toml|yaml|yml)$/.test(
      language.toLowerCase(),
    ) ||
    source.length > 120000
  )
    return [{ text: source, kind: "plain" }];
  const out: CodeToken[] = [];
  const languageKey = language.toLowerCase();
  const comments = /^(?:py|python|bash|sh|shell|zsh|yaml|yml|toml)$/.test(
    languageKey,
  )
    ? String.raw`#[^\n]*`
    : languageKey === "sql"
      ? String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`
      : /^(?:js|jsx|javascript|ts|tsx|typescript|rs|rust|jsonc)$/.test(
            languageKey,
          )
        ? String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`
        : languageKey === "css"
          ? String.raw`\/\*[\s\S]*?(?:\*\/|$)`
          : "";
  const pattern = new RegExp(
    (comments ? `(${comments})|` : "") +
      String.raw`("(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|` +
      "`(?:\\\\.|[^`\\\\])*(?:`|$)" +
      String.raw`|\b(?:0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b|\b[a-zA-Z_$][\w$]*\b|[{}[\](),:;=+*/<>!?&|.#-])`,
    "gi",
  );
  const isComment = comments ? new RegExp(`^(?:${comments})$`) : null;
  let cursor = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(source))) {
    if (m.index > cursor)
      out.push({ text: source.slice(cursor, m.index), kind: "plain" });
    const value = m[0],
      tail = source.slice(m.index + value.length);
    const kind: CodeToken["kind"] = isComment?.test(value)
      ? "comment"
      : /^["'`]/.test(value)
        ? value.startsWith('"') && /^\s*:/.test(tail)
          ? "property"
          : "string"
        : /^\d/.test(value)
          ? "number"
          : keywords.has(languageKey === "sql" ? value.toLowerCase() : value)
            ? "keyword"
            : /^[{}[\](),:;=+*/<>!?&|.-]$/.test(value)
              ? "punctuation"
              : "plain";
    out.push({ text: value, kind });
    cursor = m.index + value.length;
  }
  if (cursor < source.length)
    out.push({ text: source.slice(cursor), kind: "plain" });
  return out;
}
