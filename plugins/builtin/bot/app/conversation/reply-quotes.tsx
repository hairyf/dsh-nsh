import { platform, Scroll, Text, View, windowSize } from "nsh";
import { HoverCard } from "nsh/base";
import { Tool } from "../../../../../client/app/features/sessions/controls";
import { alpha, colors, popupSurface } from "../../../../../client/components/gallery-ui";
import type { Translate } from "../contracts";

// DSH QuotePreview: the excerpt is only a label. Hover on desktop or tap on
// touch to read the complete source without changing the editable message.
export function ReplyQuotes(p: { quotes: { text: string }[]; t: Translate; remove: (index: number) => void; prefix?: string }) {
  const prefix = p.prefix ?? "bot";
  return (
    <Scroll
      keyboardShouldPersistTaps="handled"
      style={{ maxHeight: platform.desktop ? 108 : 96, flexShrink: 1 }}
      contentStyle={{ gap: 4, paddingVertical: 2 }}
    >
      <Each of={p.quotes}>
        {(quote, index) => (
          <View
            testID={`${prefix}-quote-chip-${index()}`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              alignSelf: "flex-start",
              maxWidth: "100%",
              backgroundColor: alpha(colors.text, 0.06),
              borderRadius: 8,
              paddingHorizontal: 4,
              paddingVertical: 2,
            }}
          >
          <Tool compact name="close" label={p.t("取消引用", "Remove quote")} testID={`${prefix}-remove-quote-${index()}`}
            onPress={() => p.remove(index())} />
          <HoverCard style={{ flexShrink: 1, minWidth: 0, maxWidth: 480 }} placement="top" align="start" margin={12} offset={6}
            popupStyle={{ ...popupSurface(), maxWidth: Math.min(480, windowSize().width - 24) }}
            trigger={
              <View testID={`${prefix}-quote-${index()}`} accessibilityLabel={p.t("查看引用", "View quote")}
                style={{ maxWidth: "100%", paddingHorizontal: 6, paddingVertical: platform.desktop ? 3 : 10 }}>
                <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 18, color: colors.muted }}>
                  {quote().text.replace(/\s+/g, " ").trim()}
                </Text>
              </View>
            }>
            <Scroll style={{ maxHeight: windowSize().height * .35 }} contentStyle={{ padding: 12 }}>
              <Text testID={`${prefix}-quote-source`} style={{ color: colors.text, fontSize: 14, lineHeight: 20, userSelect: "text" }}>
                {quote().text}
              </Text>
            </Scroll>
          </HoverCard>
        </View>
      )}</Each>
    </Scroll>
  );
}
