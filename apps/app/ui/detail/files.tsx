import { computed, effect, linkedSignal, List, Scroll, signal, Text, View, type ScrollRef } from "nsh";
import { Input } from "nsh/base";
import { alpha, Button, colors, fieldText, Icon, Press, RoundButton } from "../../../../components/gallery-ui";
import type { FileEntry } from "../../../../shared/domain-types";
import { body, card, Empty, Group, note, row, type DetailData } from "./parts";

const counts = (a: number, d: number) => `+${a}  −${d}`;

export function PathChip(p: { root: string; path: () => string; navigate: (path: string) => void }) {
  const parts = computed(() => [p.root, ...p.path().split("/").filter(Boolean)]);
  const hover = linkedSignal(() => { p.path(); return -1; });
  let scroll: ScrollRef | undefined;
  return <View testID="detail-file-path" style={{ alignSelf: "flex-start", maxWidth: "100%", borderRadius: 8,
    backgroundColor: alpha(colors.text, .075), overflow: "hidden", height: 34 }}>
    <Scroll horizontal ref={scroll} scrollbar={false} style={{ flexGrow: 0, maxWidth: "100%" }}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 8 }}
        onLayout={() => scroll?.scrollToEnd({ animated: false })}>
      <Each of={parts()} key="index">{(name, index) => <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 0 }}>
        <If when={index() > 0}><Text style={{ ...note(), color: colors.faint }}>/</Text></If>
        <View testID={`detail-crumb-${index()}`} role="button" accessibilityLabel={name()}
          onMouseEnter={() => hover.set(index())} onMouseLeave={() => hover.set(-1)}
          onPress={() => p.navigate(parts().slice(1, index() + 1).join("/"))}
          style={{ height: 34, paddingHorizontal: 6, justifyContent: "center", cursor: "pointer" }}
          focusVisibleStyle={{ backgroundColor: alpha(colors.text, .1), borderRadius: 4 }} activeStyle={{ opacity: .65 }}>
          <Text style={{ ...note(), numberOfLines: 1, fontWeight: "600", color: colors.text,
            opacity: hover() === index() ? 1 : index() === parts().length - 1 ? .86 : .62,
            transitionProperty: "opacity", transitionDuration: 150 }}>{name()}</Text>
        </View>
      </View>}</Each>
      </View>
    </Scroll>
  </View>;
}
const size = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1048576).toFixed(1)} MiB`;

export function Changes(p: { model: DetailData }) {
  const { t, store, data } = p.model;
  const files = () => store.transcript().changes;
  const selected = signal("");
  const total = () => counts(files().reduce((n, f) => n + f.additions, 0), files().reduce((n, f) => n + f.deletions, 0));
  const meta = computed(() => {
    const latest = new Map<string, number>();
    for (const turn of data().turns) for (const step of turn.steps) {
      for (const diff of data().tools.get(step.id)?.diff ?? []) if (!latest.has(diff.path)) latest.set(diff.path, turn.turn);
    }
    return latest;
  });
  const subtitle = (path: string) => {
    const turn = meta().get(path);
    return [path.split(/[\\/]/).slice(0,-1).join("/"), turn != null ? t(`第 ${turn} 轮`, `Turn ${turn}`) : ""].filter(Boolean).join(" · ");
  };
  return <If when={files().length} else={<Empty icon="diff" title={t("还没有改动", "No changes yet")}
    hint={t("通过终端命令做出的改动不会显示在这里。", "Changes made by shell commands are not shown here.")} />}>
    <Group title={t(`改动了 ${files().length} 个文件`, `${files().length} files changed`)} trailing={<Text style={note()}>{total()}</Text>}>
      <Each of={files()} key={file => file.path}>{file => <View>
        <Press style={{ ...row, paddingHorizontal: 16, paddingVertical: 13 }} onPress={() => selected.set(selected() === file().path ? "" : file().path)}>
          <Icon name="file" tint={colors.muted} size={19} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ ...body(), numberOfLines: 2 }}>{file().path.split(/[\\/]/).at(-1)}</Text>
            <If when={subtitle(file().path)}><Text style={note()}>{subtitle(file().path)}</Text></If>
          </View>
          <Text style={note()}>{counts(file().additions, file().deletions)}</Text>
          <Icon name={selected() === file().path ? "chevron-down" : "chevron"} size={14} tint={colors.muted} />
        </Press>
        <If when={selected() === file().path}>
          <View style={{ paddingHorizontal: 12, paddingBottom: 14 }}>
            <If when={!file().lines.length}><Text style={note()}>{t("没有可显示的文本差异", "No text diff available")}</Text></If>
            <Each of={file().lines}>{line => <Text style={{ ...note(), userSelect: "text", fontFamily: "monospace", color: colors.text,
              backgroundColor: alpha(colors.text, line().kind === "add" ? .1 : line().kind === "del" ? .05 : 0) }}>
              {`${line().kind === "add" ? "+" : line().kind === "del" ? "−" : " "} ${line().text}`}
            </Text>}</Each>
          </View>
        </If>
      </View>}</Each>
    </Group>
    <Text style={{ ...note(), marginHorizontal: 8 }}>{t("只统计已加载的记录里，写入和编辑工具做的改动", "Only edits from tools in the loaded conversation are included.")}</Text>
  </If>;
}

export function Files(p: { model: DetailData }) {
  const { t, store } = p.model;
  const cwd = computed(() => store.transcript().cwd);
  const path = linkedSignal((): string => { cwd(); return ""; });
  const query = linkedSignal((): string => { cwd(); return ""; });
  const error = signal("");
  const entries = signal<FileEntry[]>([]);
  const pending = linkedSignal((): boolean => { cwd(); path(); query(); return true; });
  const preview = linkedSignal((): {path: string; content: string} | null => { cwd(); return null; });
  const searching = () => !!query().trim();
  const refresh = () => {
    if (!cwd()) return;
    const result = searching() ? store.call<FileEntry[]>("files/search", { cwd: cwd(), query: query().trim() })
      : store.call<FileEntry[]>("files/list", { cwd: cwd(), path: path() });
    entries.set(result ?? []);
    error.set(result ? "" : store.notice()?.detail || t("读取失败", "Read failed"));
    pending.set(false);
  };
  const navigate = (folder: string) => {
    path.set(folder); query.set(""); preview.set(null); error.set("");
  };
  effect(() => {
    const root = cwd(), search = searching();
    path(); query();
    if (!root) return;
    const timer = setTimeout(refresh, search ? 220 : 0);
    return () => clearTimeout(timer);
  });
  const open = (file: FileEntry) => {
    // Directory rows carry absolute paths; search results are workspace-relative.
    const relative = searching() ? file.path : [path(), file.name].filter(Boolean).join("/");
    if (file.isDir) return navigate(relative);
    const result = store.call<{path: string; content: string}>("files/read", {cwd: cwd(), path: relative});
    if (result) preview.set(result);
    else error.set(store.notice()?.detail || t("读取失败", "Read failed"));
  };
  const folders = () => entries().filter(e => e.isDir).length;
  return <If when={cwd()} else={<Empty icon="folder" title={t("此对话没有工作目录", "No working directory for this conversation")} />}>
    <If when={preview()} else={<>
      <View style={{ ...row, backgroundColor: alpha(colors.text, .065), borderRadius: 12, minHeight: 44, paddingHorizontal: 13 }}>
        <Icon name="search" tint={colors.muted} size={18} />
        <Input value={query()} placeholder={t("搜索文件", "Search files")} accessibilityLabel={t("搜索文件", "Search files")}
          onChange={({value}) => { entries.set([]); error.set(""); query.set(value); }} style={{ ...fieldText({ inWell: true }), flex: 1 }} />
        <If when={query()}><RoundButton label={t("清除搜索", "Clear search")} icon="close" onPress={() => query.set("")} size={24} variant="secondary" /></If>
      </View>
      <PathChip root={t("工作区", "Workspace")} path={path} navigate={navigate} />
      <If when={!pending()}><If when={error()} else={
        <If when={entries().length} else={<Empty icon="folder-open" title={searching() ? t("未找到匹配文件", "No matching files") : t("空目录", "Empty folder")} />}>
          <View style={card()}>
            <List viewport="parent" each={entries()} keyExtractor={e => e.path} estimatedItemSize={56}>
              {file => <Press accessibilityLabel={file().name} style={{ ...row, paddingHorizontal: 16, minHeight: 52, paddingVertical: 10 }} onPress={() => open(file())}>
                <Icon name={file().isDir ? "folder" : "file"} tint={colors.muted} size={20} />
                <View style={{ flex: 1 }}>
                  <Text style={body()}>{file().name}</Text>
                  <If when={searching() || !file().isDir}><Text style={note()}>{searching() ? file().path : size(file().sizeBytes)}</Text></If>
                </View>
                <If when={file().isDir}><Icon name="chevron" tint={colors.muted} size={14} /></If>
              </Press>}
            </List>
          </View>
          <Text style={{ ...note(), marginHorizontal: 8 }}>{t(`${folders()} 个文件夹，${entries().length - folders()} 个文件`, `${folders()} folders, ${entries().length - folders()} files`)}</Text>
        </If>
      }>
        <Text style={{ ...note(), userSelect: "text" }}>{error()}</Text>
        <Button variant="secondary" label={t("重试", "Retry")} onPress={refresh} />
      </If></If>
    </>}>
      <View style={row}>
        <RoundButton icon="back" label={t("返回列表", "Back to files")} variant="secondary" onPress={() => preview.set(null)} size={32} />
        <Text style={{ ...body(), flex: 1 }}>{preview()?.path}</Text>
      </View>
      <Text style={{ ...note(), color: colors.text, fontFamily: "monospace", userSelect: "text" }}>{preview()?.content || t("空文件", "Empty file")}</Text>
    </If>
  </If>;
}
