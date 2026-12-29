import type { Remote } from "../ssh-workspace/rpc";
import { hunks } from "./diff-model";
import type { ReviewFile, ReviewSnapshot, Scope, Translate } from "./types";

export async function remoteStatus(remote: Remote, scope: Scope): Promise<ReviewSnapshot> {
  const { changes, fingerprint, ...status } = await remote.call("git", {});
  return {
    ...status,
    root: remote.root,
    fingerprint: fingerprint ?? "",
    hasStaged: changes.some((file) => file.staged),
    files: changes
      .filter((file) => (scope === "staged" || scope === "unstaged" ? file[scope] : true))
      .map((file) => ({
        ...file,
        pending: true,
        patch: "",
        added: 0,
        removed: 0,
        binary: false,
        truncated: false,
      })),
  };
}

export function remoteGitError(
  e: unknown,
  t: Translate,
  action: "stage" | "discard" | "commit" | "push",
) {
  const code = (e instanceof Error ? e.message : String(e)).split(":")[0];
  switch (code) {
    case "conflict":
      return t("改动已更新，请刷新并重新审查。", "Changes have updated. Refresh and review again.");
    case "git-identity":
      return t(
        "请先在远程主机上配置 Git 用户名和邮箱。",
        "Set your Git name and email on the remote host first.",
      );
    case "git-message":
      return t("请缩短提交说明后重试。", "Shorten the commit message and try again.");
    case "git-filter":
      return t(
        "此文件需要 Git 过滤器，请在远程终端中操作。",
        "This file needs a Git filter. Use the remote terminal.",
      );
    case "git-signing":
      return t(
        "Git 已启用签名，请在远程终端中完成签名。",
        "Git signing is enabled. Use the remote terminal to sign this operation.",
      );
    case "git-push-hook":
      return t(
        "此仓库需要运行推送前钩子，请在远程终端中推送。",
        "Use the remote terminal to run this repository’s pre-push hook and push.",
      );
    case "git-timeout":
    case "ssh/timeout":
    case "ssh/disconnected":
      return t(
        "连接中断或操作超时，请刷新并核对 Git 状态。",
        "Connection lost or operation timed out. Refresh to check Git status.",
      );
    default:
      return {
        stage: t(
          "无法更新暂存区，请刷新改动后重试。",
          "Could not update the index. Refresh changes and try again.",
        ),
        discard: t(
          "无法撤销改动，请刷新后检查文件状态。",
          "Could not discard changes. Refresh and check the file.",
        ),
        commit: t(
          "提交失败，请检查暂存区和未解决的冲突。",
          "Commit failed. Check staged changes and unresolved conflicts.",
        ),
        push: t(
          "推送失败，请检查远程主机的 Git 凭据和目标分支是否有新提交。",
          "Push failed. Check Git credentials on the remote host and look for new commits on the target branch.",
        ),
      }[action];
  }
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
  scope: Scope,
): Promise<ReviewFile> {
  try {
    const { text, truncated, split } = await remote.call("diff", {
      path: file.path,
      scope: scope === "session" ? "all" : scope,
    });
    // The agent concatenates index and worktree patches. Keep their line
    // numbers separate for selections, search results and quoted code.
    const second = split ?? text.indexOf("\ndiff --git ") + 1;
    if (!second) return patchFile({ ...file, truncated }, text);
    const staged = patchFile(file, text.slice(0, second));
    const unstaged = patchFile(file, text.slice(second));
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
