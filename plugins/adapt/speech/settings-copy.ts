// DeepSeek Harness (a27af8b272), client-ui-voice-input and client-ui-read-aloud, MIT.
const copy: Record<string, [string, string]> = {
  "setup.local": [
    "将在运行 DSH 的机器上下载本地模型，无需安装 Python 或编译工具。",
    "Local models will be downloaded to the machine running DSH. No Python or compiler is required.",
  ],
  "setup.disk": ["硬盘空间", "Disk space"],
  "setup.diskValue": [
    "建议预留约 {gb} GB，包含模型、运行时和下载缓存",
    "Allow about {gb} GB for models, runtime, and download caches",
  ],
  "setup.memory": ["运行内存", "Memory"],
  "setup.memoryValue": [
    "模型加载后约 {gb} GB，识别时可能更高",
    "About {gb} GB with the model loaded; recognition may use more",
  ],
  "setup.time": ["首次准备", "First setup"],
  "setup.timeValue": [
    "参考 {min}–{max} 分钟，取决于网络和机器性能",
    "Allow roughly {min}–{max} minutes, depending on the network and machine",
  ],
  "setup.estimateNote": [
    "以上为估算；网络较慢时可能更久。已下载的资源会复用，默认在闲置后释放模型内存。",
    "These are estimates; slow networks may take longer. Downloads are reused; idle models release memory by default.",
  ],
  "step.check": ["检查本地资源", "Check local resources"],
  "step.model": ["准备语音识别模型", "Prepare recognition model"],
  "step.vad": ["准备语音检测模型", "Prepare voice detection model"],
  "step.verify": ["校验模型文件", "Verify model files"],
  "step.load": ["加载 {name}", "Load {name}"],
  "stepStatus.pending": ["未开始", "Not started"],
  "stepStatus.running": ["进行中", "In progress"],
  "stepStatus.complete": ["已完成", "Completed"],
  "stepStatus.failed": ["失败", "Failed"],
  "stepStatus.cancelled": ["已取消", "Cancelled"],
  "short.downloading": ["下载中", "Downloading"],
  "short.failed": ["准备失败", "Setup failed"],
  preparationSteps: ["准备步骤", "Preparation steps"],
  prepare: ["下载并准备", "Download and prepare"],
  retryPrepare: ["重试准备", "Retry preparation"],
  cancelPrepare: ["取消准备", "Cancel preparation"],
  downloadProgress: ["下载进度", "Download progress"],
  downloadBytes: [
    "下载：{completed} / {total} MB，{percent}%",
    "Download: {completed} / {total} MB, {percent}%",
  ],
  downloadUnknown: ["已下载 {completed} MB", "Downloaded {completed} MB"],
  elapsed: ["已等待 {seconds} 秒", "Waiting {seconds} seconds"],
  "download.network": [
    "无法下载 {resource}：连接下载服务失败。",
    "Cannot download {resource}: connection to the download service failed.",
  ],
  "download.dns": [
    "无法下载 {resource}：无法解析下载地址。",
    "Cannot download {resource}: the download address could not be resolved.",
  ],
  "download.timeout": ["下载 {resource} 超时。", "The download of {resource} timed out."],
  "download.certificate": [
    "无法下载 {resource}：安全连接的证书校验失败。",
    "Cannot download {resource}: certificate verification failed.",
  ],
  "download.http": [
    "无法下载 {resource}：下载服务返回 HTTP {status}。",
    "Cannot download {resource}: the download service returned HTTP {status}.",
  ],
  "download.integrity": [
    "{resource} 下载不完整或文件校验失败。",
    "The download of {resource} is incomplete or failed verification.",
  ],
  "download.storage": [
    "无法保存 {resource}：磁盘空间不足或没有写入权限。",
    "Cannot save {resource}: insufficient disk space or write permission.",
  ],
  "download.unknown": ["准备 {resource} 失败。", "Could not prepare {resource}."],
  "downloadAdvice.network": [
    "请检查运行 DSH 的机器能否访问下载来源及其模型下载服务；如需代理，请在该机器上配置后重试。",
    "Check that the machine running DSH can reach the download source and its model download services. Configure a proxy on that machine if needed, then retry.",
  ],
  "downloadAdvice.dns": [
    "请检查运行 DSH 的机器的 DNS 和代理设置，确认可以解析下载来源的域名后重试。",
    "Check DNS and proxy settings on the machine running DSH. Confirm that it can resolve the download source domain, then retry.",
  ],
  "downloadAdvice.timeout": [
    "请检查运行 DSH 的机器的网络或代理连接，稍后重试。已下载并通过校验的文件会保留。",
    "Check the network or proxy connection on the machine running DSH, then retry later. Verified downloaded files are retained.",
  ],
  "downloadAdvice.certificate": [
    "请检查运行 DSH 的机器的系统时间、受信任证书和代理设置后重试。",
    "Check the system clock, trusted certificates and proxy settings on the machine running DSH, then retry.",
  ],
  "downloadAdvice.http": [
    "请确认下载地址可用、代理可正常连接下载服务，或稍后重试。",
    "Confirm that the download address is available and the proxy can reach the download service, or retry later.",
  ],
  "downloadAdvice.integrity": [
    "请重试下载。已完成并通过校验的其他文件会保留。",
    "Retry the download. Other completed and verified files are retained.",
  ],
  "downloadAdvice.storage": [
    "请检查运行 DSH 的机器的剩余磁盘空间，以及模型目录的写入权限后重试。",
    "Check available disk space and write permission for the model directory on the machine running DSH, then retry.",
  ],
  "downloadAdvice.unknown": [
    "请检查运行 DSH 的机器的网络、磁盘空间和模型目录权限后重试。",
    "Check the network, disk space and model directory permissions on the machine running DSH, then retry.",
  ],
  downloadSource: ["下载来源：{source}", "Download source: {source}"],
  sourceChoice: ["模型下载源", "Model download source"],
  sourceAuto: ["自动选择（推荐）", "Automatic (recommended)"],
  sourceHuggingFace: ["Hugging Face", "Hugging Face"],
  sourceMirror: ["HF-Mirror（国内镜像）", "HF-Mirror (China mirror)"],
  sourceAutoHelp: [
    "优先使用响应较快的源，下载失败时自动尝试其他源。",
    "Prefer the first responding source and try another if a download fails.",
  ],
  sourceManualHelp: [
    "仅从所选源下载；已下载并通过校验的文件会复用。",
    "Download only from the selected source. Verified downloaded files are reused.",
  ],
  downloadCode: ["错误码：{code}", "Error code: {code}"],
  reconnecting: ["正在连接语音服务…", "Connecting to speech recognition…"],
  "preparation.unprepared": [
    "首次使用需要下载本地识别模型。",
    "First use downloads the local recognition models.",
  ],
  "preparation.checking": ["正在检查本地资源…", "Checking local resources…"],
  "preparation.loading": ["正在加载 {name}…", "Loading {name}…"],
  "preparation.waking": ["正在唤醒本地语音…", "Waking local speech recognition…"],
  "preparation.ready": ["本地语音已就绪。", "Local speech recognition is ready."],
  "preparation.standby": [
    "本地资源已准备，录音时自动唤醒。",
    "Local resources are prepared. Recording wakes the recognizer.",
  ],
  "preparation.cancelled": [
    "准备已取消，已完成的下载会保留。",
    "Preparation cancelled. Completed downloads are retained.",
  ],
  "preparation.cancelling": ["正在取消准备…", "Cancelling preparation…"],
  cloudReady: ["云端语音识别已就绪。", "Cloud speech recognition is ready."],
  provider: ["识别服务", "Recognition service"],
  language: ["识别语言", "Recognition language"],
  inputDevice: ["输入设备", "Input device"],
  systemMicrophone: ["系统默认", "System default"],
  deviceUnavailable: ["不可用", "Unavailable"],
  auto: ["自动识别", "Detect automatically"],
  zh: ["中文", "Chinese"],
  en: ["英语", "English"],
  yue: ["粤语", "Cantonese"],
  ja: ["日语", "Japanese"],
  es: ["西班牙语", "Spanish"],
  fr: ["法语", "French"],
  de: ["德语", "German"],
  ru: ["俄语", "Russian"],
  pt: ["葡萄牙语", "Portuguese"],
  ko: ["韩语", "Korean"],
  loading: ["正在读取识别服务…", "Loading recognition services…"],
  local: [
    "音频在运行 DSH 的机器上识别。需要下载模型时，请确保该机器能访问所选下载源及其文件服务。如需代理，请在该机器上配置。",
    "Audio is recognized on the machine running DSH. If models need downloading, that machine must be able to reach the selected source and its file services. Configure a proxy on that machine if needed.",
  ],
  cloud: ["音频将发送至所选云端服务。", "Audio will be sent to the selected cloud service."],
  providerAuto: ["自动（推荐）", "Automatic (recommended)"],
  providerCloud: ["{name} 云端识别", "{name} cloud recognition"],
  providerLocal: ["{name} 本地识别", "{name} local recognition"],
  "selection.current": ["当前使用：{name}", "Currently using: {name}"],
  "selection.hostOrder": [
    "自动：按 DSH 配置的顺序选择可用的识别服务。",
    "Automatic uses the available recognition services in the order configured on DSH.",
  ],
  "selection.autoHelp": [
    "自动：已登录 DeepSeek 或配置了 API Key 时使用云端识别，否则使用本地识别",
    "Automatic uses cloud recognition while you are signed in to DeepSeek or have an API key configured, and local recognition otherwise.",
  ],
  "languageFallback.host-local": [
    "本地识别不支持{language}，将自动识别",
    "Local recognition does not support {language}; the language will be detected automatically.",
  ],
  "languageFallback.cloud": [
    "云端识别会自动判断语言",
    "Cloud recognition detects the language automatically.",
  ],
  providerSignIn: ["请在 {name} 中完成认证。", "Sign in to {name} to use this service."],
  "unavailable.sign-in-required": [
    "登录 DeepSeek 账号或配置 API Key 后即可使用，无需下载模型",
    "Sign in to DeepSeek or configure an API key to use it. No model download is needed.",
  ],
  signIn: ["登录 DeepSeek", "Sign in to DeepSeek"],
  cloudBilling: [
    "使用云端识别会产生费用，由 DeepSeek 账号或 API Key 支付。",
    "Cloud recognition is billed to your DeepSeek account or API key.",
  ],
  cloudGuide: ["语音识别指南", "Speech recognition guide"],
  cloudGuideUrl: [
    "https://api-docs.deepseek.com/zh-cn/guides/asr",
    "https://api-docs.deepseek.com/guides/asr",
  ],
  "settings.signInRequired": [
    "登录 DeepSeek 账号或配置 API Key 后，回复下方会显示朗读按钮",
    "Sign in to DeepSeek or configure an API key to show the Read aloud button under replies",
  ],
  "settings.signIn": ["登录 DeepSeek", "Sign in to DeepSeek"],
  "settings.unavailable": [
    "语音合成服务尚未就绪，暂时无法朗读",
    "Speech synthesis is not ready, so replies cannot be read aloud yet",
  ],
  "settings.billing": [
    "朗读使用 DeepSeek 云端语音合成，按提交合成的字符计费，由 DeepSeek 账号或 API Key 支付。回复按段提交，停止朗读后不再提交后面的段落。",
    "Reading aloud uses DeepSeek cloud speech synthesis, billed per submitted character to your DeepSeek account or API key. A reply is submitted one segment at a time, and stopping a reading submits no further segments.",
  ],
  "settings.languages": [
    "朗读支持普通话、粤语、英语、日语、韩语、马来语、阿拉伯语、印尼语、泰语和越南语，按回复的文字自动识别语种。",
    "Reading supports Mandarin, Cantonese, English, Japanese, Korean, Malay, Arabic, Indonesian, Thai, and Vietnamese. The language is detected from the text of the reply.",
  ],
  "settings.guide": ["语音合成指南", "Speech synthesis guide"],
  "settings.guideUrl": [
    "https://api-docs.deepseek.com/zh-cn/guides/tts",
    "https://api-docs.deepseek.com/guides/tts",
  ],
  "settings.voice": ["音色", "Voice"],
  "settings.sample": ["试听", "Listen"],
  "settings.sampleStop": ["停止试听", "Stop"],
  "settings.sampleLanguage": ["zh", "en"],
  "settings.voiceFailed": [
    "音色没有保存，请稍后再试",
    "The voice was not saved. Try again in a moment",
  ],
  "voice.stella": ["海星（女声）", "Stella (female)"],
  "voice.tide": ["暗潮（男声）", "Tide (male)"],
};
export function settingsCopy(zh: () => boolean) {
  return (key: string, args: Record<string, string | number> = {}) => {
    const text = copy[key]?.[zh() ? 0 : 1] ?? key;
    return text.replace(/\{(\w+)\}/g, (_all, k) => String(args[k] ?? ""));
  };
}
