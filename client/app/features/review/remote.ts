import type { Remote } from "../ssh-workspace/rpc";
import { hunks } from "./diff-model";
import type { ReviewFile, ReviewSnapshot, Scope, Translate } from "./types";

export async function remoteStatus(remote: Remote, scope: Scope = "all"): Promise<ReviewSnapshot> {
  const { branch, changes, isRepo, truncated, scoped } = await remote.call("git", {});
  const byPath = new Map<string, string>();
  for (const { path, status } of changes) {
    // Git emits two rows for a staged deletion with an untracked replacement.
    // Older hosts trimmed the two columns, so never guess which side changed.
    const previous = byPath.get(path);
    if (scoped && previous && (previous === "??" || status === "??")) {
      byPath.set(path, (previous === "??" ? status : previous)[0] + "?");
    } else {
      byPath.set(path, status);
    }
  }
  const files: ReviewFile[] = [];
  for (const [path, status] of byPath) {
    // Unmerged entries describe the two heads, not index/worktree changes.
    const known = scoped && status.length === 2 && !/U|^AA$|^DD$/.test(status);
    const staged = !!known && status[0] !== " " && status[0] !== "?";
    const unstaged = !!known && status[1] !== " ";
    if ((scope === "staged" && !staged) || (scope === "unstaged" && !unstaged)) continue;
    // Only request both patches when the overview actually needs both.
    let patchScope: ReviewFile["patchScope"];
    if (scope === "staged" || scope === "unstaged") patchScope = scope;
    else if (staged !== unstaged) patchScope = staged ? "staged" : "unstaged";
    files.push({
      path,
      status,
      patchScope,
      pending: true,
      patch: "",
      added: 0,
      removed: 0,
      staged,
      unstaged,
      binary: false,
      truncated: false,
    });
  }
  return {
    root: remote.root,
    branch,
    isRepo,
    truncated,
    scoped,
    fingerprint: "",
    files,
  };
}

function patchFile(file: ReviewFile, patch: string): ReviewFile {
  const result = {
    ...file,
    pending: false,
    patch,
    binary: /^(Binary files .* differ|GIT binary patch)$/m.test(patch),
  };
  for (const hunk of hunks(result))
    for (const line of hunk.lines) {
      if (line.old == null) result.added++;
      if (line.new == null) result.removed++;
    }
  return result;
}

export async function remoteDiff(
  remote: Remote,
  file: ReviewFile,
  t: Translate,
): Promise<ReviewFile> {
  try {
    const { text, truncated, stagedLength } = await remote.call("diff", {
      path: file.path,
      scope: file.patchScope,
    });
    if (!file.staged && !file.unstaged) return patchFile({ ...file, truncated }, text);
    // The server supplies the boundary of the two git commands. A single
    // patch can itself have multiple headers, or be truncated before the split.
    if (
      stagedLength == null ||
      !Number.isInteger(stagedLength) ||
      stagedLength < 0 ||
      stagedLength > text.length ||
      (file.patchScope === "staged" && stagedLength !== text.length) ||
      (file.patchScope === "unstaged" && stagedLength !== 0)
    ) {
      throw new Error("invalid diff boundary");
    }
    if (stagedLength === 0 || stagedLength === text.length) {
      const patchScope = stagedLength ? "staged" : text ? "unstaged" : undefined;
      return patchFile({ ...file, truncated, patchScope }, text);
    }
    const staged = patchFile(
      { ...file, patchScope: "staged", unstaged: false },
      text.slice(0, stagedLength),
    );
    const unstaged = patchFile(
      { ...file, patchScope: "unstaged", staged: false },
      text.slice(stagedLength),
    );
    return {
      ...file,
      pending: false,
      truncated,
      parts: [staged, unstaged],
      added: staged.added + unstaged.added,
      removed: staged.removed + unstaged.removed,
    };
  } catch (e) {
    const code = (e instanceof Error ? e.message : String(e)).split(":")[0];
    if (code === "binary") return { ...file, pending: false, binary: true };
    const problem =
      code === "too-large"
        ? t("文件过大，无法显示差异。", "This file is too large to preview.")
        : t(
            "无法读取文件差异，请刷新改动后重试。",
            "Could not read the diff. Refresh changes and try again.",
          );
    return { ...file, pending: false, problem };
  }
}
