// Ported from references/nsh-longbridge-ai/app/visuals.tsx @ 9073405601b8314596bcfbd18c2982fd7b2c96bb
import { Canvas, Clipboard, computed, signal, Scroll, Text, View } from "nsh";
import { c, Button, Enter, finish } from "./ui";
import type { DshStore } from "../../shared/app-store";

const seriesColors = () => [
  c.accent,
  c.blue,
  "#cca2ed",
  "#edc588",
  "#ed94a9",
  "#8ad1df",
];
export { chartData } from "./charts";
import { chartData, drawPlot, svgPlot, supported } from "./charts";
function describe(value: any, indent = 0): string[] {
  if (indent > 8) return ["…"];
  if (Array.isArray(value))
    return value
      .slice(0, 240)
      .flatMap((v, i) =>
        describe(v, indent + 1).map(
          (line, j) => `${j === 0 ? `${i + 1}. ` : "   "}${line}`,
        ),
      );
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([key, v]) =>
      typeof v === "object"
        ? [`${key}:`, ...describe(v, indent + 1).map((s) => "  " + s)]
        : [`${key}: ${String(v)}`],
    );
  return [String(value)];
}
export function ChartView(p: { spec: any; store:DshStore }) {
  const showData = signal(false);
  const data = computed(() => chartData(p.spec));
  const palette = () => ({
    text: c.text,
    muted: c.faint,
    line: c.line,
    colors: seriesColors(),
  });
  const exportData = async (format: "json" | "svg") => {
    try {
      const out = p.store.call<{path:string}>("markdown/export", {
        title: p.spec?.title || "chart",
        format,
        markdown:
          format === "svg"
            ? svgPlot(p.spec, 900, 400, palette())
            : JSON.stringify(p.spec, null, 2),
      });
      if (out) p.store.showNotice("已导出", out.path);
    } catch (e) {
      p.store.showNotice("导出失败", String(e), "error");
    }
  };
  return (
    <Enter>
      <View
        style={{
          padding: 18,
          borderWidth: 1,
          borderColor: c.line,
          backgroundColor: c.surface,
          ...finish.card,
          borderRadius: 12,
          gap: 12,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text
            style={{ color: c.text, fontSize: 14, fontWeight: "600", flex: 1 }}
          >
            {p.spec?.title || "数据图表"}
          </Text>
          <Button
            size="small" variant="ghost"
            label={showData() ? "图表" : "查看数据"}
            onPress={() => showData.set(!showData())}
          />
        </View>
        <If
          when={!showData() && supported.has(p.spec?.type || "line")}
          else={
            <Scroll horizontal>
              <View style={{ paddingVertical: 8 }}>
                <If when={!supported.has(p.spec?.type || "line")}>
                  <Text
                    style={{ color: c.muted, fontSize: 12, marginBottom: 12 }}
                  >
                    此图表展示为结构化数据
                  </Text>
                </If>
                <Each of={describe(p.spec?.data || data())}>
                  {(line) => (
                    <Text
                      style={{
                        userSelect: "text",
                        color: c.muted,
                        fontFamily: "monospace",
                        fontSize: 11,
                        lineHeight: 21,
                      }}
                    >
                      {line()}
                    </Text>
                  )}
                </Each>
              </View>
            </Scroll>
          }
        >
          <Canvas
            accessibilityLabel={p.spec?.title || "数据图表"}
            style={{ height: 240 }}
            draw={(ctx, size) =>
              drawPlot(ctx, p.spec, size.width, size.height, palette())
            }
          />
        </If>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
          <Each of={data().series}>
            {(s, i) => (
              <Text style={{ color: seriesColors()[i() % 6], fontSize: 11 }}>
                ● {s().name || p.spec?.axisYTitle || "数值"}
              </Text>
            )}
          </Each>
        </View>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 5,
            borderTopWidth: 1,
            borderTopColor: c.line,
            paddingTop: 8,
          }}
        >
          <Button
            size="small" variant="ghost"
            icon="copy"
            label="复制 JSON"
            onPress={() => {
              void Clipboard.writeText(JSON.stringify(p.spec, null, 2));
              p.store.showNotice("图表数据已复制", "");
            }}
          />
          <Button
            size="small" variant="ghost"
            icon="download"
            label="JSON"
            onPress={() => void exportData("json")}
          />
          <If when={supported.has(p.spec?.type || "line")}>
            <Button
              size="small" variant="ghost"
              icon="download"
              label="SVG"
              onPress={() => void exportData("svg")}
            />
          </If>
        </View>
      </View>
    </Enter>
  );
}
