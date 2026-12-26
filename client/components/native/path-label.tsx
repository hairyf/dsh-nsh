import { Clipboard, signal, Text, View } from "nsh";
import { colors, Tip } from "../gallery-ui";
import { toast } from "../gallery-ui/toast";

// Only shorten the label. Preserve the original separators and full clipboard value.
export function shortPath(path: string) {
  const sep = path.includes("\\") ? "\\" : "/";
  const parts = path.split(/[\\/]/);
  if (parts.length <= 3) return path;
  const root = path.startsWith("\\\\") ? "\\\\" + parts[2] : parts[0];
  const last = parts.at(-1) || parts.at(-2) || "";
  const tail = parts.slice(-2).join(sep);
  const label = [root, "…", tail.length > 32 ? last : tail].join(sep);
  return label.length < path.length ? label : path;
}

export async function copyText(value: string, zh: boolean, write?: (value: string) => Promise<string>, success?: string) {
  const result = await (write ? write(value) : Clipboard.writeText(value)).catch(() => "failed");
  const failed = result === "failed";
  void toast({ id: "clipboard", kind: failed ? "error" : "info", close: zh ? "关闭" : "Close",
    title: failed ? (zh ? "复制失败" : "Copy failed") : success ?? (zh ? "已复制到剪贴板" : "Path copied to clipboard") });
}

export function PathLabel(p: { path: string; passive?: boolean; zh?: boolean; writeText?: (value: string) => Promise<string> }) {
  const hover = signal(false);
  return <View role={p.passive ? undefined : "button"} accessibilityLabel={p.path}
    tooltip={<Tip label={p.path} placement="bottom" delay={350} />}
    onMouseEnter={() => hover.set(true)} onMouseLeave={() => hover.set(false)}
    style={{ cursor: p.passive ? undefined : "pointer", maxWidth: "100%", flexShrink: 1, alignSelf: "flex-start" }}
    onPress={p.passive ? undefined : () => void copyText(p.path, p.zh ?? true, p.writeText)}>
    <Text style={{ fontFamily: "monospace", fontSize: 11.5, numberOfLines: 1, color: hover() ? colors.text : colors.muted,
      textDecorationLine: hover() && !p.passive ? "underline" : "none" }}>{shortPath(p.path)}</Text>
  </View>;
}
