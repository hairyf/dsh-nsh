// Adapted from Fei-Craft/DS-Bot 22a99ffa0 shared/release-notes.json and release-notes.js (Apache-2.0).
import { cleanSemver, compareSemver } from "./announcements";

const releases = [
  {
    version: "0.5.0",
    date: "2026-12-31",
    notes: {
      zh: {
        intro: "更简洁、更高效、更具生产力。",
        items: [
          "工作会话　多个任务后台并行，随时继续对话。",
          "全新设置　用自然语言直接修改设置。",
          "扩展中心　统一管理插件与连接器，新增更多内置连接器。",
          "代码模式　默认开启，执行更快，消耗更少。",
          "主动工作　Bot 主动发现并跟进任务，需要决策时及时提醒你。",
          "实时语音　直接开口，与 Bot 实时交谈。",
          "性能优化　启动更快，长对话更流畅，内存与上下文占用更低。",
        ],
        outro: "还有主题强调色、远程中转、版本回滚、Alpha 抢先体验，以及大量细节优化与问题修复。",
      },
      en: {
        intro: "Simpler, faster, and more productive.",
        items: [
          "Worker Sessions — Run multiple tasks in the background while keeping your main chat open.",
          "Redesigned Settings — Change settings directly in natural language.",
          "Extensions Hub — Manage plugins and connectors in one place, with more built-in connectors.",
          "Code Mode — On by default for faster execution and lower usage.",
          "Proactive Work — Bots spot and follow up on tasks, checking in whenever they need your call.",
          "Live Voice — Speak directly to have real-time voice conversations with your Bot.",
          "Performance — Faster startup, smoother long chats, and lower memory and context usage.",
        ],
        outro:
          "Plus theme accent colors, remote relay, version rollback, Alpha preview, and many polish fixes.",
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
