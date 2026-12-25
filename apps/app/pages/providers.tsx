import { signal, View } from "nsh";
import { Badge, Button, Card, Section, Segmented } from "../../../components/gallery-ui/index";
import type { ChannelProtocol, ChannelTestResult, ModelChannel } from "../../../shared/domain-types";
import { Actions, Entry, Field, lines, mutate, Note, Page, type PageProps, Preference, Remove, Save, translator } from "./layout";

export function Providers(p: PageProps) {
  const s = p.store;
  const t = translator(s);
  const selected = signal("");
  const editing = signal(false);
  const test = signal<ChannelTestResult | null>(null);
  const select = (id: string) => { editing.set(false); test.set(null); selected.set(selected() === id ? "" : id); };
  const models = () => s.models().filter(model => !/gemini/i.test(`${model.id} ${model.provider}`));
  return <Page id="providers" compact={p.compact} title={t("模型", "Models")} subtitle={s.settings().defaultModel}
    actions={<Button icon="plus" label={t("添加", "Add")} onPress={() => select("new")} />}>
    <If when={selected() === "new"}><Card title={t("添加渠道", "Add channel")}><ChannelForm {...p} close={() => select("")} /></Card></If>
    <Section title={t("自定义渠道", "Custom channels")} note={String(s.channels().length)}>
      <If when={!s.channels().length}><Note text={t("添加服务地址、协议和 API 密钥以配置渠道。", "Add a service endpoint, protocol and API key to configure a channel.")} /></If>
      <Each of={s.channels()} key={entry => entry.id}>{entry =>
        <View style={{ gap: 10 }}>
          <Entry icon="layers" title={entry().name} detail={[entry().protocol, entry().apiKeyMasked].filter(Boolean).join(" · ")}
            trailing={<Badge label={entry().enabled ? t("启用", "Enabled") : t("停用", "Disabled")} />}
            expanded={selected() === entry().id} onPress={() => select(entry().id)} />
          <If when={selected() === entry().id}>
            <If when={editing()} else={
              <View style={{ gap: 10 }}>
                <Note text={entry().baseUrl} />
                <Actions>
                  <Button label={t("测试连接", "Test connection")} variant="secondary" onPress={() => test.set(s.call<ChannelTestResult>("channels/test", { id: entry().id }))} />
                  <Button label={t("编辑", "Edit")} variant="secondary" onPress={() => editing.set(true)} />
                  <Remove store={s} remove={() => { if (mutate(s, "channels/delete", { id: entry().id })) select(""); }} />
                </Actions>
                <If when={test()}>
                  <Note error={!test()?.ok} text={[test()?.ok ? t("连接成功", "Connected") : test()?.error || t("连接失败", "Connection failed"), `${test()?.latencyMs} ms`, test()?.discoveredModels.join(", ")].filter(Boolean).join(" · ")} />
                </If>
                <If when={entry().enabled && entry().models.length > 0}>
                  <Note text={t("设为默认模型", "Set default model")} />
                  <Actions><Each of={entry().models}>{id =>
                    <Button label={id()} variant="secondary" selected={s.settings().defaultModel === id()} onPress={() => s.updateSettings({ defaultModel: id() })} />
                  }</Each></Actions>
                </If>
              </View>
            }>
              <ChannelForm {...p} initial={entry()} close={() => select("")} />
            </If>
          </If>
        </View>
      }</Each>
    </Section>
    <Section title={t("新会话默认模型", "Default model for new chats")} note={String(models().length)}>
      <Each of={models()} key={m => `${m.provider}:${m.id}`}>{m =>
        <Entry icon="spark" title={m().label} detail={`${m().provider} · ${m().contextWindow} tokens`}
          trailing={<If when={s.settings().defaultModel === m().id}><Badge label={t("默认", "Default")} /></If>}
          onPress={() => s.updateSettings({ defaultModel: m().id })} />
      }</Each>
    </Section>
  </Page>;
}

function ChannelForm(p: PageProps & { initial?: ModelChannel; close: () => void }) {
  const t = translator(p.store);
  const name = signal(p.initial?.name ?? "");
  const endpoint = signal(p.initial?.baseUrl ?? "");
  const protocol = signal<ChannelProtocol>(p.initial?.protocol ?? "openai-chat");
  const key = signal("");
  const models = signal(p.initial?.models.join("\n") ?? "");
  const enabled = signal(p.initial?.enabled ?? true);
  const save = () => {
    if (mutate(p.store, "channels/save", { ...p.initial, name: name().trim(), baseUrl: endpoint().trim(), protocol: protocol(), apiKey: key().trim() || undefined,
      models: lines(models()), enabled: enabled() })) { key.set(""); p.close(); }
  };
  return <View style={{ gap: 10 }}>
    <Field label={t("名称", "Name")} value={name()} change={v => name.set(v)} />
    <Field label="Base URL" value={endpoint()} change={v => endpoint.set(v)} />
    <Segmented fill options={[{ value: "openai-chat", label: "Chat" }, { value: "openai-responses", label: "Responses" }, { value: "anthropic-messages", label: "Messages" }] as const}
      value={protocol()} onChange={value => protocol.set(value)} />
    <Field secret label="API Key" hint={p.initial?.apiKeyMasked ? t("留空保留现有密钥", "Leave blank to keep existing key") : undefined} value={key()} change={v => key.set(v)} />
    <Field label={t("模型 ID，每行一项", "Model IDs, one per line")} multiline value={models()} change={v => models.set(v)} />
    <Preference label={t("启用渠道", "Enable channel")} value={enabled()} change={v => enabled.set(v)} />
    <Save store={p.store} valid={!!name().trim() && !!endpoint().trim()} save={save} cancel={p.close} />
  </View>;
}
