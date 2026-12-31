// DS Bot e818174f1, client/agent-cards.js: discovery, CLI metadata and sign-in.
import { cleanup, Clipboard, Image, signal, Text, View } from "nsh";
import { Note } from "../../../../../client/app/pages/layout";
import { Button, colors } from "../../../../../client/components/gallery-ui";
import { agentAvatar } from "../../shared/creation";
import { label, reason, row, type CreationContext } from "./create-ui";
import { localAgents, type Agent, type Agents } from "../selectors/selector-data";

// Strips a repeated CLI name ("codex-cli 0.166.0") and trailing build hash ("(91c3aec)")
// from a `--version` line so it sits cleanly beside the agent's name.
const shortVersion = (version?: string) => {
  if (!version) return "";
  const clean = String(version)
    // oxlint-disable-next-line no-control-regex -- strip ANSI escape sequences from CLI versions
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .trim();
  if (/^(?:error|warn(?:ing)?):/iu.test(clean) || !/\d/.test(clean)) return "";
  return clean
    .replace(/\s*\([^)]*\)\s*$/u, "")
    .replace(/^[a-z][\w-]*\s+(?=v?\d)/iu, "")
    .trim();
};

type Inventory = Pick<CreationContext, "api" | "t" | "disabled"> & {
  route: string;
  use: (route: string) => void;
};

function CliCard(p: Inventory & { agent: Agent }) {
  const { t } = p;
  const logo = () => agentAvatar(p.agent.route)?.image;
  const inUse = () => p.route === p.agent.route;
  const action = () => (inUse() ? t("使用中", "In use") : t("使用", "Use"));
  const status = () => {
    const a = p.agent;
    if (a.signedIn === true) return t("已登录", "Signed in");
    if (a.signedIn === false) return t("未登录", "Not signed in");
    if (a.signIn) return t("登录状态未知", "Sign-in unknown");
    return [a.command, ...(a.args ?? [])].filter(Boolean).join(" ");
  };
  const meta = () => [status(), shortVersion(p.agent.version)].filter(Boolean).join(" · ");
  const copied = signal(""),
    failure = signal("");
  let closed = false,
    timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    closed = true;
    clearTimeout(timer);
  });
  async function copy() {
    const command = p.agent.signIn;
    if (!command) return;
    failure.set("");
    try {
      await Clipboard.writeText(command);
      if (closed) return;
      copied.set(command);
      clearTimeout(timer);
      timer = setTimeout(() => copied.set(""), 1600);
    } catch (e) {
      if (!closed) failure.set(reason(e));
    }
  }
  const badge = { width: 28, height: 28, borderRadius: 8 };
  return (
    <View
      testID={"bot-cli-row-" + p.agent.route}
      style={{
        gap: 4,
        paddingVertical: 5,
        paddingHorizontal: 8,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 12,
      }}
    >
      <View style={{ ...row, flexWrap: "wrap", gap: 4 }}>
        <View
          style={{
            ...row,
            gap: 10,
            flexBasis: 146,
            flexGrow: 1,
            flexShrink: 1,
            minWidth: 0,
            minHeight: 42,
          }}
        >
          <If
            when={!!logo()}
            else={
              <View style={{ ...badge, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ fontSize: 11, color: colors.muted, fontWeight: "600" }}>
                  {(p.agent.name.trim() || "?").slice(0, 2).toUpperCase()}
                </Text>
              </View>
            }
          >
            <Image src={logo()!} style={badge} />
          </If>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              style={{
                color: colors.text,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "500",
                numberOfLines: 1,
              }}
            >
              {p.agent.name}
            </Text>
            <If when={!!meta()}>
              <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 16 }}>{meta()}</Text>
            </If>
          </View>
        </View>
        <View
          style={{
            ...row,
            gap: 4,
            flexWrap: "wrap",
            justifyContent: "flex-end",
            maxWidth: "100%",
            marginLeft: "auto",
          }}
        >
          <If when={p.agent.signedIn === false && !!p.agent.signIn}>
            <Button
              testID={"bot-cli-login-" + p.agent.route}
              size="small"
              variant="ghost"
              accessibilityLabel={p.agent.name + " · " + t("复制登录命令", "Copy sign-in command")}
              label={
                copied() === p.agent.signIn
                  ? t("已复制", "Copied")
                  : t("复制登录命令", "Copy sign-in")
              }
              onPress={() => void copy()}
            />
          </If>
          <Button
            testID={"bot-cli-use-" + p.agent.route}
            size="small"
            variant="secondary"
            disabled={p.disabled || inUse()}
            accessibilityLabel={action() + " " + p.agent.name}
            label={action()}
            onPress={() => p.use(p.agent.route)}
          />
        </View>
      </View>
      <If when={!!failure()}>
        <Note error text={failure()} />
      </If>
    </View>
  );
}

// Inventory rows are descriptive only. Discovery and copying a command never bind a draft.
export function CliList(p: Inventory) {
  const { t } = p;
  const items = signal<Agent[]>([]),
    scanning = signal(false),
    error = signal(""),
    supported = signal(true);
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  async function load(refresh = false) {
    if (scanning()) return;
    scanning.set(true);
    error.set("");
    try {
      const view = await p.api.call<Agents & { available?: boolean }>(
        refresh ? "local-agent-refresh" : "local-agents",
        {},
      );
      if (closed) return;
      supported.set(view.available !== false);
      items.set(supported() ? localAgents(view) : []);
    } catch (e) {
      if (!closed) error.set(reason(e));
    } finally {
      if (!closed) scanning.set(false);
    }
  }
  void load();
  return (
    <View testID="bot-cli-list" style={{ gap: 8 }}>
      <View style={{ ...row, justifyContent: "space-between", gap: 4, flexWrap: "wrap" }}>
        <Text style={label()}>{t("本地 Agent", "Local agent")}</Text>
        <Button
          testID="bot-cli-refresh"
          size="small"
          variant="ghost"
          busy={scanning()}
          label={error() ? t("重试", "Retry") : t("刷新", "Refresh")}
          onPress={() => void load(true)}
        />
      </View>
      <If when={!!error()}>
        <Note error text={error()} />
      </If>
      <If when={!items().length && !error()}>
        <Note
          text={
            scanning()
              ? t("正在查找 Agent CLI…", "Looking for agent CLIs…")
              : supported()
                ? t("未找到 Agent CLI", "No agent CLIs found")
                : t("此 DSH 无法注册本地 Agent", "This DSH cannot register local agent routes.")
          }
        />
      </If>
      <Each of={items()} key={(a) => a.route}>
        {(a) => <CliCard {...p} agent={a()} />}
      </Each>
    </View>
  );
}
