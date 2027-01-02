import type { Startup } from "./bridge";

type Translate = (zh: string, en: string) => string;
export type StartupProgress = NonNullable<Startup["progress"]> & { elapsedSeconds?: number };

export function timedStep(step?: StartupProgress) {
  switch (step?.stage) {
    case "npm":
    case "npm-source":
    case "npm-download":
    case "npm-resolve":
    case "npm-verify":
      return "npm";
    case "tools-node":
    case "tools-pnpm":
      return step.stage;
    case "metadata":
    case "download":
    case "verify":
    case "extract":
      return "install";
    case "start":
    case "connect":
    case "plugins":
    case "workspace":
    case "sessions":
      return "launch";
  }
}

export function installingTool(step?: StartupProgress) {
  return (
    (step?.stage === "tools-node" || step?.stage === "tools-pnpm") &&
    (step.percent === 100 || step.message === "bundled")
  );
}

// Older runtimes report 65 for the entire npm install. npm has no known total.
export function startupPercent(step?: StartupProgress) {
  if (
    !step ||
    (timedStep(step) && !["download", "tools-node", "tools-pnpm"].includes(step.stage)) ||
    !step.percent ||
    installingTool(step)
  )
    return undefined;
  return step.percent;
}

export function packageProgress(step: StartupProgress | undefined, t: Translate) {
  if (!step || timedStep(step) !== "npm" || step.stage === "npm-verify") return "";
  const count = step.message.match(/· (\d+) packages?$/)?.[1];
  if (!count) return "";
  const packages = count === "1" ? "1 package" : count + " packages";
  if (step.stage === "npm-download")
    return t("已下载 " + count + " 个包", packages + " downloaded");
  if (step.stage === "npm-resolve") return t("已解析 " + count + " 个包", packages + " resolved");
  return t("已处理 " + count + " 个包", packages + " processed");
}

export function startupProgress(step: StartupProgress | undefined, t: Translate, phase?: string) {
  if (!step) {
    if (phase === "detecting") return t("正在检测 DSH…", "Locating DSH…");
    if (phase === "downloading") return t("正在下载 DSH…", "Downloading DSH…");
    return phase ? t("正在启动 DSH…", "Starting DSH…") : "";
  }
  const timed = timedStep(step);
  if (timed) {
    const percent = startupPercent(step);
    const label = stageLabel(step, t);
    const parts = [percent ? percent + "% · " + label : label];
    const packages = packageProgress(step, t);
    if (packages) parts.push(packages);
    const seconds = step.elapsedSeconds;
    if (seconds) parts.push(t(`已用时 ${seconds} 秒`, `${seconds}s elapsed`));
    return parts.join(" · ");
  }
  const percent = startupPercent(step);
  const label = stageLabel(step, t);
  return percent ? `${percent}% · ${label}` : label;
}

export function stageLabel(step: StartupProgress, t: Translate) {
  switch (step.stage) {
    case "detect":
      return t("正在检查运行环境", "Checking runtime environment");
    case "tools":
      return t("正在检查 Node.js、npm 和 pnpm", "Checking Node.js, npm and pnpm");
    case "tools-node":
      if (installingTool(step)) return t("正在安装 Node.js 和 npm", "Installing Node.js and npm");
      return t("正在下载并安装 Node.js 和 npm", "Downloading and installing Node.js and npm");
    case "tools-pnpm":
      if (installingTool(step)) return t("正在安装 pnpm", "Installing pnpm");
      return t("正在下载并安装 pnpm", "Downloading and installing pnpm");
    case "npm-source":
      return t("正在准备 npm 下载源", "Preparing the npm registry");
    case "npm-resolve":
      return t("npm 正在解析依赖", "npm is resolving dependencies");
    case "npm-download":
      return t("正在下载 DSH 依赖", "Downloading DSH dependencies");
    case "npm":
      return t("正在通过 npm 安装 DSH", "Installing DSH via npm");
    case "npm-verify":
      return t("正在校验 DSH 版本", "Verifying DSH version");
    case "fallback":
      return t("正在切换到 npm 安装", "Switching to npm installation");
    case "metadata":
      return t("正在获取 DSH 版本信息", "Fetching DSH version information");
    case "download":
      return t("正在下载 DSH", "Downloading DSH");
    case "verify":
      return t("正在校验 DSH 安装包", "Verifying DSH package");
    case "extract":
      return t("正在解压 DSH", "Extracting DSH");
    case "glibc-download":
      return t("正在下载 glibc 兼容层", "Downloading glibc compatibility layer");
    case "glibc-verify":
      return t("正在校验 glibc 兼容层", "Verifying glibc compatibility layer");
    case "glibc-extract":
      return t("正在解压 glibc 兼容层", "Extracting glibc compatibility layer");
    case "ready":
      return t("DSH 已安装", "DSH installed");
    case "start":
      return t("正在启动 DSH", "Starting DSH");
    case "plugins":
      return t("正在加载 DSH 插件", "Loading DSH plugins");
    case "workspace":
      return t("正在打开工作区", "Opening workspace");
    case "sessions":
      return t("正在恢复会话", "Restoring sessions");
    case "connect":
      return t("正在连接 DSH", "Connecting to DSH");
    default:
      return startupDetail(step.message);
  }
}

// Omit entire sensitive lines rather than guessing where a credential ends.
export function startupDetail(raw: string | null | undefined) {
  return (raw ?? "").split(/\r?\n/).slice(0, 10).map(line =>
    /:\/\/|bearer|token|authorization|cookie|password|secret|api[-_ ]?key|pairing link|[\w-]{40,}/i.test(line)
      ? "[redacted]" : line).join("\n").slice(0, 1200);
}

export function startupAdvice(message: string, t: Translate) {
  if (message.includes("install failed (ENOSPC)"))
    return t("磁盘空间不足，请清理空间后重试。", "Free some disk space, then retry.");
  if (/install failed [(](?:EACCES|EPERM|IO)[)]/.test(message))
    return t(
      "无法写入本机安装目录，请检查权限并关闭占用文件的进程。",
      "Check write permissions and close processes using the installation folder.",
    );
  if (message.includes("install failed (EINTEGRITY)"))
    return t(
      "安装包校验失败，请切换下载源重试。",
      "Package verification failed. Retry with another source.",
    );
  if (/npm install failed [(](?:ETIMEDOUT|ESOCKETTIMEDOUT)[)]/.test(message))
    return t(
      "连接下载源超时，请检查网络或切换下载源重试。",
      "The download timed out. Check the network or retry with a different source.",
    );
  if (/npm install failed [(](?:ETARGET|ENOVERSIONS|E404)[)]/.test(message))
    return t(
      "当前下载源缺少对应版本，请切换下载源重试。",
      "This version is unavailable from the current registry. Retry with another source.",
    );
  if (message.includes("npm install failed (NPM_UNAVAILABLE)"))
    return t(
      "无法启动 npm，请检查 Node.js 环境或切换下载源重试。",
      "Could not start npm. Check Node.js or retry with another source.",
    );
  if (/The local iOS runtime exited/i.test(message))
    return t(
      "本机内核已退出。请重试以重新启动内核，或连接电脑。",
      "The local runtime stopped. Retry to restart it or connect to a computer.",
    );
  if (/Android denied execution of the local runtime/i.test(message))
    return t(
      "Android 已阻止本机运行环境启动。请安装支持本机运行的应用版本，或连接电脑。",
      "Android blocked the local runtime. Install a build that supports running on this phone or connect to a computer.",
    );
  if (/Could not install the Android runtime/i.test(message))
    return t(
      "无法安装运行环境。请检查网络和手机可用存储空间后重试，或连接电脑。",
      "Could not install the runtime. Check your network and free storage, then retry or connect to a computer.",
    );
  if (/Could not set up the bundled (?:Android|iOS) runtime/i.test(message))
    return t(
      "无法准备应用内的运行环境。请检查手机可用存储空间后重试，或连接电脑。",
      "Could not prepare the bundled runtime. Check free storage on your phone and retry, or connect to a computer.",
    );
  if (/npm install timed out/i.test(message))
    return t("npm 安装 DSH 超时。请检查网络和 npm 镜像源，然后重试。", "Installing DSH timed out. Check your network and npm registry, then retry.");
  if (/npm install failed/i.test(message))
    return t(
      "安装失败，请检查网络、代理和下载源后重试。",
      "Installation failed. Check the network, proxy and download source, then retry.",
    );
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
  if (message.includes("(stage: workspace)"))
    return t(
      "打开工作区时启动失败。请检查工作区目录是否可访问，然后重试。",
      "Startup failed while opening the workspace. Check access to the workspace directory and retry.",
    );
  if (message.includes("(stage: sessions)"))
    return t(
      "恢复会话时启动失败。请重试，若仍失败，请运行诊断检查会话存储。",
      "Startup failed while restoring sessions. Retry, then run diagnostics to check session storage if it fails again.",
    );
  if (message.includes("(stage: plugins)"))
    return t(
      "加载插件时启动失败。请尝试安全模式，并检查最近变更的插件。",
      "Startup failed while loading plugins. Try safe mode and check recently changed plugins.",
    );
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
