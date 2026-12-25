import { signal, Text, View } from "nsh";
import { Badge, Button, Card, colors, Section } from "../../../components/gallery-ui/index";
import type { FileEntry } from "../../../shared/domain-types";
import { PathChip } from "../ui/detail/files";
import { Entry, Field, Note, Page, type PageProps, translator } from "./layout";

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1048576).toFixed(1)} MiB`;
}

export function Files(p: PageProps) {
  const s = p.store;
  const t = translator(s);
  const path = signal("");
  const query = signal("");
  const results = signal<FileEntry[] | null>(null);
  const load = (folder: string) => {
    path.set(folder);
    results.set(null);
    query.set("");
    s.filePreview.set(null);
    s.loadWorkspaceFiles(folder);
  };
  load("");
  const search = () => {
    if (!query().trim()) return load(path());
    s.filePreview.set(null);
    results.set(s.call<FileEntry[]>("files/search", { query: query().trim(), cwd: s.transcript().cwd }));
  };
  const entries = () => results() ?? s.filesList();
  const open = (file: FileEntry) => {
    // Directory rows carry absolute host paths; search rows are relative to the workspace.
    const relative = results() ? file.path : [path(), file.name].filter(Boolean).join("/");
    if (file.isDir) load(relative);
    else s.openWorkspaceFile(relative);
  };
  return <Page id="files" compact={p.compact} wide title={t("文件", "Files")} subtitle={s.transcript().cwd ?? undefined}
    actions={<Button label={t("刷新", "Refresh")} variant="secondary" icon="undo" onPress={() => load(path())} />}>
    <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
      <View style={{ flex: 1 }}><Field hint={t("搜索工作区文件", "Search workspace files")} value={query()} change={v => { query.set(v); if (!v.trim()) results.set(null); }} /></View>
      <Button icon="search" label={t("搜索", "Search")} variant="secondary" onPress={search} />
    </View>
    <PathChip root={t("工作区", "Workspace")} path={path} navigate={load} />
    <If when={s.filePreview()} else={
      <Section title={results() ? t("搜索结果", "Results") : t("当前目录", "Directory")} note={String(entries().length)}>
        <If when={!entries().length}><Note text={results() ? t("没有匹配项", "No matching files") : t("空目录", "Empty directory")} /></If>
        <Each of={entries()} key={entry => entry.path}>{entry =>
          <Entry icon={entry().isDir ? "folder" : "file"} title={entry().name} detail={results() ? entry().path : undefined} onPress={() => open(entry())}
            trailing={<If when={!entry().isDir}><Note text={size(entry().sizeBytes)} /></If>} />
        }</Each>
      </Section>
    }>
      <Card title={s.filePreview()?.path} right={<Button label={t("返回列表", "Back to list")} icon="back" variant="secondary" onPress={() => s.filePreview.set(null)} />}>
        <Text style={{ color: colors.text, fontSize: 13, lineHeight: 19 }}>{s.filePreview()?.content || t("空文件", "Empty file")}</Text>
      </Card>
    </If>
  </Page>;
}

export function Git(p: PageProps) {
  const s = p.store;
  const t = translator(s);
  const open = signal("");
  const status = s.gitStatus;
  s.refreshGit();
  return <Page id="git" compact={p.compact} wide title="Git" subtitle={s.transcript().cwd ?? undefined}
    actions={<Button variant="secondary" label={t("刷新", "Refresh")} icon="undo" onPress={() => s.refreshGit()} />}>
    <If when={status().isRepo} else={<Note text={t("未检测到 Git 仓库。", "No Git repository found.")} />}>
      <Section title={status().branch} note={status().headShort}>
        <Note text={status().dirtyCount ? t(`工作区有 ${status().dirtyCount} 项变更`, `${status().dirtyCount} changes in the working tree`) : t("工作区干净", "Working tree clean")} />
        <Each of={status().changedFiles} key={file => file.path}>{file =>
          <View style={{ gap: 6 }}>
            <Entry icon="diff" title={file().path} detail={file().status} trailing={<Badge label={`+${file().additions}  −${file().deletions}`} />}
              expanded={open() === file().path} onPress={() => open.set(open() === file().path ? "" : file().path)} />
            <If when={open() === file().path}>
              <If when={!file().lines.length}><Note text={t("没有可显示的文本差异。", "No textual diff available.")} /></If>
              <Each of={file().lines}>{line =>
                <Text style={{ fontSize: 13, lineHeight: 18, color: line().kind === "add" ? colors.up : line().kind === "del" ? colors.down : colors.muted }}>
                  {`${line().kind === "add" ? "+" : line().kind === "del" ? "−" : " "} ${line().text}`}
                </Text>
              }</Each>
            </If>
          </View>
        }</Each>
      </Section>
      <If when={status().worktrees.length > 0}>
        <Section title={t("工作树", "Worktrees")} note={String(status().worktrees.length)}>
          <Each of={status().worktrees}>{tree => <Note text={tree()} />}</Each>
        </Section>
      </If>
      <If when={status().pullRequest}>
        <Section title={`#${status().pullRequest?.number} ${status().pullRequest?.title}`} note={status().pullRequest?.state}>
          <Note text={status().pullRequest?.url ?? ""} />
        </Section>
      </If>
    </If>
  </Page>;
}
