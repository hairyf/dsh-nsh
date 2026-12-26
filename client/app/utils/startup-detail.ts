// Omit entire sensitive lines rather than guessing where a credential ends.
export function startupDetail(raw: string | null | undefined) {
  return (raw ?? "").split(/\r?\n/).slice(0, 10).map(line =>
    /:\/\/|bearer|token|authorization|cookie|password|secret|api[-_ ]?key|pairing link|[\w-]{40,}/i.test(line)
      ? "[redacted]" : line).join("\n").slice(0, 1200);
}

export function startupAdvice(message: string, remote: boolean, t: (zh:string, en:string)=>string) {
  if (remote) {
    if (/saved device unavailable|unauthorized|revoked|expired|401|403/i.test(message))
      return t("设备记录或授权可能已失效。请返回设备列表，重新配对。", "The device or its authorization may no longer be valid. Return to Devices and pair again.");
    if (/remote dsh not installed/i.test(message))
      return t("远程主机上未检测到 DSH。请先在主机上安装，再重试。", "DSH was not detected on the remote host. Install it there and retry.");
    return t("请确认远程设备在线、连接服务已开启，并检查两端的网络。", "Check that the device is online, its connection service is running and both devices have network access.");
  }
  if (/--no-open/i.test(message))
    return t("当前 DSH 不支持启动参数 --no-open。请检查 CLI 版本，以及 headless 与 Web 应用插件是否冲突。可先尝试安全模式。", "DSH rejected --no-open. Check the CLI version and look for conflicts between headless and web app plugins. Try safe mode first.");
  if (/already running|in use|lock file|locked|another instance/i.test(message))
    return t("配置可能正被另一个实例使用。请关闭占用它的实例后重试。", "Another instance may be using this profile. Close that instance and retry.");
  if (/download|timeout|timed out|network|dns|certificate/i.test(message))
    return t("请检查网络和下载源是否可用，然后重试。", "Check your network and access to the download source, then retry.");
  if (/permission denied|access is denied|os error 5/i.test(message))
    return t("请检查内核的执行权限和配置目录的读写权限。", "Check executable permissions and read/write access to the profile directory.");
  if (/launch url|exited early|plugin|bundle|cordis/i.test(message))
    return t("内核未能完成初始化。请尝试安全模式；若能启动，再检查原配置中最近变更的插件。", "The runtime did not finish initializing. Try safe mode. If it starts, check recent plugin changes in your usual profile.");
  return t("请运行诊断，检查本机内核和配置目录，然后重试。", "Run diagnostics to check the local runtime and profile directory, then retry.");
}
