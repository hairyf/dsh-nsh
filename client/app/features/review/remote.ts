import type { Remote } from "../ssh-workspace/rpc";
import { hunks } from "./diff-model";
import type { ReviewFile, ReviewSnapshot, Translate } from "./types";

export async function remoteStatus(remote: Remote): Promise<ReviewSnapshot> {
  const { branch, changes, isRepo, truncated } = await remote.call("git", {});
  return {
    root: remote.root,
    branch,
    isRepo,
    truncated,
    fingerprint: "",
    // The SSH status omits Git's empty index/worktree columns. A single
    // change cannot reliably be classified as staged or unstaged.
    files: changes.map(({ path, status }) => ({
      path,
      status,
      pending: true,
      patch: "",
      added: 0,
      removed: 0,
      staged: false,
      unstaged: false,
      binary: false,
      truncated: false,
    })),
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
    const { text, truncated } = await remote.call("diff", { path: file.path });
    // The agent concatenates index and worktree patches. Keep their line
    // numbers separate for selections, search results and quoted code.
    const second = text.indexOf("\ndiff --git ");
    if (second < 0) return patchFile({ ...file, truncated }, text);
    const staged = patchFile(file, text.slice(0, second));
    const unstaged = patchFile(file, text.slice(second + 1));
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
