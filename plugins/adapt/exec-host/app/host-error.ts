import type { translator } from "../../../../client/app/pages/layout";
import { describeFailure } from "../../../../client/app/features/ssh-workspace/workbench-state";

export function hostError(
  kind: string | undefined,
  message: string,
  t: ReturnType<typeof translator>,
) {
  if (message.includes("workspace/local-only"))
    return t("请切换到本机连接。", "Switch to the local computer.");
  if (kind === "docker") {
    if (
      /was not found on PATH|spawn .*docker(?:\.exe)? ENOENT|SUBPROCESS_EXECUTABLE_NOT_FOUND/i.test(
        message,
      )
    )
      return t(
        "未找到 Docker 命令，请检查安装和 PATH。",
        "Docker CLI not found. Check the installation and PATH.",
      );
    // Docker for Windows suggests elevation even when its daemon pipe is absent.
    if (
      /system cannot find the file specified|系统找不到指定的文件|no such file or directory|connection refused|is the docker daemon running/i.test(
        message,
      )
    )
      return t(
        "无法连接 Docker 引擎，请确认已启动并检查连接地址。",
        "Cannot reach Docker Engine. Check that it is running and verify the endpoint.",
      );
    if (/access is denied|permission denied|拒绝访问|权限不足|elevated privileges/i.test(message))
      return t(
        "无法访问 Docker 引擎，请检查当前用户的权限。",
        "Access to Docker Engine denied. Check your user permissions.",
      );
    if (message.includes("workspace/container-stopped"))
      return t("容器未运行，请启动后重试。", "Start the container and retry.");
  }
  if (kind === "wsl") {
    if (/MountVhd\/.*ERROR_(FILE|PATH)_NOT_FOUND/i.test(message))
      return t(
        "找不到 WSL 发行版的虚拟磁盘，请检查 ext4.vhdx 路径。",
        "WSL distribution disk not found. Check the ext4.vhdx path.",
      );
    if (/was not found on PATH|SUBPROCESS_EXECUTABLE_NOT_FOUND/i.test(message))
      return t(
        "未找到 WSL，请检查安装和 PATH。",
        "WSL not found. Check the installation and PATH.",
      );
  }
  if (
    (kind === "wsl" || kind === "docker") &&
    /requires Node\.js 24|execvpe?\(node\)|node: not found|"node": executable file not found/i.test(
      message,
    )
  )
    return t(
      "目标环境需要 Node.js 24 或更高版本，请检查安装和 PATH。",
      "Check that Node.js 24 or newer is on the target PATH.",
    );
  return describeFailure(message, t);
}
