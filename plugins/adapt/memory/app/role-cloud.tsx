import {
  computed,
  effect,
  lifecycle,
  linkedSignal,
  reduceMotion,
  Text,
  View,
  WebView,
  type WebViewRef,
} from "nsh";
import { Tool } from "../../../../client/app/features/sessions/controls";
import { colors, toastText } from "../../../../client/components/gallery-ui";
import type { Memory, Translate } from "../controller";
import { roleCloudHtml } from "./role-cloud/document";

function roles(rows: Memory[]) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const tag = (row.title.trim() || row.text.trim()).replace(/\s+/g, " ");
    if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  // An identity without a title can contain up to 4,000 characters. Keep
  // full text in the editor, but bound WebView HTML and GPU texture widths.
  return Array.from(counts, ([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 64)
    .map(({ tag, count }) => {
      const chars = Array.from(tag);
      return { tag: chars.length > 24 ? chars.slice(0, 23).join("") + "…" : tag, count };
    });
}

export function RoleCloud(p: {
  rows: Memory[];
  expanded: boolean;
  toggle: () => void;
  t: Translate;
  paused: boolean;
}) {
  let frame: WebViewRef | undefined;
  const html = computed(() =>
    roleCloudHtml({
      tags: roles(p.rows),
      theme: {
        colorText: colors.text,
        colorInfo: colors.info,
        colorPrimary: colors.accent,
        colorBgContainer: colors.background,
        colorBgLayout: colors.sidebar,
      },
      paused: true,
    }),
  );
  const status = linkedSignal<"loading" | "ready" | "failed">(() => {
    html();
    void p.paused;
    return "loading";
  });
  effect(() => {
    if (p.paused) return;
    if (status() === "loading") {
      const timer = setTimeout(() => status.set("failed"), 12000);
      return () => clearTimeout(timer);
    }
    if (status() === "ready")
      frame?.postMessage(reduceMotion() || lifecycle() !== "active" ? "pause" : "resume");
  });
  // Native WebViews can sit above the scene. Leave a real toolbar row for
  // full-screen exit and release the surface whenever a dialog covers it.
  return (
    <View
      testID="memory-role-cloud"
      class={p.expanded ? "" : "rounded-lg border border-border"}
      style={{ flex: 1, overflow: "hidden" }}
    >
      <View style={{ alignItems: "flex-end", paddingRight: 6 }}>
        <Tool
          name={p.expanded ? "restore-pane" : "maximize-pane"}
          testID="memory-expand-cloud"
          label={
            p.expanded
              ? p.t("退出全屏", "Exit full screen")
              : p.t("全屏查看画像", "Full screen profile")
          }
          onPress={p.toggle}
        />
      </View>
      <If when={!p.paused}>
        <If
          when={status() !== "failed"}
          else={
            <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 12 }}>
              <Text style={toastText()}>
                {p.t(
                  "当前设备无法加载词云，可切换到关系图。",
                  "This device cannot load the word cloud. Switch to the graph.",
                )}
              </Text>
            </View>
          }
        >
          <WebView
            testID="memory-cloud-frame"
            ref={(ref) => {
              frame = ref;
            }}
            html={html()}
            javaScriptEnabled
            incognito
            zoomable={false}
            scrollable={false}
            style={{ flex: 1, minHeight: 0 }}
            onMessage={({ data }) => {
              if (data === "failed" || data === "ready") status.set(data);
            }}
            onError={() => status.set("failed")}
          />
        </If>
      </If>
    </View>
  );
}
