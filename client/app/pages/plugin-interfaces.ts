import type { IconName } from "../../components/gallery-ui";
import type { Bundle } from "../../shared/contracts/management";
import { catalog } from "../../registry/catalog";

// Web registers these settings through plugins.item, not as independently installable packages.
const settingsPages = [
  { id: "subagent", zh: "子智能体", en: "Subagents", icon: "people" },
  { id: "web-search", zh: "网页搜索与获取", en: "Web search and fetch", icon: "globe" },
  { id: "agent-loop", zh: "Agent 循环", en: "Agent loop", icon: "reload" },
  { id: "shell", zh: "终端", en: "Terminal", icon: "terminal" },
] as const;

export function webSettingsPages(bundles: Bundle[]): Bundle[] {
  const web = bundles.find((b) => b.name === "@deepseek-ai/dsh-web-app");
  if (!web?.enabled) return [];
  return settingsPages.flatMap(({ id, zh, en }) => {
    const name = "@deepseek-ai/dsh-client-ui-settings-" + id;
    const row = web.rows?.find((item) => item.moduleName === name);
    if (!row || bundles.some((b) => b.name === name) || catalog.adapted(name)) return [];
    return [
      {
        name,
        meta: { title: { zh, en }, description: row.meta?.description },
        enabled: false,
        installed: true,
        official: true,
        removable: false,
        optional: false,
        version: web.version,
        availability: web.availability,
        rows: [row],
      },
    ];
  });
}

// Only flag confirmed Web UI gaps. Host tools can work without a registered App adapter.
const missing = new Map<string, { icon: IconName; zh: string; en: string }>([
  [
    "@deepseek-ai/dsh-experimental-plugin-market-bundle",
    {
      icon: "puzzle",
      zh: "管理自定义索引、浏览和安装索引中的插件",
      en: "Manage custom indexes and browse or install their plugins",
    },
  ],
  [
    "@deepseek-ai/dsh-experimental-auto-review",
    {
      icon: "check-circle",
      zh: "配置审查规则和查看逐次授权审查结果",
      en: "Configure review rules and inspect individual approval decisions",
    },
  ],
  [
    "@deepseek-ai/dsh-experimental-inspector-profile",
    {
      icon: "diagnostics",
      zh: "查看会话数据诊断、请求记录和界面插槽",
      en: "Inspect session diagnostics, requests and UI slots",
    },
  ],
  [
    "@deepseek-ai/dsh-experimental-terminal-bundle",
    {
      icon: "terminal",
      zh: "在侧栏旁观或接管智能体创建的持久终端",
      en: "Watch or take over persistent agent terminals in the sidebar",
    },
  ],
  [
    "@deepseek-ai/dsh-experimental-cot-translation-bundle",
    {
      icon: "text",
      zh: "选择翻译服务和目标语言，切换思考原文与译文",
      en: "Choose a translation service and language and switch between original and translated reasoning",
    },
  ],
  [
    "@deepseek-ai/dsh-session-auto-resume",
    {
      icon: "play",
      zh: "在恢复卡片中查看和管理上次中断的会话",
      en: "View and manage interrupted sessions in the recovery card",
    },
  ],
  [
    "@deepseek-ai/dsh-experimental-liveshare",
    {
      icon: "share",
      zh: "创建会话分享、管理访问权限和打开分享视图",
      en: "Share sessions, manage access and open the shared view",
    },
  ],
]);

export function missingInterface(name: string) {
  if (catalog.adapted(name)) return;
  const page = settingsPages.find(({ id }) => name === "@deepseek-ai/dsh-client-ui-settings-" + id);
  if (page) return { icon: page.icon, zh: page.zh + "设置", en: page.en + " settings" };
  return missing.get(name);
}
