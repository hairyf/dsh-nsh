import { PathLabel } from "../../../components/native/path-label";
import { computed, effect, linkedSignal, signal, Text, View } from "nsh";
import { Input, Tree, type TreeEntry, type TreeItem, type TreeRef } from "nsh/base";
import { alpha, Button, colors, fieldText, Icon, RoundButton } from "../../../components/gallery-ui";
import type { FileEntry } from "../../../shared/domain-types";
import { note, row, type DetailData } from "../workspace/parts";

const folderColors = new Map(Object.entries({
  ".git": "#dd6542", ".github": "#9672d6", node_modules: "#74a341", docs: "#d99a31",
  src: "#2ea695", tests: "#bc6da6", assets: "#9a76d6", dist: "#8d94a3",
}));
const badges = new Map<string, [string, string]>();
function badge(extensions: string, label: string, tint: string) {
  for (const ext of extensions.split(" ")) badges.set(ext, [label, tint]);
}
badge("tsx", "TX", "#1686ac");
badge("ts mts cts", "TS", "#347aca");
badge("js mjs cjs", "JS", "#b78c1f");
badge("jsx", "JX", "#228ca5");
badge("gitignore gitattributes gitmodules", "Git", "#d66444");
badge("json jsonc", "{}", "#b48728");
badge("md mdx", "M↓", "#5885c1");
badge("css scss less", "#", "#9966d2");
badge("html xml vue", "<>", "#d97b47");
badge("yaml yml toml ini env", "=", "#369987");
badge("rs", "Rs", "#c17251");
badge("py", "Py", "#428abc");
badge("sh bash ps1 cmd", ">_", "#34936e");
badge("png jpg jpeg webp svg gif ico", "◇", "#c5619a");

export function FileGlyph(p: { path: string; folder?: boolean; expanded?: boolean }) {
  const name = computed(() => p.path.split(/[\\/]/).at(-1)!.toLowerCase());
  const mark = computed(() => badges.get(name().split(".").at(-1)!));
  return <View style={{ width: 20, height: 20, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
    <If when={p.folder} else={
      <If when={!!mark()} else={<Icon name="file" size={16} tint={colors.muted} />}>
        <View style={{ width: 18, height: 16, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontSize: 11, lineHeight: 16, fontWeight: "700", color: mark()?.[1] ?? colors.muted }}>{mark()?.[0]}</Text>
        </View>
      </If>
    }>
      <Icon name={p.expanded ? "folder-open" : "folder"} size={17} tint={folderColors.get(name()) ?? "#6595cf"} />
    </If>
  </View>;
}

function FileRow(p: { entry: TreeEntry; expanded: boolean; search: boolean }) {
  return <View style={{ ...row, height: 28, gap: 5, paddingLeft: 5 + p.entry.depth * 13, paddingRight: 6 }}>
    <View style={{ width: 16 }}>
      <If when={p.entry.folder}><Icon name={p.expanded ? "chevron-down" : "chevron"} size={16} tint={colors.muted} /></If>
    </View>
    <If when={!p.entry.disabled}><FileGlyph path={p.entry.id} folder={p.entry.folder} expanded={p.expanded} /></If>
    <Text style={{ color: colors.text, fontSize: 13, numberOfLines: 1, flexShrink: 1 }}>{p.entry.label}</Text>
    <If when={p.search && p.entry.id.includes("/")}>
      <PathLabel path={p.entry.id.slice(0, p.entry.id.lastIndexOf("/"))} passive />
    </If>
  </View>;
}

function ancestors(path: string) {
  const parts = path.split("/").filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

type Listing = { entries?: FileEntry[]; error?: string };
const sorted = (files: FileEntry[]) => files.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
const failure = (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) });

export function FileTree(p: { model: DetailData; selected: string; open: (path: string) => void; directory: string }) {
  const { store, t } = p.model;
  const cwd = computed(() => store.transcript().cwd);
  const revision = signal(0);
  const query = linkedSignal((): string => { cwd(); void p.directory; return ""; });
  const term = computed(() => query().trim());
  const selection = linkedSignal(() => { cwd(); return p.selected || p.directory; });
  const expanded = linkedSignal(() => { cwd(); return ancestors(p.directory); });
  const reveal = linkedSignal(() => { cwd(); return p.directory; });
  let tree: TreeRef | undefined;

  // Each refresh owns its in-flight requests. A late response cannot enter another workspace's cache.
  const scope = computed(() => ({ cwd: cwd(), revision: revision(), requested: new Set<string>() }));
  const cache = linkedSignal(() => { scope(); return new Map<string, Listing>(); });
  effect(() => {
    const owner = scope();
    if (!owner.cwd || term()) return;
    for (const path of ["", ...expanded()]) {
      if (owner.requested.has(path)) continue;
      owner.requested.add(path);
      store.requestAsync<FileEntry[]>("files/list", { cwd: owner.cwd, path, includeIgnored: true })
        .then(entries => ({ entries: sorted(entries) })).catch(failure).then(result => {
          if (scope() === owner) cache.update(old => new Map(old).set(path, result));
        });
    }
  });
  const matches = linkedSignal<Listing>(() => { scope(); term(); return {}; });
  effect(() => {
    const root = scope().cwd, text = term();
    if (!root || !text) return;
    let active = true;
    const timer = setTimeout(() => {
      store.requestAsync<FileEntry[]>("files/search", { cwd: root, query: text, limit: 100 })
        .then(entries => ({ entries: sorted(entries) })).catch(failure).then(result => { if (active) matches.set(result); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  });

  const listing = computed(() => term() ? matches() : cache().get(""));
  const rows = computed(() => {
    const search = !!term(), folders = new Set<string>(), open = new Set(expanded());
    function nodes(entries: FileEntry[], parent: string): TreeItem[] {
      return entries.map(file => {
        // List returns absolute paths, search returns workspace-relative paths.
        const id = search ? file.path.replace(/\\/g, "/") : parent ? `${parent}/${file.name}` : file.name;
        const item: TreeItem = { id, label: file.name };
        if (file.isDir) {
          folders.add(id);
          item.expandable = true;
          if (!search && open.has(id)) {
            const child = cache().get(id);
            item.children = child?.entries?.length ? nodes(child.entries, id) : [{ id: id + "/", disabled: true,
              label: child?.error || (child ? t("空目录", "Empty folder") : t("加载中…", "Loading…")) }];
          }
        }
        return item;
      });
    }
    return { items: nodes(listing()?.entries ?? [], ""), folders };
  });
  effect(() => {
    const path = reveal();
    if (!path || term() || !rows().folders.has(path)) return;
    const timer = setTimeout(() => { tree?.revealItem(path); reveal.set(""); }, 0);
    return () => clearTimeout(timer);
  });
  const activate = (id: string) => {
    if (!rows().folders.has(id)) return p.open(id);
    if (term()) {
      query.set(""); expanded.set(ancestors(id)); reveal.set(id);
    }
  };
  const hint = () =>
    listing()?.error ||
    (!listing()?.entries
      ? t("加载中…", "Loading…")
      : term()
        ? t("未找到匹配文件", "No matching files")
        : t("空目录", "Empty folder"));
  return (
    <View style={{ flex: 1, minHeight: 0, gap: 5 }}>
      <View style={{ ...row, gap: 3, paddingHorizontal: 6, paddingTop: 6 }}>
        <View
          style={{
            ...row,
            gap: 4,
            flex: 1,
            paddingHorizontal: 7,
            backgroundColor: alpha(colors.text, 0.055),
            borderRadius: 7,
          }}
        >
          <Icon name="search" tint={colors.muted} size={14} />
          <Input
            value={query()}
            placeholder={t("搜索文件", "Search files")}
            accessibilityLabel={t("搜索文件", "Search files")}
            onChange={({ value }) => query.set(value)}
            style={{
              ...fieldText({ inWell: true }),
              height: 30,
              fontSize: 13,
              paddingHorizontal: 0,
            }}
          />
          <If when={!!query()}>
            <RoundButton
              label={t("清除搜索", "Clear search")}
              icon="close"
              onPress={() => query.set("")}
              size={22}
              variant="secondary"
            />
          </If>
        </View>
        <Button
          variant="ghost"
          size="small"
          label={t("刷新", "Refresh")}
          onPress={() => revision.update((n) => n + 1)}
        />
      </View>
      <Tree
        ref={(node) => {
          tree = node;
        }}
        accessibilityLabel={t("工作区文件", "Workspace files")}
        style={{ flex: 1 }}
        items={rows().items}
        listStyle={{ paddingHorizontal: 5, paddingBottom: 8 }}
        itemClass="rounded-[5px] hover:bg-hover selected:bg-sidebar-accent focus-visible:outline-1 focus-visible:outline-ring disabled:opacity-60"
        selected={selection() || null}
        onSelectedChange={({ selected }) => selection.set(selected)}
        expanded={term() ? [] : expanded()}
        onExpandedChange={(e) => {
          if (!term()) expanded.set(e.expanded);
        }}
        onItemPress={(e) => {
          if (e.clicks < 2) activate(e.id);
        }}
        onAction={(e) => activate(e.id)}
        empty={<Text style={{ ...note(), margin: 10, userSelect: "text" }}>{hint()}</Text>}
        renderItem={(entry) => (
          <FileRow
            entry={entry}
            expanded={!term() && expanded().includes(entry.id)}
            search={!!term()}
          />
        )}
      />
    </View>
  );
}
