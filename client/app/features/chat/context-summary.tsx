import { Button as BaseButton } from "nsh/base";
import { Scroll, signal, Text, View } from "nsh";
import { alpha, colors, Icon } from "../../../components/gallery-ui/index";
import type { CommentPreview } from "./message-context";

export function ContextSummary(p: {
  identity: string; zh: boolean; comments?: readonly CommentPreview[];
  quote?: string; title?: string; remove?: (index: number) => void;
}) {
  const expanded = signal<string | null>(null);
  const open = () => expanded() === p.identity;
  const label = () => {
    const n = p.comments?.length ?? 0;
    if (!n) return p.title ?? "";
    return p.zh ? `${n} 条评论` : `${n} comment${n === 1 ? "" : "s"}`;
  };
  return <View style={{ gap: 4, flexShrink: 1 }}>
    <BaseButton accessibilityLabel={label()} onPress={() => expanded.set(open() ? null : p.identity)}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, padding: 5, borderRadius: 7, cursor: "pointer" }}
      hoverStyle={{ backgroundColor: alpha(colors.text, .06) }}>
      <Icon name={p.comments ? "chat" : "pipette"} size={15} tint={colors.muted} />
      <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 13, color: colors.text }}>{label()}</Text>
      <Icon name={open() ? "chevron-down" : "chevron"} size={14} tint={colors.muted} />
    </BaseButton>
    <If when={open()}>
      <Scroll style={{ maxHeight: p.remove ? 160 : 264 }}>
        <If when={p.quote}><Text style={{ userSelect: "text", fontSize: 13, lineHeight: 19, color: colors.muted }}>{p.quote}</Text></If>
        <Each of={p.comments ?? []} key="index">{(item, index) =>
          <View testID={`${p.remove ? "draft" : "sent"}-comment-${index()}`} style={{ flexDirection: "row", gap: 6, padding: 6 }}>
            <View style={{ flexShrink: 1, gap: 4, borderLeftWidth: 2, borderColor: colors.faint, paddingLeft: 8 }}>
              <Text style={{ userSelect: "text", fontSize: 14, color: colors.text }}>{item().comment}</Text>
              <Text style={{ userSelect: "text", fontSize: 12, color: colors.muted }}>{item().source}</Text>
              <Text style={{ userSelect: "text", fontSize: 13, color: colors.muted }}>{item().text}</Text>
            </View>
            <If when={p.remove}>
              <BaseButton accessibilityLabel={p.zh ? "移除评论" : "Remove comment"} hitSlop={5}
                onPress={() => p.remove?.(index())} style={{ padding: 4, alignSelf: "flex-start" }}>
                <Icon name="close" size={16} tint={colors.muted} />
              </BaseButton>
            </If>
          </View>}
        </Each>
      </Scroll>
    </If>
  </View>;
}
