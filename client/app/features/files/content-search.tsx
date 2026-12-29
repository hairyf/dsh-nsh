import { cleanup, effect, List, signal, Text, View, type InputRef } from "nsh";
import { Input } from "nsh/base";
import { Button, colors, inputLook, Press } from "../../../components/gallery-ui";
import { PathLabel } from "../../../components/native/path-label";
import { note, row } from "../workspace/parts";
import type { Operations } from "../ssh-workspace/rpc";
import { describeFailure, type RemoteFiles } from "../ssh-workspace/workbench-state";

export function ContentSearch(p: { s: RemoteFiles; active: boolean }) {
  const s = p.s;
  const { remote, t } = s;
  const query = signal("");
  const result = signal<Operations["search"][1] | null>(null);
  const loading = signal(false);
  const error = signal("");
  let serial = 0;
  let field: InputRef | undefined;
  effect(() => {
    if (!p.active) return;
    const task = setTimeout(() => field?.focus(), 0);
    return () => clearTimeout(task);
  });
  cleanup(() => {
    serial++;
  });
  function update(text: string) {
    serial++;
    query.set(text);
    loading.set(false);
    result.set(null);
    error.set("");
  }
  async function find() {
    if (!query().trim() || loading() || remote.closed()) return;
    const request = ++serial;
    error.set("");
    loading.set(true);
    try {
      const response = await remote.call("search", { query: query() });
      if (serial === request) result.set(response);
    } catch (e) {
      if (serial === request) error.set(describeFailure(e, t));
    } finally {
      if (serial === request) loading.set(false);
    }
  }
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ ...row, gap: 5, padding: 8 }}>
        <Input
          ref={(ref) => {
            field = ref;
          }}
          testID="ssh-search-input"
          value={query()}
          onChange={(e) => update(e.value)}
          onSubmit={() => void find()}
          placeholder={t("文件内容", "File contents")}
          accessibilityLabel={t("搜索文件内容", "Search file contents")}
          {...inputLook({ style: { flex: 1, minWidth: 0, fontSize: 13 } })}
        />
        <Button
          testID="ssh-search-go"
          size="small"
          label={t("搜索", "Find")}
          variant="secondary"
          disabled={!query().trim() || remote.closed()}
          busy={loading()}
          onPress={() => void find()}
        />
      </View>
      <If when={error()}>
        <Text style={{ ...note(), padding: 12, userSelect: "text" }}>{error()}</Text>
      </If>
      <If when={result()}>
        <Text style={{ ...note(), paddingHorizontal: 10, paddingBottom: 6 }}>
          {!result()?.matches.length && !result()?.truncated
            ? t("没有找到匹配的内容", "No matching text")
            : String(result()?.matches.length) +
              (result()?.truncated ? "+" : "") +
              t(" 个匹配项", result()?.matches.length === 1 ? " match" : " matches")}
        </Text>
        <List
          style={{ flex: 1 }}
          each={result()?.matches ?? []}
          estimatedItemSize={48}
          keyExtractor={(entry) => entry.path + ":" + entry.line}
        >
          {(entry) => (
            <Press
              onPress={() => s.open(entry().path, "file", entry().line)}
              hoverStyle={{ backgroundColor: colors.sidebarSelected }}
              style={{ paddingHorizontal: 10, paddingVertical: 6, gap: 3 }}
            >
              <View style={{ ...row, gap: 5, justifyContent: "space-between" }}>
                <PathLabel path={entry().path} passive />
                <Text style={note()}>{t("行 ", "Ln ") + entry().line}</Text>
              </View>
              <Text
                style={{
                  color: colors.text,
                  fontSize: 12,
                  fontFamily: "monospace",
                  numberOfLines: 1,
                }}
              >
                {entry().text.trim()}
              </Text>
            </Press>
          )}
        </List>
      </If>
    </View>
  );
}
