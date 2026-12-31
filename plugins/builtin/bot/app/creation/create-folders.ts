// DS-Bot e818174f1 client/folder-menu.js — staged selection and path normalization.
import type { Workspace } from "../../shared/creation";
export type FolderEntry = { path: string; title: string };
type FolderOp = {
  type: "pickSingle" | "collapseSingle" | "toggleDefault" | "toggle" | "addMany";
  teamPath?: string;
  path?: string;
  paths?: string[];
};
export const MAX_EXTRA_DIRS = 8;
export const MAX_REMEMBERED = 24;

// The last segment of a host path, Windows or POSIX; a root keeps its own spelling.
export const folderName = (path: string) =>
  String(path)
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() || String(path);

// The unified picker returns the complete ordered set. A room's implicit
// "each Bot's own folder" has no path, so it does not consume a picker slot.
export function pickedFolders(draft: Workspace, paths: string[], teamPath: string): Workspace {
  if (!paths.length) return draft;
  const current = draft.workDir || teamPath;
  const primary = !current || paths.includes(current) ? current : paths[0];
  const workDir = primary === teamPath ? "" : primary;
  return applyFolderOp({ workDir, extraDirs: [] }, { type: "addMany", paths, teamPath });
}

const normalizeSelection = (workDir: string, extraDirs: string[] = []) => {
  const primary = workDir || "";
  const seen = new Set(primary ? [primary] : []);
  const extras = [];
  for (const entry of extraDirs ?? []) {
    if (!entry || seen.has(entry)) continue;
    seen.add(entry);
    extras.push(entry);
  }
  return { workDir: primary, extraDirs: extras };
};

export const sameSelection = (a: Workspace, b: Workspace) =>
  a.workDir === b.workDir &&
  a.extraDirs.length === b.extraDirs.length &&
  a.extraDirs.every((entry, idx) => entry === b.extraDirs[idx]);

export const applyFolderOp = (raw: Workspace, op: FolderOp): Workspace => {
  const sel = normalizeSelection(raw.workDir, raw.extraDirs);
  const teamPath = op.teamPath || "";
  if (op.type === "pickSingle") {
    const next = op.path || "";
    return { workDir: teamPath && next === teamPath ? "" : next, extraDirs: [] };
  }
  if (op.type === "collapseSingle") {
    return { workDir: sel.workDir, extraDirs: [] };
  }
  if (op.type === "toggleDefault") {
    if (sel.workDir === "") {
      return sel.extraDirs.length > 0
        ? { workDir: sel.extraDirs[0], extraDirs: sel.extraDirs.slice(1) }
        : sel;
    }
    if (teamPath !== "") {
      if (sel.extraDirs.includes(teamPath)) {
        return {
          workDir: sel.workDir,
          extraDirs: sel.extraDirs.filter((entry) => entry !== teamPath),
        };
      }
      return { workDir: sel.workDir, extraDirs: [...sel.extraDirs, teamPath] };
    }
    const extras = sel.extraDirs.includes(sel.workDir)
      ? sel.extraDirs
      : [sel.workDir, ...sel.extraDirs];
    return { workDir: "", extraDirs: extras };
  }
  if (op.type === "toggle") {
    const path = op.path || "";
    if (!path) return sel;
    if (teamPath && path === teamPath) {
      return applyFolderOp(sel, { type: "toggleDefault", teamPath });
    }
    if (path === sel.workDir) {
      if (sel.extraDirs.length === 0) return { workDir: "", extraDirs: [] };
      const [first, ...rest] = sel.extraDirs;
      return teamPath && first === teamPath
        ? { workDir: "", extraDirs: rest }
        : { workDir: first, extraDirs: rest };
    }
    if (sel.extraDirs.includes(path)) {
      return { workDir: sel.workDir, extraDirs: sel.extraDirs.filter((entry) => entry !== path) };
    }
    return { workDir: sel.workDir, extraDirs: [...sel.extraDirs, path] };
  }
  if (op.type === "addMany") {
    const workDir = sel.workDir;
    const extraDirs = [...sel.extraDirs];
    for (const path of op.paths ?? []) {
      if (!path) continue;
      if (teamPath && path === teamPath) {
        if (workDir !== "" && !extraDirs.includes(teamPath)) extraDirs.push(teamPath);
        continue;
      }
      if (path === workDir || extraDirs.includes(path)) continue;
      extraDirs.push(path);
    }
    return { workDir, extraDirs };
  }
  return sel;
};

export const mergeFolderEntries = (
  base: FolderEntry[],
  additions: (FolderEntry | string)[],
  skipPath = "",
) => {
  const out = [...base];
  const seen = new Set(out.map((entry) => entry.path));
  for (const raw of additions) {
    const path = typeof raw === "string" ? raw : raw?.path;
    if (!path || path === skipPath || seen.has(path)) continue;
    seen.add(path);
    const title = typeof raw === "string" ? folderName(path) : raw.title || folderName(path);
    out.push({ path, title });
  }
  return out;
};
