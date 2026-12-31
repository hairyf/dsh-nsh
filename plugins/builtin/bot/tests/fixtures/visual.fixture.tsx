import { host, mount, signal, windowSize } from "nsh";
import { compactWindow } from "../../../../../client/app/utils/geometry";
import { clock as avatarClock } from "../../app/avatar-motion/host";
import type { DshStore } from "../../../../../client/shared/app-store";
import type { Worker } from "../../shared/worker";
import { FixtureRoot } from "./settings-fixture";

// Only the Host is simulated. The normal roster, transcript and dialogs own all navigation.
const epoch = new Date(2026, 11, 24, 14, 17).getTime();
const model = 'deepseek/deepseek-v4-pro';
const bots = [
  ['chief', 'Chief', 'Chief of Staff', 'blue', 'star'],
  ['helper', '小助', '日常事务与本地开发助手', 'green', 'sprout'],
  ['analysis', '小析', 'Analysis', 'orange', 'star'],
  ['whale', 'Whale Chan', '杂活、文档、脚本自动化', 'violet', 'octopus'],
  ['mesh', 'Mesh', 'Engineering delivery', 'blue', 'star'],
  ['cat', '哈吉米', '侧边对话', 'orange', 'bear'],
].map(([id, name, role, color, shape], i) => ({
  id, name, role, color, avatar: { shape }, model, sessionId: `session-${id}`,
  workDir: '/work/team', main: i === 0, lastAt: epoch - (i === 5 ? 1 : 20 + i) * 60000,
  preview: id === 'cat' ? "Hey! What's up? How can I help?" : role,
}));
const rooms = [
  ['release', '掌管发版的神', 'Chief：2026-12-24（周四）每日自动检查'],
  ['tauri', 'DSH Tauri', 'Chief：已修复并推送到 `deepseek-harness`。'],
  ['tailwind', 'DSH Tailwind', 'Chief：三件事都已完成：'],
  ['supermesh', 'DSH Supermesh', 'Chief：已按你的四点更新并覆盖 #26。'],
  ['team', 'You, 小助, Chief', '小助：你好，我是小助，这份记录刚建立。'],
  ['sidebar', 'DSH Better Sidebar', 'Chief：已用本地 `gh` 提交变更。'],
  ['empire', '毛帝国', 'Chief：哈喽 Mesh，最近主要在收尾。'],
  ['plugins', 'Other Plugins', 'Chief：上次的补丁被覆盖了。'],
  ['mine', "Hairy’s Plugins", 'Chief：三内核支持并发。'],
].map(([id, name, preview], i) => ({
  id, name, preview, sessionId: `room-${id}`, members: ['chief', 'helper', 'mesh'],
  admin: 'chief', mode: 'admin', named: true, notice: '提交前请确认测试结果。', lastAt: epoch - (i + 2) * 60000,
}));
const reasoning = {
  defaultEffort: 'medium',
  efforts: [{ id: 'low', name: '低' }, { id: 'medium', name: '中' }, { id: 'high', name: '高' }],
};
const team = {
  releaseNotes: { current: host.params.workers ? "0.5.0-alpha.5" : "0.5.0-alpha.1" },
  codeModeAvailable: host.params.codeMode !== false,
  bots, rooms, mainBotId: 'chief', mainBotIds: ['chief'],
  models: [{ name: 'DeepSeek V4 Pro', ref: model, reasoning },
    { name: 'DeepSeek V4 Flash', ref: 'deepseek/deepseek-v4-flash', reasoning }],
  defaultModel: model, prefs: { defaultBotModel: model, learning: true },
  permissions: { defaultPreset: 'workspace-write', options: [{ value: 'read-only', name: '只读' }, { value: 'workspace-write', name: '工作区写入' }] },
  inbox: { items: [] }, work: { approvals: [] }, questions: {},
};
const longReply = [
  '我先核对了本地 DS Bot 的接入方式，再对照当前项目的配置和运行记录。',
  '**先给结论：** 这次问题出在配置读取顺序，和项目本身的权限无关。',
  '### 复核结果',
  '- **进程和协议**：命令行客户端通过 `acp` 协议启动，团队工具使用标准 MCP 挂载。\n- **会话与额度**：不同设备分别保留上下文，切换界面不会中断另一边的任务。\n- **日志与预览**：长文本按段落折行，代码、列表和引用各自保留格式。',
  '> 此次仅做只读检查，没有修改你的工作区。',
  '### 下一步',
  '1. 记录窗口宽度和当前主题。\n2. 对比桌面版和移动版的侧边栏、消息内容以及右侧详情。\n3. 返回会话，确认草稿仍在。',
  '如果需要，我可以让小助继续核对具体的文件与版本。',
].join('\n\n');
const reply = (text: string, name = 'Chief', botId = 'chief') => ({ kind: 'bot', text, name, botId });
const ask = (text: string) => ({ kind: 'user', text });
const transcript = (id: string) => {
  if (id === "chief" && host.params.workerCards)
    return [
      { ...ask("[Live voice · 10:00]\n检查报告"), turn: 1 },
      { ...reply("已检查"), turn: 1 },
    ];
  if (id === "cat") return [ask("接入命令行工具需要注意什么？"), reply(longReply, "哈吉米", id)];
  if (id === "writer")
    return [ask("请整理项目说明。"), reply("文档目录已经整理完毕。", "DSH Agent", id)];
  if (rooms.some((room) => room.id === id))
    return [
      ask("帮我核对一下这次更新的进度。"),
      reply("已完成新旧样本的回归检查，原始文件保持不变。", "小助", "helper"),
      reply("测试覆盖了未压缩与压缩样本、普通 bundle 和幂等验证。", "Mesh", "mesh"),
      { kind: "divider" },
      reply("已确认两处变更。\n\n- `scripts/core-patches.test.mjs`\n- `patches/client.mjs`"),
    ];
  return [
    ask('请核对消息来源和侧边栏设置。'),
    reply('现有日志里没有保留原始事件。需要先确认 `mentions` 和 `botAppId`，再判断消息是否正确匹配。'),
    { kind: 'divider' },
    reply('我先查这条旁听提案在 Supermesh 里的记录和 `invalid_reference` 的来源，再判断该建单还是直接回复。'),
    reply('查了 **dsh-better-sidebar** 的代码和更新说明：创建后台任务时自动打开任务管理，由「有新后台任务时自动激活任务管理页」设置项触发，位置在「设置 → 侧边栏 → 通用」。'),
    reply('建议先只关闭该选项，复现一次后再决定是否回退版本。'),
  ];
};

if (host.params.staticAvatars === true) avatarClock.setPrefs({ motion: "lively", effects: "off" });

mount(() => {
  const notification = signal<string[] | undefined>(windowSize().width >= 640 ? ['bot', 'chief'] : undefined);
  const agent = { id: 'writer', name: 'DSH Agent', sessions: ['session-writer'], createdAt: epoch };
  let added = false, revision = 8, rejectSideOnce = true;
  const roster = bots.map(bot => ({ ...bot, effort: 'high', permission: 'workspace-write',
    instructions: '协调团队分工，汇总回归检查结果。' }));
  const groups = rooms.map(room => ({ ...room }));
  const prefs = { ...team.prefs };
  const profiles: { id: string; name: string; model: string }[] = [];
  const oldInspections: (() => void)[] = [];
  const workers: Worker[] = [];
  let failedAnswer = "";
  if (host.params.workerCards) {
    const task = {
      botId: "chief",
      model,
      revision: 2,
      updatedAt: epoch,
      workDir: "/work/team",
      parentSessionId: "session-chief",
      parentTurn: 1,
      look: { shape: "star", color: "blue" },
    };
    workers.push(
      {
        ...task,
        id: "review",
        title: "核对",
        status: "completed",
        delivery: "direct",
        report: { summary: "核对完成", artifacts: "report.md", verification: "OK" },
      },
      {
        ...task,
        id: "plan",
        title: "计划",
        status: "needs_input",
        report: { summary: "哪一天？" },
      },
    );
    Object.assign(roster[0], { workers });
  }
  if (host.params.workers) Object.assign(prefs, { workerConfig: { profiles }, restHours: 12 });
  if (host.params.router) Object.assign(roster[0], { workMode: "router" });
  const inbox = {
    items: host.params.inbox
      ? [
          {
            id: "secret:rotate",
            ref: "rotate",
            kind: "secret",
            group: "decide",
            botId: "chief",
            text: "KEY",
            need: "replace",
          },
          {
            id: "event-alert:watch",
            ref: "watch",
            botId: "chief",
            kind: "event-alert",
            group: "fix",
            text: "Watch paused",
            at: 123,
          },
        ]
      : [],
  };
  const sideChats: Record<string, { id: string; createdAt: number;
    entries: { id: string; question: string; answer: string; status: string }[] }[]> = {
    chief: [{ id: 'side-chief', createdAt: epoch, entries: [{ id: 'q1', question: '对照进展',
      answer: '已完成样本检查。', status: 'answered' }] }],
  };
  const memories = new Map<string, { scope: string; topic: null; text: string }[]>();
  const scope = host.params.localTools ? '["local",null,"nsh"]' : "visual-zh";
  let terminalOpen = false;
  let childStopped = false;
  let chatStopped = false;
  const store = {
    deviceScope: () => scope,
    overlay: () => null,
    shells: signal(["pwsh"]),
    preferredShell: () => "pwsh",
    call(method: string, args: any) {
      if (
        method === "terminal/create" &&
        args.cwd === "/work/team" &&
        args.owner === "plugin:ds-bot" &&
        !terminalOpen
      ) {
        terminalOpen = true;
        return { ...args, id: "shell", title: "Bot shell", cols: 80, rows: 24, running: true };
      }
      if (args.id !== "shell" || !terminalOpen) throw Error(method);
      if (method === "terminal/close") terminalOpen = false;
      if (method === "terminal/read")
        return { offset: 0, running: true, title: "Bot shell", data: "" };
      return { ok: true };
    },
    runtime: () => ({ connected: true, dshPid: 1 }),
    workspaces: () => [],
    sessions: () => [],
    activeSessionId: () => null,
    settings: () => ({ lang: 'zh-CN', shortcuts: {} }),
    showNotice: (title: string, detail: string) => console.error(title, detail),
    requestAsync: async (method: string, request: any) => {
      if (host.params.localTools && request.cwd === "/work/team") {
        if (method === "files/list")
          return [
            { name: "hello.md", isDir: false, path: "/work/team/hello.md", sizeBytes: 12 },
            { name: "sample.txt", isDir: false, path: "/work/team/sample.txt", sizeBytes: 3200 },
          ];
        if (method === "files/preview" && request.path === "sample.txt")
          return { name: "sample.txt", kind: "text", content: "Bot file sample\n".repeat(200) };
        if (
          method === "files/preview" &&
          request.sessionId === "session-chief" &&
          request.path === "hello.md"
        )
          return { name: "hello.md", kind: "markdown", content: "Bot document" };
      }
      if (
        method === "files/preview" &&
        host.params.workerCards &&
        request.path === "report.md" &&
        request.sessionId === "session-chief" &&
        request.cwd === "/work/team"
      ) {
        return { name: "report.md", kind: "markdown", content: "Worker artifact contents" };
      }
      if (method === 'dsh/rpc' && request.method === 'session/projections') {
        const session = request.args.request.sessionId;
        const turnOutline = session === 'session-cat'
          ? [{ turn: 1, prompt: '接入命令行工具需要注意什么？', response: longReply, responseSeq: 1 }]
          : [];
        return { values: { turnOutline } };
      }
      const { path, body } = request;
      if (host.params.browserTask && body?.sessionId === "session-chief") {
        if (path === "/api/browser-agent/next") {
          if (!body.peek) return { task: null };
          const activity = { id: "step", childId: "browser-child", intention: "检查网页" };
          return { activity: childStopped && chatStopped ? null : activity };
        }
        if (path === "/api/browser-agent/stop") {
          childStopped = body.childId === "browser-child";
          return { accepted: childStopped };
        }
      }
      if (method !== 'dsh/http' || path !== '/api/bot') throw Error('Unexpected bridge request');
      const { endpoint, payload } = body;
      const ok = (value: unknown) => ({ ok: true, value });
      if (host.params.browserTask && endpoint === "stop-chat") {
        chatStopped = payload.botId === "chief";
        return ok(chatStopped);
      }
      const changed = (value: unknown = true) => { revision++; return ok(value); };
      if (endpoint === "state")
        return ok(
          JSON.parse(
            JSON.stringify({
              ...team,
              readOnly: host.params.readOnly,
              revision,
              prefs,
              inbox,
              bots: roster,
              rooms: groups,
              sideChats,
              agents: added ? [agent] : [],
              mainBotIds: roster.filter((b) => b.main).map((b) => b.id),
              mainBotId: roster.find((b) => b.main)?.id,
            }),
          ),
        );
      if (endpoint === 'efforts') return ok(team.models.find(m => m.ref === payload.ref)?.reasoning ?? null);
      if (endpoint === "dismiss-event-alert") {
        inbox.items = inbox.items.filter(
          (item) => item.ref !== payload.ref || item.at !== payload.at,
        );
        return changed();
      }
      if (endpoint === 'models') return ok(team.models);
      if (endpoint === 'local-agents') return ok({ detected: [], profiles: [], custom: [] });
      if (endpoint === "set-prefs" && payload.workerChange) {
        const { add, edit, remove, model, effort } = payload.workerChange;
        if (add) profiles.push(add);
        if (edit)
          profiles.splice(
            profiles.findIndex((profile) => profile.id === edit.id),
            1,
            edit,
          );
        if (remove)
          profiles.splice(
            profiles.findIndex((profile) => profile.id === remove),
            1,
          );
        if (model)
          Object.assign(prefs, {
            workerConfig: { profiles, defaultModel: model, defaultEffort: effort },
          });
        return changed(prefs);
      }
      if (endpoint === "set-all-work-mode" && payload.changeWorkMode) {
        for (const bot of roster) Object.assign(bot, { workMode: payload.workMode });
        return changed({ switched: roster, skipped: [] });
      }
      if (endpoint === "worker-start" && payload.requestId) {
        if (host.params.delayedStart) await new Promise((resolve) => setTimeout(resolve, 2000));
        const worker = {
          id: "ws_test",
          botId: payload.botId,
          title: payload.goal,
          model,
          status: "running",
          revision: 1,
          updatedAt: revision,
        };
        workers.push(worker);
        Object.assign(
          roster.find((bot) => bot.id === payload.botId)!,
          { workers },
        );
        return changed(worker);
      }
      if (endpoint === "worker-page") return ok(workers);
      if (endpoint === "worker-send" && host.params.workerCards) {
        if (
          payload.workerId !== "plan" ||
          payload.botId !== "chief" ||
          payload.revision !== 2 ||
          !payload.requestId ||
          payload.message !== "Friday"
        )
          throw Error("Wrong Worker answer");
        if (!failedAnswer) {
          failedAnswer = payload.requestId;
          return { ok: false, error: { message: "Worker offline" } };
        }
        if (failedAnswer !== payload.requestId) throw Error("Lost retry id");
        Object.assign(workers[1], { status: "running", report: undefined, revision: 3 });
        return changed();
      }
      if (endpoint === "worker-inspect") {
        if (host.params.workerCards)
          return ok([
            { role: "request", text: "Request " + payload.workerId },
            ...[1, 2, 3, 4].map((n) => ({ role: "tool", ok: n !== 3, text: "Operation " + n })),
          ]);
        if (host.params.delayedInspection && workers[0].status === "running") {
          await new Promise<void>((resolve) => {
            oldInspections.push(resolve);
          });
          return ok([{ role: "request", text: "Stale step" }]);
        }
        for (const release of oldInspections.splice(0)) setTimeout(release, 60);
        return ok([{ role: "request", text: "Latest step" }]);
      }
      if (endpoint === "worker-stop" && payload.revision === workers[0].revision) {
        Object.assign(workers[0], { status: "stopped", revision: 2, updatedAt: revision });
        return changed(true);
      }
      if (endpoint === 'set-prefs') return changed({ ...Object.assign(prefs, payload) });
      if (['update-bot', 'update-room', 'set-main', 'set-flags'].includes(endpoint)) {
        if (payload.workMode && !payload.changeWorkMode)
          throw Error("Confirm the work mode change");
        const target = [...roster, ...groups].find(item => item.id === payload.id);
        if (!target) throw Error('Unknown conversation');
        Object.assign(target, payload);
        return changed();
      }
      if (endpoint === 'create-bot') {
        if (!payload.name?.trim()) throw Error('Missing Bot name');
        const id = `new-${revision}`;
        const created = { role: '', instructions: '', effort: 'medium', model,
          permission: 'workspace-write', workDir: '/work/team', ...payload,
          id, sessionId: `session-${id}`, main: false, lastAt: epoch + revision };
        roster.push(created);
        return changed(created);
      }
      if (endpoint === 'duplicate-bot') {
        const source = roster.find(b => b.id === payload.id);
        if (!source) throw Error('Unknown Bot');
        const id = `copy-${revision}`;
        const copy = { ...source, id, sessionId: `session-${id}`, main: false, name: source.name + ' 副本' };
        roster.push(copy);
        return changed(copy);
      }
      if (endpoint === 'delete-bot' || endpoint === 'delete-room') {
        const list = endpoint === 'delete-bot' ? roster : groups;
        const index = list.findIndex(item => item.id === payload.id);
        if (index < 0) throw Error('Unknown conversation');
        list.splice(index, 1);
        return changed();
      }
      if (endpoint === 'side-new') {
        const chatId = `side-${revision}`;
        (sideChats[payload.sessionId] ??= []).push({ id: chatId, createdAt: epoch + revision, entries: [] });
        return changed({ chatId });
      }
      if (endpoint === 'side-ask' || endpoint === 'side-close' || endpoint === 'side-cancel') {
        const chats = Object.values(sideChats).find(list => list.some(chat => chat.id === payload.chatId));
        const chat = chats?.find(chat => chat.id === payload.chatId);
        if (!chat || !chats) throw Error('Unknown side chat');
        if (endpoint === 'side-close') chats.splice(chats.indexOf(chat), 1);
        else if (endpoint === 'side-cancel') {
          const entry = chat.entries.find(q => q.id === payload.entryId && q.status === 'answering');
          if (!entry) throw Error('No answer in progress');
          entry.status = 'cancelled';
        } else if (payload.text.endsWith('失败后重试') && rejectSideOnce) {
          rejectSideOnce = false;
          return { ok: false, error: { message: '侧聊暂时离线' } };
        } else if (payload.text === '等待回答') {
          chat.entries.push({ id: `q-${revision}`, question: payload.text, answer: '', status: 'answering' });
        } else chat.entries.push({ id: `q-${revision}`, question: payload.text,
          answer: '已核对：' + payload.text, status: 'answered' });
        return changed();
      }
      if (['memory-view', 'memory-add', 'memory-edit'].includes(endpoint)) {
        const key = payload.botId ?? payload.roomId;
        const entries = memories.get(key) ?? [{ scope: 'own', topic: null, text: '提交前运行回归测试。' }];
        memories.set(key, entries);
        if (endpoint === 'memory-view') return ok({ entries: entries.map(entry => ({ ...entry })) });
        if (endpoint === 'memory-add') entries.push({ scope: 'own', topic: null, text: payload.text });
        else {
          const entry = entries.find(item => item.text === payload.text);
          if (!entry) throw Error('Unknown memory');
          entry.text = payload.next;
        }
        return changed();
      }
      if (endpoint === 'add-agent' && !added) {
        added = true;
        return changed(agent);
      }
      if (['chat', 'agent-chat', 'room-chat'].includes(endpoint)) {
        const id = payload.botId ?? payload.agentId ?? payload.roomId;
        const sessionId = endpoint === 'room-chat' ? `room-${id}` : `session-${id}`;
        const identity = endpoint === 'room-chat' ? { roomId: id, speaking: null } : { sessionId };
        const history = id.startsWith('new-') || id.startsWith('copy-') ? [] : transcript(id);
        return ok({ ...identity, running: false, cursor: null, items: history.map((row, seq) => ({
          ...row, sessionId, id: `${id}-${seq}`, seq, time: epoch + seq * 60000,
        })) });
      }
      if (endpoint === 'run-stats') return ok({ sessionStats: { turns: 8, decodeTokens: 240, decodeMs: 3000 },
        tokenUsage: { uncachedInputTokens: 1000, cacheReadTokens: 3000, outputTokens: 240 },
        contextPressure: { projectedTokens: 16000, contextWindow: 64000 } });
      if (endpoint === 'notices') return ok({ boot: 'test', seq: 0, reset: true, notices: [] });
      if (endpoint === 'presets') return ok({ presets: [] });
      if (endpoint === 'schedules') return ok({ available: true, tasks: [] });
      if (endpoint === 'avatar-library') return ok({ items: [], total: 0, next: 0 });
      if (endpoint === "folders") {
        if (host.params.delayedFolders) await new Promise((resolve) => setTimeout(resolve, 1200));
        return ok({ picker: "browse", team: "/work/team" });
      }
      if (endpoint === 'folder-list') return ok({ path: payload.path || '/work/team', entries: !payload.path || payload.path === '/work/team'
        ? [{ name: 'Project', path: '/work/team/Project' }] : [] });
      throw Error(`Unexpected visual fixture request: ${endpoint}`);
    },
  } as unknown as DshStore;
  return (
    <FixtureRoot
      store={store}
      compact={compactWindow()}
      scope={scope}
      notificationPath={notification}
      consumeNotification={() => notification.set(undefined)}
      switchMode={() => {}}
    />
  );
});
