// Omit entire sensitive lines rather than guessing where a credential ends.
export function startupDetail(raw: string | null | undefined) {
  return (raw ?? "").split(/\r?\n/).slice(0, 10).map(line =>
    /:\/\/|bearer|token|authorization|cookie|password|secret|api[-_ ]?key|pairing link|[\w-]{40,}/i.test(line)
      ? "[redacted]" : line).join("\n").slice(0, 1200);
}

export function startupAdvice(message: string, t: (zh:string, en:string)=>string) {
  if (/credential lock is incomplete/i.test(message))
    return t("DSH 凭据锁尚未写入进程信息。请稍后重试，空锁保留满两分钟后，重试会自动将它移到备份。", "The DSH credential lock has no process ID yet. Retry shortly. Once the lock has been empty for two minutes, retrying moves it aside as a backup.");
  if (/cannot access or move the DSH credential lock/i.test(message))
    return t("无法处理 DSH 凭据锁。请检查 DSH 主目录的读写权限，关闭占用该文件的程序后重试。", "Cannot access the DSH credential lock. Check read and write access to the DSH home directory, close any app using the file, and retry.");
  if (/\.credentials\.yaml\.lock/i.test(message))
    return t("DSH 正在等待凭据锁。请等其他实例完成登录或保存后重试。若仍被占用，请关闭其他 DSH 实例再试。", "DSH is waiting for the credential lock. Retry after other instances finish signing in or saving. If it remains busy, close other DSH instances and retry.");
  if (/--no-open/i.test(message))
    return t("当前 DSH 不支持启动参数 --no-open。请检查 CLI 版本，以及 headless 与 Web 应用插件是否冲突。可先尝试安全模式。", "DSH rejected --no-open. Check the CLI version and look for conflicts between headless and web app plugins. Try safe mode first.");
  if (/already running|in use|lock file|locked|another instance/i.test(message))
    return t("配置可能正被另一个实例使用。请关闭占用它的实例后重试。", "Another instance may be using this profile. Close that instance and retry.");
  if (/timed out.*local launch url/i.test(message))
    return t(
      "本地内核启动超时，请重试。若仍然超时，请运行诊断。",
      "The local runtime took too long to start. Retry, then run diagnostics if it times out again.",
    );
  if (/local launch url/i.test(message))
    return t(
      "未收到本地内核的启动地址，请重试或运行诊断。",
      "The local runtime did not report its address. Retry or run diagnostics.",
    );
  if (/download|timeout|timed out|network|dns|certificate/i.test(message))
    return t("请检查网络和下载源是否可用，然后重试。", "Check your network and access to the download source, then retry.");
  if (/permission denied|access is denied|os error 5/i.test(message))
    return t("请检查内核的执行权限和配置目录的读写权限。", "Check executable permissions and read/write access to the profile directory.");
  if (/launch url|exited early|plugin|bundle|cordis/i.test(message))
    return t("内核未能完成初始化。请尝试安全模式；若能启动，再检查原配置中最近变更的插件。", "The runtime did not finish initializing. Try safe mode. If it starts, check recent plugin changes in your usual profile.");
  return t("请运行诊断，检查本机内核和配置目录，然后重试。", "Run diagnostics to check the local runtime and profile directory, then retry.");
}
