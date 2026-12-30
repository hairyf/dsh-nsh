import { displayPath } from "../../../shared/workspace-access";
export { displayPath };

export const NAME_FORMATS = [
  "lowerCase",
  "upperCase",
  "kebabCase",
  "snakeCase",
  "camelCase",
  "pascalCase",
  "titleCase",
] as const;

export type NameFormat = (typeof NAME_FORMATS)[number];

const FORMAT_LABELS: Record<NameFormat, string> = {
  lowerCase: "lowerCase",
  upperCase: "UPPERCASE",
  kebabCase: "kebab-case",
  snakeCase: "snake_case",
  camelCase: "camelCase",
  pascalCase: "PascalCase",
  titleCase: "Title Case",
};

export function formatDisplayLabel(format: NameFormat): string {
  return FORMAT_LABELS[format];
}

const ASCII_TO_CJK = /([A-Za-z0-9])([\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u309F\u30A0-\u30FF])/g;
const CJK_TO_ASCII = /([\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u309F\u30A0-\u30FF])([A-Za-z0-9])/g;

export function splitNameWords(value: string): string[] {
  const normalized = value
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(ASCII_TO_CJK, "$1 $2")
    .replace(CJK_TO_ASCII, "$1 $2");

  return normalized
    .split(/[\s\-_./\\]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function capitalizeWord(word: string): string {
  if (word.length === 0) return "";
  return `${word[0]!.toUpperCase()}${word.slice(1).toLowerCase()}`;
}

export function formatWorkspaceName(name: string, format: NameFormat | null): string {
  if (format === null) return name;
  if (format === "lowerCase") return name.toLowerCase();
  if (format === "upperCase") return name.toUpperCase();

  const words = splitNameWords(name);
  if (words.length === 0) return name;

  switch (format) {
    case "kebabCase":
      return words.map((w) => w.toLowerCase()).join("-");
    case "snakeCase":
      return words.map((w) => w.toLowerCase()).join("_");
    case "camelCase":
      return words.map((w, i) => (i === 0 ? w.toLowerCase() : capitalizeWord(w))).join("");
    case "pascalCase":
      return words.map(capitalizeWord).join("");
    case "titleCase":
      return words.map(capitalizeWord).join(" ");
  }
}

export function normalizePathKey(target: string): string {
  const unified = displayPath(target).replace(/\\/g, "/");
  if (/^[A-Z]:\/+$/i.test(unified)) return `${unified.slice(0, 2).toLowerCase()}/`;
  const trimmed = unified.length > 1 ? unified.replace(/\/+$/g, "") : unified;
  if (/^[A-Z]:/i.test(trimmed)) return trimmed.toLowerCase();
  return trimmed;
}

export function pathBasename(target: string): string {
  const unified = displayPath(target).replace(/\\/g, "/");
  const trimmed = unified.length > 1 ? unified.replace(/\/+$/g, "") : unified;
  if (/^[A-Z]:$/i.test(trimmed)) return `${trimmed}/`;
  const index = trimmed.lastIndexOf("/");
  if (index === -1) return trimmed;
  return trimmed.slice(index + 1) || trimmed;
}

export function parentPath(target: string): string {
  const path = displayPath(target);
  // A drive root is its own parent. "C:" alone is drive-relative on Windows.
  if (/^[A-Z]:[\\/]$/i.test(path)) return path;
  const cleaned = path.replace(/[\\/]+$/, "");
  const end = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  if (end < 0) return cleaned;
  if (cleaned.startsWith("\\\\") && cleaned.split("\\").length <= 4) return cleaned;
  return cleaned.slice(0, end === 0 || (end === 2 && cleaned[1] === ":") ? end + 1 : end);
}

export function joinPath(base: string, child: string): string {
  const cleanBase = displayPath(base).replace(/[\\/]+$/, "");
  const cleanChild = child.replace(/^[\\/]+/, "");
  if (!cleanBase) return base.startsWith("/") ? `/${cleanChild}` : cleanChild;
  if (!cleanChild) return cleanBase;
  const sep = cleanBase.includes("\\") || /^[A-Z]:/i.test(cleanBase) ? "\\" : "/";
  return `${cleanBase}${sep}${cleanChild}`;
}

export function parseGitRepoName(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  let pathPart: string | null = null;
  const protoMatch = /^(?:https?|ssh|git):\/\/[^/]+\/(.+)$/i.exec(trimmed);
  if (protoMatch) {
    pathPart = protoMatch[1]!;
  } else {
    const scpMatch = /^[^\s@:/]+@[^\s@:/]+:([^\s]+)$/.exec(trimmed);
    if (scpMatch) pathPart = scpMatch[1]!;
  }
  if (!pathPart) return null;

  const clean = pathPart.split(/[?#]/)[0]!.replace(/\/+$/, "").replace(/\.git$/i, "");
  const name = clean.split("/").filter(Boolean).pop();
  if (!name || name === "." || name === "..") return null;
  return name;
}

export function stripAnsi(text: string): string {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g, "");
}

export function parseGitProgress(chunk: string, currentPercent: number): { percent: number; stage?: string } {
  const clean = stripAnsi(chunk);
  const parts = clean.split(/[\r\n]+/);
  let percent = currentPercent;
  let stage: string | undefined;

  for (const raw of parts) {
    const line = raw.trim();
    if (!line) continue;

    if (/^Cloning into\b/i.test(line)) {
      percent = Math.max(percent, 5);
      stage = "正在克隆…";
      continue;
    }
    if (/^Enumerating objects:/i.test(line)) {
      percent = Math.max(percent, 8);
      stage = "正在枚举对象…";
      continue;
    }
    const counting = /Counting objects:\s*(\d+)%/i.exec(line);
    if (counting) {
      const p = Number(counting[1]);
      percent = Math.max(percent, 10 + Math.round(p * 0.1));
      stage = `正在统计对象 ${p}%`;
      continue;
    }
    const compressing = /Compressing objects:\s*(\d+)%/i.exec(line);
    if (compressing) {
      const p = Number(compressing[1]);
      percent = Math.max(percent, 20 + Math.round(p * 0.1));
      stage = `正在压缩对象 ${p}%`;
      continue;
    }
    const receiving = /Receiving objects:\s*(\d+)%/i.exec(line);
    if (receiving) {
      const p = Number(receiving[1]);
      percent = Math.max(percent, 30 + Math.round(p * 0.5));
      stage = `正在接收对象 ${p}%`;
      continue;
    }
    const resolving = /Resolving deltas:\s*(\d+)%/i.exec(line);
    if (resolving) {
      const p = Number(resolving[1]);
      percent = Math.max(percent, 80 + Math.round(p * 0.14));
      stage = `正在解析增量 ${p}%`;
      continue;
    }
    const updating = /Updating files:\s*(\d+)%/i.exec(line);
    if (updating) {
      const p = Number(updating[1]);
      percent = Math.max(percent, 94 + Math.round(p * 0.05));
      stage = `正在检出文件 ${p}%`;
      continue;
    }
  }

  return { percent: Math.min(99, percent), stage };
}

export function extractGitError(fullOutput: string): string {
  const lines = stripAnsi(fullOutput)
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (/^(?:fatal|error):/i.test(line)) return line;
  }
  return "克隆失败，请检查仓库地址、网络或权限。";
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function cmdQuote(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function buildCloneCommand(shell: string, url: string, targetDir: string): string {
  const lower = shell.toLowerCase();
  const parent = parentPath(targetDir);

  if (lower.includes("pwsh") || lower.includes("powershell")) {
    const mkdirPart = parent
      ? `New-Item -ItemType Directory -Force -Path ${psQuote(parent)} | Out-Null; `
      : "";
    return `${mkdirPart}git clone --progress -- ${psQuote(url)} ${psQuote(targetDir)}; if ($LASTEXITCODE -eq 0) { Write-Output '__DSH_CLONE_OK__' } else { Write-Output "__DSH_CLONE_ERR__:$LASTEXITCODE" }; exit`;
  }

  if (lower.includes("cmd")) {
    const mkdirPart = parent ? `if not exist ${cmdQuote(parent)} mkdir ${cmdQuote(parent)} && ` : "";
    return `${mkdirPart}git clone --progress -- ${cmdQuote(url)} ${cmdQuote(targetDir)} && echo __DSH_CLONE_OK__ || echo __DSH_CLONE_ERR__:%errorlevel% & exit`;
  }

  const mkdirPart = parent ? `mkdir -p -- ${shQuote(parent)} && ` : "";
  return `${mkdirPart}git clone --progress -- ${shQuote(url)} ${shQuote(targetDir)} && echo '__DSH_CLONE_OK__' || echo "__DSH_CLONE_ERR__:$?"; exit`;
}
