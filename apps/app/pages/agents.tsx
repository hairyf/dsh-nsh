import { type JSX, signal, View } from "nsh";
import { Badge, Button, Card, Section } from "../../../components/gallery-ui/index";
import type { AgentBackendInfo } from "../../../shared/domain-types";
import { Actions, Entry, Field, lines, Note, Page, type PageProps, Remove, Save, translator } from "./layout";

export function Agents(p: PageProps & { diagnostics?: JSX.Element }) {
  const s = p.store;
  const t = translator(s);
  const agents = signal<AgentBackendInfo[]>([]);
  const expanded = signal("");
  const scan = () => {
    const found = s.call<AgentBackendInfo[]>("agents/scan");
    if (found) agents.set(found.filter(a => a.custom || !/gemini/i.test(a.id)));
  };
  scan();
  const live = () => s.sessions().filter(item => !item.archived && item.state !== "idle" && item.state !== "error");
  const toggle = (id: string) => expanded.set(expanded() === id ? "" : id);
  const refresh = () => { expanded.set(""); scan(); };
  const groups = () => [
    { title: t("本机", "This computer"), rows: agents().filter(a => a.kind !== "acp") },
    { title: t("更多 Agent", "More agents"), rows: agents().filter(a => a.kind === "acp") },
  ];
  return <Page id={p.diagnostics ? "settings-system" : "agents"} compact={p.compact} title={p.diagnostics ? t("系统", "System") : "Agent"}>
    {p.diagnostics}
    <View testID="agent-controls" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      <Note text={t(`本机 Agent · ${agents().filter(a => a.installed).length} 个可用`, `Local agents · ${agents().filter(a => a.installed).length} available`)} />
      <Button label={t("重新扫描", "Rescan")} icon="undo" variant="secondary" onPress={refresh} />
    </View>
    <If when={live().length > 0}>
      <Section title={t("正在运行", "Running")} note={String(live().length)}>
        <Each of={live()} key={item => item.id}>{item =>
          <Entry icon="chat" title={item().title} detail={`${item().backend} · ${item().state}`} onPress={() => { s.selectSession(item().id); p.navigate("chats"); }} />
        }</Each>
      </Section>
    </If>
    <Each of={groups()} key={group => group.title}>{group =>
      <If when={group().rows.length > 0}>
        <Card title={group().title} flush>
          <View style={{ padding: 6 }}>
            <Each of={group().rows} key={item => item.id}>{item =>
              <View>
                <Entry title={item().name} icon={item().id === "dsh" ? "spark" : item().custom ? "person" : "code"}
                  detail={[item().version, item().installed ? item().resolvedPath : item().id === "dsh" ? s.runtime().phase : t("未安装", "Not installed")].filter(Boolean).join(" · ")}
                  trailing={<Badge label={item().id === "dsh" && s.runtime().connected ? t("使用中", "In use") : item().kind.toUpperCase()} />}
                  expanded={expanded() === item().id} onPress={() => toggle(item().id)} />
                <If when={expanded() === item().id}><Details {...p} agent={item()} refresh={refresh} /></If>
              </View>
            }</Each>
          </View>
        </Card>
      </If>
    }</Each>
    <Card>
      <Entry icon="plus" title={t("自定义 Agent", "Custom agent")} detail="Agent Client Protocol" expanded={expanded() === "add"} onPress={() => toggle("add")} />
      <If when={expanded() === "add"}><Custom {...p} refresh={refresh} /></If>
    </Card>
  </Page>;
}

function Details(p: PageProps & { agent: AgentBackendInfo; refresh: () => void }) {
  const t = translator(p.store);
  const path = signal("");
  const override = (value: string) => {
    if (p.store.call("agents/setPathOverride", { id: p.agent.id, path: value })) p.refresh();
  };
  return <View style={{ gap: 12, padding: 14 }}>
    <Note text={p.agent.capabilities.join(" · ")} />
    <If when={p.agent.id === "dsh"}>
      <Entry icon="layers" title={t("模型", "Models")} detail={p.store.settings().defaultModel} onPress={() => p.navigate("providers")} />
      <Entry icon="link" title={t("连接器", "Connectors")} detail={t("管理连接的工具", "Manage connected tools")} onPress={() => p.navigate("mcp")} />
    </If>
    <If when={p.agent.id !== "dsh"}>
      <Field label={t("可执行文件路径", "Executable path")} hint={p.agent.resolvedPath ?? p.agent.command} value={path()} change={v => path.set(v)} />
      <Actions>
        <Button label={t("保存路径", "Set path")} disabled={!path().trim()} onPress={() => override(path().trim())} />
        <Button variant="ghost" label={t("自动查找", "Auto detect")} onPress={() => override("")} />
        <If when={p.agent.custom}>
          <Remove store={p.store} remove={() => { if (p.store.call("agents/removeCustomAcp", { id: p.agent.id })) p.refresh(); }} />
        </If>
      </Actions>
    </If>
  </View>;
}

function Custom(p: PageProps & { refresh: () => void }) {
  const t = translator(p.store);
  const name = signal("");
  const command = signal("");
  const args = signal("");
  const save = () => {
    if (p.store.call("agents/addCustomAcp", { name: name().trim(), command: command().trim(), args: lines(args()) })) p.refresh();
  };
  return <View style={{ gap: 10 }}>
    <Field label={t("名称", "Name")} value={name()} change={v => name.set(v)} />
    <Field label={t("命令或可执行文件", "Command or executable")} value={command()} change={v => command.set(v)} />
    <Field label={t("启动参数，每行一项", "Arguments, one per line")} value={args()} change={v => args.set(v)} multiline />
    <Save store={p.store} valid={!!name().trim() && !!command().trim()} save={save} cancel={p.refresh} />
  </View>;
}
