// Adapted from Fei-Craft/DS-Bot a6b1ddc shared/release-notes.json and release-notes.js (Apache-2.0).
import { cleanSemver, compareSemver } from "./announcements";

const releases = [
  {
    version: "0.5.0",
    date: "2026-12-30",
    notes: {
      zh: {
        intro: "全新设置与工作会话、扩展中心升级、代码模式默认开启，更轻更快。",
        items: [
          "新增路由模式与独立工作会话，复杂任务在后台并行执行，主对话随时可聊",
          "设置页顶部支持直接输入想改的内容，默认完整展示，也可切为简洁输入条",
          "代码模式默认开启，复杂多步任务更快更省额度",
          "插件与连接器整合为统一扩展中心，连接引导更顺滑并新增多家内置连接器",
          "新增实时语音对话，外观新增主题强调色，安卓端体验同步升级",
          "新增 DSH 远程中转连接，在「关于」中支持版本回滚与 Alpha 抢先版通道",
          "Bot 可开启主动发现后续任务，需要你拍板时会第一时间提示",
          "MCP 工具改为按需加载，大幅降低日常对话上下文开销",
          "桌面端冷启动、长会话滚动与内存占用全面优化",
          "修复多处任务卡住、图片加载、权限边界与跨平台界面细节问题",
        ],
      },
      en: {
        intro:
          "Redesigned Settings, Worker Sessions, unified Extensions, default-on Code Mode, and faster performance.",
        items: [
          "Router mode and Worker Sessions run independent tasks in parallel while your main chat stays responsive",
          "Type what you want to change at the top of Settings, or switch to the compact Settings bar anytime",
          "Code Mode is now on by default for faster, lower-cost multi-step work",
          "Plugins and Connectors share one searchable Extensions hub with guided setup and new built-in connectors",
          "Added live voice conversations, customizable accent colors in Appearance, and a smoother Android experience",
          "Added DSH Remote relay support, one-click version rollback, and the Alpha preview channel in About",
          "Optional Bot initiative lets Bots spot follow-up work and check in when they need your call",
          "MCP tools now load on demand to keep everyday conversations lighter",
          "Faster desktop startup, smoother long-chat scrolling, and lower memory usage",
          "Fixed stalled foreground tasks, workspace image previews, permission edge cases, and cross-platform polish",
        ],
      },
    },
  },
  {
    version: "0.4.15",
    date: "2026-12-20",
    notes: {
      zh: {
        intro: "飞书支持发文件，多项卡顿、滚动跳动与连接稳定性修复。",
        items: [
          "飞书聊天现在支持直接发送文件附件",
          "手机端支持新建 Bot 对话，安卓支持局域网直连配对",
          "修复长文和大图加载时聊天界面跳动、出现空白间距的问题",
          "修复偶发图片上传卡住、冷启动发送超时与会话打开空白问题",
          "修复侧栏切换偶发错位，优化桌面端文字选中、拖拽与防误触体验",
          "内置浏览器代理连接更稳定，微信网络报错提示更清晰完整",
          "优化记忆去重与资料整理，减少团队记录中的无效干扰信息",
          "预编译桌面端内置 Python 运行环境并加固文件完整性校验",
          "Bot 详情菜单新增开始页入口，支持主 Bot 清理空白侧栏分组",
        ],
      },
      en: {
        intro:
          "Feishu file sending, smoother scrolling, mobile new chats, and key stability fixes.",
        items: [
          "Send file attachments directly in Feishu chats",
          "Start a new chat with a Bot on mobile and pair Android over LAN",
          "Fixed transcript scroll jumps and blank gaps on long Markdown and big images",
          "Fixed stalled image uploads, cold send stalls, and blank session openings",
          "Fixed sidebar layout offset glitches and tightened desktop selection and drag feel",
          "Improved built-in browser proxy stability and preserved clear WeChat network errors",
          "Improved memory deduplication and cleanup to reduce noisy team records",
          "Precompiled the bundled Python runtime on desktop for faster, safer startup",
          "Added a Start page entry in Bot details and empty sidebar section cleanup",
        ],
      },
    },
  },
];

export function releaseFor(version: string) {
  const normalized = cleanSemver(version);
  if (!normalized) return;
  return (
    releases.find((entry) => entry.version === normalized) ??
    releases.find((entry) => entry.version === normalized.split("-")[0])
  );
}

export function shouldShowRelease(current: string, seen: string | null) {
  const note = releaseFor(current);
  const last = cleanSemver(seen);
  if (!note || !last || compareSemver(current, last) <= 0) return false;
  return note.version === current || releaseFor(last) !== note;
}
