import { drawerCopy } from "./detail-copy";
import { signal, cleanup, Text, View } from "nsh";
import { Note, Entry, Actions, Field } from "../../../../client/app/pages/layout";

import { Button, colors } from "../../../../client/components/gallery-ui";
import type { Usage, Totals, MemoryEntry } from "../api";
import type { ChatProps } from "./contracts";
export function UsagePanel(p: { chat: ChatProps }) {
  const { t, target, api } = p.chat;
  const summary = signal<Usage | undefined>(undefined),
    loading = signal(false);
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  async function load() {
    if (loading()) return;
    loading.set(true);
    try {
      const value = await api.usage(target.id);
      if (!closed) summary.set(value);
    } catch (e) {
      if (!closed) p.chat.report(e);
    } finally {
      if (!closed) loading.set(false);
    }
  }
  void load();
  function totals(label: string, v: Totals) {
    return `${label} · ${v.calls} ${t("次调用", "calls")}\n${t("输入 / 输出", "Input / output")} ${v.input} / ${v.output} · ${t("缓存读 / 写", "Cache read / write")} ${v.cacheRead} / ${v.cacheWrite}`;
  }
  return (
    <View style={{ gap: 6 }}>
      <Button
        variant="secondary"
        label={t("刷新", "Refresh")}
        disabled={loading()}
        onPress={load}
      />
      <If when={loading()}>
        <Note text={t("加载中…", "Loading…")} />
      </If>
      <If when={!!summary()}>
        <Text style={{ color: colors.text }}>
          {summary()
            ? [
                totals(t("24 小时", "24 hours"), summary()!.day),
                totals(t("7 天", "7 days"), summary()!.week),
                totals(t("30 天", "30 days"), summary()!.month),
                ...summary()!.models.map((m) => totals(m.name || m.key, m)),
              ].join("\n\n")
            : ""}
        </Text>
        <If when={!!summary()?.scanning}>
          <Note text={t("仍在统计中", "Still scanning")} />
        </If>
      </If>
    </View>
  );
}

export function MemoryPanel(p: { chat: ChatProps }) {
  const { t, api, target } = p.chat;
  const entries = signal<MemoryEntry[] | undefined>(undefined),
    editing = signal<MemoryEntry | undefined>(undefined),
    text = signal(""),
    busy = signal(false);
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  async function load(save = false) {
    if (busy() || (save && (p.chat.readOnly || !text().trim()))) return;
    busy.set(true);
    try {
      if (save) {
        await api.saveMemory(target, text().trim(), editing());
        if (closed) return;
        edit();
        entries.set(undefined);
      }
      const view = await api.memory(target);
      if (!Array.isArray(view?.entries)) throw Error(t("无法读取记忆", "Invalid memory response"));
      if (!closed) entries.set(view.entries);
    } catch (e) {
      if (!closed) p.chat.report(e);
    } finally {
      if (!closed) busy.set(false);
    }
  }
  void load();
  function edit(entry?: MemoryEntry) {
    editing.set(entry);
    text.set(entry?.text ?? "");
  }
  return (
    <View style={{ gap: 6 }}>
      <Actions end>
        <Button
          variant="secondary"
          size="small"
          icon="reload"
          label={t("刷新", "Refresh")}
          disabled={busy()}
          onPress={() => load()}
        />
      </Actions>
      <If when={busy()}>
        <Note text={t("加载中…", "Loading…")} />
      </If>
      <If when={!!entries()}>
        <If when={!entries()?.length}>
          <Note text={t("暂无记忆", "No memories yet")} />
        </If>
        <Each of={entries() ?? []} key={(e) => e.id ?? JSON.stringify([e.scope, e.topic, e.text])}>
          {(entry) => (
            <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
              <Text style={{ flex: 1, minWidth: 0, color: colors.text, numberOfLines: 2 }}>
                {[entry().scope, entry().topic, entry().text].filter(Boolean).join(" · ")}
              </Text>
              <Button
                variant="ghost"
                size="small"
                label={t("编辑", "Edit")}
                disabled={busy() || p.chat.readOnly}
                onPress={() => edit(entry())}
              />
            </View>
          )}
        </Each>
        <If when={!p.chat.readOnly}>
          <Field
            testID="bot-memory-text"
            multiline
            value={text()}
            change={(value) => text.set(value)}
            label={t("记忆内容", "Memory text")}
          />
          <Actions>
            <Button
              variant="secondary"
              testID="bot-memory-save"
              label={editing() ? t("保存修改", "Save changes") : t("添加记忆", "Add memory")}
              disabled={busy() || !text().trim()}
              onPress={() => load(true)}
            />
            <If when={!!editing()}>
              <Button
                variant="secondary"
                label={t("取消", "Cancel")}
                disabled={busy()}
                onPress={() => edit()}
              />
            </If>
          </Actions>
        </If>
      </If>
    </View>
  );
}

// memory-panel.js: the drawer displays a count, not the complete editable list.
export function MemoryRow(p: { chat: ChatProps; open: () => void }) {
  const { api, t, target } = p.chat;
  const count = signal<number | null>(null),
    error = signal(false);
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  void api
    .memory(target)
    .then((view) => {
      if (!closed) count.set(view.entries.length);
    })
    .catch(() => {
      if (!closed) error.set(true);
    });
  const copy = drawerCopy(t);
  const label = () => {
    if (error()) return t("无法读取记忆", "Cannot load memories");
    const n = count();
    return n === null
      ? copy("Loading…")
      : n === 0
        ? copy("Nothing saved yet")
        : n === 1
          ? copy("1 entry")
          : copy("{count} entries", { count: n });
  };
  return (
    <Entry
      testID="bot-memory"
      icon="layers"
      title={t("记忆", "Memory")}
      detail={label()}
      onPress={p.open}
    />
  );
}
