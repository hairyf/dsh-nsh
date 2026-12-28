import { batch, computed, effect, keymap, linkedSignal, openUrl, signal, Text, View } from "nsh";
import { Button, Tab, Tabs } from "nsh/base";
import { PreferenceCheckbox } from "./preference-checkbox";
import type { DshStore } from "../../shared/app-store";
import type { AccountSnapshot, AccountView } from "../../shared/contracts/account";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { localized } from "../utils/locale";

const label = "font-mono text-xs text-foreground";
const dim = "font-mono text-xs text-muted-foreground";
const active = "font-mono text-xs font-bold text-background bg-foreground";
const line = { numberOfLines: 1, lineHeight: CELL_HEIGHT };
type Choice = { id: string; title: string; value?: string | boolean; run: () => void };

// The local host owns OAuth, including callbacks and all credentials. Observe
// its in-memory projection and only open attempts started from this wizard.
function accountAccess(store: DshStore) {
  const metadata = () => ({
    locale: store.settings().lang,
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  });
  const host = computed(() =>
    store.runtime().connected && !store.starting()
      ? `${store.runtime().profile}:${store.runtime().dshPid}:${store.runtime().dshUrl}`
      : "",
  );
  const perHost = <T,>(initial: T) =>
    linkedSignal(() => {
      host();
      return initial;
    });
  const state = perHost<AccountView | null>(null);
  const problem = perHost<AccountSnapshot["problem"]>(null);
  const owned = perHost("");
  const browserError = perHost(false);
  const pending = () => ["initializing", "waiting-browser", "exchanging", "committing"].includes(state()?.attempt?.phase ?? "");
  const signedIn = () => state()?.status === "credential-stored";
  let opened = "";
  function browser() {
    const attempt = state()?.attempt;
    if (!attempt || !owned() || attempt.id !== owned() || attempt.phase !== "waiting-browser" || !attempt.authorizeUrl) return;
    if (attempt.expiresAt != null && attempt.expiresAt <= Date.now()) return;
    let url: URL;
    try { url = new URL(attempt.authorizeUrl); }
    catch { browserError.set(true); return; }
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.pathname !== "/dsh/authorize") {
      browserError.set(true); return;
    }
    opened = attempt.id;
    void openUrl(url.href).then(result => result.opened, () => false).then(ok => {
      if (owned() === attempt.id) browserError.set(!ok);
    });
  }
  function accept(view: AccountView) {
    const previous = state();
    problem.set(null);
    state.set(view);
    if (signedIn() && previous?.status === "signed-out") store.readCatalog(true);
    if (!pending() || view.attempt?.id !== owned()) { owned.set(""); browserError.set(false); }
    else if (opened !== owned()) browser();
  }
  function start() {
    if (!host()) return;
    try {
      accept(store.request<AccountView>("account/getState", {}));
      if (signedIn() || pending()) return;
      const next = store.request<AccountView>("account/startSignIn", metadata());
      opened = "";
      owned.set(next.attempt?.id ?? "");
      accept(next);
    } catch { problem.set("disconnected"); }
  }
  function cancel() {
    if (!host() || !owned() || state()?.attempt?.id !== owned()) return;
    try { accept(store.request<AccountView>("account/cancelSignIn", { attemptId: owned() })); }
    catch { problem.set("disconnected"); }
  }
  effect(() => {
    if (!host()) return;
    let subscription: string | undefined;
    let revision = -1;
    function read() {
      try {
        const snap = store.request<AccountSnapshot>("account/watch", { ...metadata(), subscription });
        subscription = snap.subscription;
        if (snap.problem) { problem.set(snap.problem); return; }
        if (snap.state && (revision !== snap.revision || problem())) { revision = snap.revision; accept(snap.state); }
      } catch { problem.set("disconnected"); }
    }
    const first = setTimeout(read, 0);
    const timer = setInterval(read, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      if (subscription) {
        try { store.request("account/unwatch", { subscription }); }
        catch { /* A stopped host has already dropped the subscription. */ }
      }
    };
  });
  return { state, problem, pending, owned, signedIn, start, cancel, browser, browserError };
}

export function Onboarding(props: { store: DshStore; onBack: () => void }) {
  const { store } = props;
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const account = accountAccess(store);
  const step = signal(0);
  const cursor = signal(0);
  const width = signal(80), height = signal(20);
  const steps = () => [t("Account & access", "账号与接入"), t("Appearance", "外观布局"), t("Model", "模型选择"), t("Shortcuts", "快捷键")];
  const stepBar = () => width() >= 76 && height() >= 10;
  const model = () => store.currentModel();
  const retry = () => store.runtime().connected ? store.readCatalog(true) : store.ensureRuntime();
  const go = (i: number) => batch(() => { step.set(Math.max(0, Math.min(3, i))); cursor.set(0); });
  function finish() {
    if (account.owned()) { go(0); return; }
    if (store.updateSettings({ onboardingDone: true })) props.onBack();
  }
  function escape() {
    if (store.notice()) store.notice.set(null);
    else if (account.owned()) account.cancel();
    else props.onBack();
  }
  const status = () => {
    if (!store.runtime().connected) return store.runtime().lastError || t("DSH is not connected.", "尚未连接 DSH。");
    if (account.problem()) return t("Account status unavailable. Try diagnostics.", "无法读取账号状态，请尝试诊断。");
    if (account.signedIn()) return t("DeepSeek credentials stored locally", "本机已保存 DeepSeek 登录凭据");
    if (account.browserError()) return t("Browser did not open. Try again on the host.", "浏览器未能打开，请在主机上重试。");
    if (account.pending()) return t("Waiting for authorization…", "正在等待授权…");
    if (!account.state()) return t("Reading account status…", "正在读取账号状态…");
    const phase = account.state()?.attempt?.phase;
    return phase === "failed" || phase === "expired" ? t("Sign-in failed or expired. Retry.", "登录失败或已过期，请重试。") : t("Not signed in to DeepSeek", "未登录 DeepSeek");
  };
  const summary = () => [status(), t("Changes save immediately.", "更改会立即保存。"),
    store.catalogPending() ? t("Reading model catalog…", "正在读取模型目录…") : !store.models().length
      ? store.catalogErrors()[0] || t("No models returned. Check access or refresh.", "尚无可用模型，请检查接入或刷新。")
      : store.activeSessionId() ? t("Selections apply to the current session.", "选择将应用到当前会话。") : t("Selections apply to this draft.", "选择将应用到当前草稿。"),
    t("Type / for commands. Esc interrupts a running turn in chat.", "输入 / 查看命令。聊天中按 Esc 中断运行中的轮次。")][step()];
  const choices = computed(() => {
    const items: Choice[] = [];
    const add = (id: string, title: string, run: () => void, value?: string | boolean) => items.push({ id, title, run, value });
    const settings = store.settings();
    const toggle = (key: "minimal" | "launchpad" | "smoothStreaming" | "thinkingFold" | "turnUsageRow" | "vimMode" | "foldTerminalCommand" | "jobGroupFold" | "notificationsEnabled", title: string) =>
      add(key, title, () => store.updateSettings({ [key]: !settings[key] }), settings[key]);
    if (step() === 0) {
      if (!store.runtime().connected) add("connect", t("Connect to DSH", "连接 DSH"), retry, store.runtime().phase);
      if (store.runtime().connected && !account.signedIn() && !account.pending() && account.problem() !== "unsupported")
        add("login", t("Sign in via browser", "通过浏览器登录 DeepSeek"), account.start);
      if (account.owned()) {
        if (account.state()?.attempt?.authorizeUrl) add("browser", t("Reopen browser", "重新打开浏览器"), account.browser);
        add("cancel", t("Cancel sign-in", "取消登录"), account.cancel);
      }
      add("doctor", t("DSH diagnostics", "DSH 诊断"), () => store.executeSlashCommand("/doctor"), store.runtime().dshVersion ?? store.runtime().phase);
      add("catalog", t("Refresh model catalog", "刷新模型目录"), retry, String(store.models().length));
    } else if (step() === 1) {
      add("language", t("Language", "语言"), () => store.overlay.set("lang"), settings.lang === "en" ? "English" : "简体中文");
      const modes = ["system", "light", "dark"] as const;
      add("appearance", t("GUI appearance", "图形界面配色"), () => store.updateSettings({ colorScheme: modes[(modes.indexOf(settings.colorScheme) + 1) % modes.length] }),
        [t("System", "跟随系统"), t("Light", "浅色"), t("Dark", "深色")][modes.indexOf(settings.colorScheme)]);
      toggle("launchpad", t("Launchpad", "启动台")); toggle("minimal", t("Minimal interface", "极简界面"));
      toggle("smoothStreaming", t("Smooth streaming", "平滑流式输出")); toggle("thinkingFold", t("Fold reasoning", "折叠思考过程"));
      toggle("turnUsageRow", t("Show usage per turn", "显示每轮用量")); toggle("foldTerminalCommand", t("Fold commands", "折叠终端命令"));
      toggle("jobGroupFold", t("Fold job groups", "折叠后台任务组")); toggle("notificationsEnabled", t("Notifications (preference only)", "通知（仅保存偏好）"));
    } else if (step() === 2) {
      const current = model();
      if (store.models().length) add("model", t("Choose model", "选择模型"), () => store.overlay.set("model"), current ? store.modelKey(current) : t("Not selected", "尚未选择"));
      if (current?.efforts.length) add("effort", t("Reasoning effort", "思考强度"), () => store.overlay.set("effort"), store.activeSessionId() ? store.transcript().effort : settings.defaultEffort);
      add("refresh", t("Refresh available models", "刷新可用模型"), retry, String(store.models().length));
    } else {
      toggle("vimMode", t("Vim editing", "Vim 编辑模式"));
      add("help", t("Keyboard shortcuts", "查看快捷键"), () => store.overlay.set("help"), "/help");
      add("tips", t("Usage tips", "使用技巧"), () => store.overlay.set("tips"), "/tips");
      if (store.models().length) add("model", t("Model picker", "切换模型"), () => store.overlay.set("model"), "/model");
      if (store.activeSessionId() && store.transcript().turns.some(turn => turn.endSeq != null))
        add("rewind", t("Rewind messages and files", "撤回消息与恢复文件"), () => store.overlay.set("rewind"), "/rewind");
    }
    add("next", step() !== 3 ? t("Continue", "下一步") : account.owned() ? t("Check pending authorization", "查看进行中的授权") : t("Finish setup", "完成引导"),
      () => step() === 3 ? finish() : go(step() + 1), "›");
    return items;
  });
  const index = () => Math.min(cursor(), choices().length - 1);
  const capacity = () => Math.max(1, height() - (stepBar() ? 6 : 5));
  const visible = computed(() => {
    const start = Math.max(0, Math.min(choices().length - capacity(), index() - Math.floor(capacity() / 2)));
    return choices().slice(start, start + capacity());
  });
  const move = (delta: number) => cursor.set(Math.max(0, Math.min(choices().length - 1, index() + delta)));
  effect(() => {
    if (store.overlay()) return;
    return keymap.bind({ escape, "ctrl+c": escape, up: () => move(-1), down: () => move(1),
      tab: () => move(1), "shift+tab": () => move(-1), left: () => go(step() - 1), right: () => go(step() + 1),
      home: () => cursor.set(0), end: () => move(choices().length), enter: () => choices()[index()]?.run(),
    }, { when: "always", overFocused: true, forFocus: true });
  });
  return <View testID="tui-onboarding-scene" class="flex-1 bg-background px-2 overflow-hidden" onLayout={({ bounds }) => {
    width.set(Math.floor(bounds.size.width / CELL_WIDTH)); height.set(Math.floor(bounds.size.height / CELL_HEIGHT));
  }}>
    <View class="flex-row justify-between">
      <Text class="font-mono text-xs font-bold text-foreground" style={line}>{`${t("Setup", "初始设置")}  ›  ${steps()[step()]}`}</Text>
      <Text testID="tui-setup-progress" class={dim} style={line}>{`${step() + 1}/4`}</Text>
    </View>
    <If when={stepBar()}><Tabs orientation="horizontal" class="flex-row gap-2">
      <Each of={steps()} key="index">{(name, i) => <Tab focusable={false} selected={step() === i()} onPress={() => go(i())}>
        <Text class={step() === i() ? active : dim} style={line}>{` ${i() + 1} ${name()} `}</Text>
      </Tab>}</Each>
    </Tabs></If>
    <Text class={dim} style={{ numberOfLines: 2, lineHeight: CELL_HEIGHT }}>{summary()}</Text>
    <View class="flex-1 overflow-hidden" onWheel={event => move(Math.sign(event.delta.y))}>
      <Each of={visible()} key={choice => choice.id}>{choice => {
        const focused = () => choices()[index()] === choice();
        const choose = () => { cursor.set(choices().indexOf(choice())); choice().run(); };
        const title = () => `${focused() ? "❯ " : "  "}${choice().title}`;
        return <If when={typeof choice().value === "boolean"} else={
          <Button focusable={false} selected={focused()} testID={`tui-setup-${choice().id}`}
            class={focused() ? "flex-row bg-foreground" : "flex-row"} onPress={choose}>
            <Text class={focused() ? active : label} style={{ ...line, flex: 1, minWidth: 0 }}>{title()}</Text>
            <Text class={focused() ? active : dim} style={{ ...line, maxWidth: "55%" }}>{String(choice().value ?? "")}</Text>
          </Button>
        }>
          <PreferenceCheckbox testID={`tui-setup-${choice().id}`} focused={focused()}
            title={title()} checked={choice().value === true} onChange={choose} />
        </If>;
      }}</Each>
    </View>
    <Text class={dim} style={line}>{t("←→ Step   ↑↓ Move   Enter Select   Esc Exit", "←→ 换步骤   ↑↓ 移动   回车选择   Esc 退出")}</Text>
  </View>;
}
