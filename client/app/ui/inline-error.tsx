import { Text, View, windowSize } from "nsh";
import { Tooltip } from "nsh/base";
import { colors, tooltipLook, tooltipText } from "../../components/gallery-ui";

export function InlineError(p: { testID?: string; message: string; detail?: string }) {
  return (
    <View
      testID={p.testID}
      style={{ flexShrink: 1, minWidth: 0 }}
      tooltip={
        <Tooltip placement="top">
          <View
            class={tooltipLook({ rich: true }).class}
            style={{ maxWidth: Math.min(480, windowSize().width - 24) }}
          >
            <Text class={tooltipText}>{p.detail || p.message}</Text>
          </View>
        </Tooltip>
      }
    >
      <Text
        style={{
          fontSize: 12,
          lineHeight: 18,
          color: colors.danger,
          userSelect: "text",
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {p.message.replace(/\s*\r?\n\s*/g, " ")}
      </Text>
    </View>
  );
}
