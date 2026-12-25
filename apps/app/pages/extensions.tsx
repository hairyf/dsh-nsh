import { signal, View } from "nsh";
import { Badge, Button, Card, Section, Segmented, Toggle } from "../../../components/gallery-ui/index";
import type { McpDraft, McpField, McpImportResult, McpServer, McpSource } from "../../../shared/contracts/management";
import { bundleSummary, bundleTitle, mcpDraft } from "../../../shared/management";
import { Actions, Entry, Field, Note, Page, type PageProps, Preference, Remove, Save, translator } from "./layout";

export function Plugins(p: PageProps) {
  const s = p.store, m = s.management, t = translator(s);
  const tab = signal("installed"), query = signal(""), detail = signal("");
  const scope = () => tab() === "market" ? "market" : "plugins";
  m.observe(s, scope);
  const lang = () => s.settings().lang;
  const rows = () => (tab() === "market" ? m.market() : m.bundles()).filter(b =>
    [b.name, bundleTitle(b, lang()), bundleSummary(b, lang())].join(" ").toLowerCase().includes(query().trim().toLowerCase()));
  const entries = (name: string) => {
    const bundle = m.bundles().find(b => b.name === name);
    return m.plugins().filter(plugin => bundle?.rows?.some(row => row.entryId === plugin.entryId));
  };
  return <Page id="plugins" compact={p.compact} title={t("插件", "Plugins")} subtitle={s.runtime().profile}
    actions={<Button icon="undo" variant="secondary" label={t("刷新", "Refresh")} onPress={() => m.refresh(scope())} />}>
    <Segmented fill options={[{ value: "installed", label: t("已安装", "Installed") }, { value: "market", label: t("市场", "Market") }]}
      value={tab()} onChange={value => { tab.set(value); detail.set(""); query.set(""); }} />
    <Field hint={t("搜索插件", "Search plugins")} value={query()} change={v => query.set(v)} />
    <Section title={tab() === "installed" ? t("插件包", "Bundles") : t("按需安装", "On demand")} note={String(rows().length)}>
      <If when={m.errors()[scope()]}><Note error text={m.errors()[scope()]!} /></If>
      <If when={!m.errors()[scope()] && !rows().length}><Note text={t("没有匹配的插件。", "No matching plugins.")} /></If>
      <Each of={rows()} key={item => item.name}>{item =>
        <View style={{ gap: 7 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Entry icon="components" title={bundleTitle(item(), lang())} detail={[item().version ?? item().installTarget?.version, bundleSummary(item(), lang())].filter(Boolean).join(" · ")}
                expanded={detail() === item().name} onPress={() => detail.set(detail() === item().name ? "" : item().name)} />
            </View>
            <If when={tab() === "installed" && !item().readOnlyReason}>
              <Toggle label={item().name} value={item().enabled} onChange={enabled => m.pluginChange("plugins/toggleBundle", { name: item().name, enabled })} />
            </If>
          </View>
          <If when={detail() === item().name}>
            <Note text={item().installTarget?.spec ?? item().name} />
            <If when={item().readOnlyReason}><Note text={item().readOnlyReason!} /></If>
            <If when={item().error}><Note error text={[item().error?.code, item().error?.diagnostic].filter(Boolean).join(" · ")} /></If>
            <If when={tab() === "market" && item().installTarget?.spec}>
              <Button label={t("安装", "Install")} onPress={() => m.pluginChange("plugins/install", { spec: item().installTarget!.spec })} />
            </If>
            <If when={tab() === "installed"}>
              <Each of={entries(item().name)} key={row => row.entryId}>{row =>
                <If when={!row().readOnlyReason && !item().readOnlyReason} else={<Note text={`${row().moduleName} · ${row().readOnlyReason ?? item().readOnlyReason}`} />}>
                  <Preference label={[row().moduleName, row().fiberPhase].filter(Boolean).join(" · ")} value={row().enabled}
                    change={enabled => m.pluginChange("plugins/toggle", { id: row().entryId, enabled })} />
                </If>
              }</Each>
              <If when={item().removable && !item().readOnlyReason}>
                <Remove store={s} remove={() => m.pluginChange("plugins/remove", { name: item().name })} />
              </If>
            </If>
          </If>
        </View>
      }</Each>
    </Section>
  </Page>;
}

export function Mcp(p: PageProps) {
  const s = p.store, m = s.management, t = translator(s);
  m.observe(s, () => "mcp");
  const selected = signal<string | null>(null), close = () => selected.set(null);
  const imports = signal<McpSource[] | null>(null), picked = signal<string[]>([]), outcomes = signal<McpImportResult[]>([]);
  const scan = () => { picked.set([]); outcomes.set([]); imports.set(m.scanImports()); };
  const submit = () => {
    const items = (imports() ?? []).flatMap(source => source.servers ?? []).filter(item => picked().includes(item.id));
    const results = m.importServers(items);
    if (results) { outcomes.set(results); picked.set([]); close(); }
  };
  return <Page id="mcp" compact={p.compact} title={t("连接器（MCP）", "Connectors (MCP)")}
    actions={<Actions>
      <Button label={t("刷新", "Refresh")} variant="ghost" icon="undo" onPress={() => { close(); imports.set(null); m.refresh("mcp"); }} />
      <Button label={t("添加", "Add")} disabled={!m.revision()} icon="plus" onPress={() => selected.set("")} />
    </Actions>}>
    <If when={m.errors().mcp}><Note error text={m.errors().mcp!} /></If>
    <If when={selected() === "" && !!m.revision()}><Card title={t("新建服务", "New server")}><McpForm {...p} close={close} /></Card></If>
    <If when={!!m.revision()}>
      <Section title={t("服务", "Servers")} note={String(m.servers().length)}>
        <If when={!m.servers().length}><Note text={t("还没有配置 MCP 服务。", "No MCP servers configured.")} /></If>
        <Each of={m.servers()} key={item => item.id}>{item =>
          <View style={{ gap: 10 }}>
            <Entry icon="link" title={item().name} detail={[item().raw?.transport, item().inherited && t("继承", "Inherited")].filter(Boolean).join(" · ")}
              trailing={<Badge label={item().state} />} expanded={selected() === item().id}
              onPress={() => selected.set(selected() === item().id ? null : item().id)} />
            <If when={selected() === item().id}>
              <If when={item().error}><Note error text={item().error!} /></If>
              <Preference label={t("启用", "Enabled")} value={item().state !== "off"}
                change={enabled => { if (m.toggleServer(item().id, enabled, m.revision()!)) close(); }} />
              <If when={item().raw}><McpForm {...p} initial={item()} close={close} /></If>
              <If when={!item().inherited}><Remove store={s} remove={() => { if (m.deleteServer(item().id, m.revision()!)) close(); }} /></If>
            </If>
          </View>
        }</Each>
      </Section>
      <Card>
        <Entry icon="download" title={t("从其他应用导入", "Import from other apps")} onPress={scan} />
        <If when={imports() !== null}>
          <Each of={imports() ?? []}>{source => <View style={{ gap: 6 }}>
            <Note text={[source().kind, source().path, source().state, source().reason].filter(Boolean).join(" · ")} />
            <Each of={source().servers ?? []} key={item => item.id}>{item => <View style={{ gap: 4 }}>
              <If when={!item().blocked && !outcomes().length} else={<Note text={[item().name, item().blocked?.kind, item().blocked?.detail].filter(Boolean).join(" · ")} />}>
                <Preference label={item().name} value={picked().includes(item().id)} change={on => picked.update(ids => on ? [...ids, item().id] : ids.filter(id => id !== item().id))} />
              </If>
              <Note text={[item().project, item().disabled && t("已禁用", "Disabled"), item().command].filter(Boolean).join(" · ")} />
              <Each of={outcomes().filter(result => result.id === item().id)}>{result => <Note error={result().status === "failed"} text={[result().status, result().message].filter(Boolean).join(" · ")} />}</Each>
            </View>}</Each>
          </View>}</Each>
          <Actions>
            <Button label={t("导入选中项", "Import selected")} disabled={!picked().length} onPress={submit} />
            <Button variant="ghost" label={t("关闭", "Close")} onPress={() => imports.set(null)} />
          </Actions>
        </If>
      </Card>
    </If>
    <If when={!!m.status().length}><Section title={t("运行状态", "Runtime status")}>
      <Each of={m.status()} key={item => item.name}>{item => <View style={{ gap: 6 }}>
        <Note text={[item().name, item().status.state, item().status.reason, item().status.lastError].filter(Boolean).join(" · ")} />
        <If when={item().configured}><Actions><Button variant="secondary" label={t("重启", "Restart")} onPress={() => m.restartServer(item().name)} /></Actions></If>
      </View>}</Each>
    </Section></If>
  </Page>;
}

function McpForm(p: PageProps & { initial?: McpServer; close: () => void }) {
  const t = translator(p.store), m = p.store.management, revision = m.revision()!, initial = p.initial;
  const draft = signal(mcpDraft(initial));
  const patch = (fields: Partial<McpDraft>) => draft.update(old => ({ ...old, ...fields }));
  const stdio = () => draft().transport === "stdio";
  const duplicate = () => m.servers().some(row => row.id !== initial?.id && row.name === draft().name.trim());
  const save = () => {
    if (m.saveServer({ ...draft(), name: draft().name.trim() }, revision, initial?.id)) p.close();
  };
  const fields = () => stdio() ? draft().env : draft().headers;
  const setFields = (rows: McpField[]) => patch(stdio() ? { env: rows } : { headers: rows });
  const setRow = (i: number, changes: Partial<McpField>) => setFields(fields().map((field, index) => i === index ? { ...field, ...changes } : field));
  return <View style={{ gap: 10 }}>
    <Field label={t("名称", "Name")} value={draft().name} change={name => patch({ name })} />
    <If when={duplicate()}><Note error text={t("名称已存在，请选择其他名称。", "Choose a unique server name.")} /></If>
    <Segmented fill options={[{ value: "streamable-http", label: "Streamable HTTP" }, { value: "stdio", label: "stdio" }]}
      value={draft().transport} onChange={v => patch({ transport: v === "stdio" ? "stdio" : "streamable-http" })} />
    <If when={stdio()} else={<View style={{ gap: 8 }}>
      <Field label="URL" value={draft().url} change={url => patch({ url })} />
      <Segmented fill options={[{ value: "none", label: t("无认证", "None") }, { value: "token", label: "Token" }, { value: "oauth", label: "OAuth" }]}
        value={draft().auth} onChange={v => patch({ auth: v === "token" || v === "oauth" ? v : "none" })} />
      <If when={draft().auth === "token"}><Field label="Token" secret hint={draft().tokenRef ? t("留空保留原值", "Leave blank to keep") : undefined} value={draft().token} change={token => patch({ token })} /></If>
      <If when={draft().auth === "oauth"}>
        <Field label="Client ID" value={draft().clientId} change={clientId => patch({ clientId })} />
        <Field label="Scope" value={draft().scope} change={scope => patch({ scope })} />
      </If>
    </View>}>
      <Field label={t("命令", "Command")} value={draft().command} change={command => patch({ command })} />
      <Field label={t("参数，每行一项", "Arguments, one per line")} multiline value={draft().args.join("\n")} change={v => patch({ args: v ? v.split(/\r?\n/) : [] })} />
      <Field label={t("工作目录", "Working directory")} value={draft().cwd} change={cwd => patch({ cwd })} />
    </If>
    <Note text={stdio() ? t("环境变量", "Environment") : t("请求头", "Headers")} />
    <Each of={fields()} key="index">{(field, i) => <View style={{ gap: 6 }}>
      <Field hint={t("键", "Key")} value={field().key} change={key => setRow(i(), { key })} />
      <Field secret={field().secret} hint={field().ref ? t("留空保留原值", "Leave blank to keep") : t("值", "Value")} value={field().value} change={value => setRow(i(), { value })} />
      <Preference label={t("作为密钥存储", "Store as secret")} value={field().secret} change={secret => setRow(i(), { secret, ref: secret ? field().ref : undefined })} />
      <Button variant="ghost" label={t("移除此项", "Remove field")} onPress={() => setFields(fields().filter((_, index) => index !== i()))} />
    </View>}</Each>
    <Button variant="secondary" icon="plus" label={t("添加一项", "Add field")} onPress={() => setFields([...fields(), { key: "", value: "", secret: false }])} />
    <Save store={p.store} valid={!duplicate() && !!draft().name.trim() && !!(stdio() ? draft().command : draft().url).trim()} save={save} cancel={p.close} />
  </View>;
}
