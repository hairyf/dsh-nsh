/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/components/compact-id.tsx */
import { Clipboard, signal, Text, View, type TextStyle } from "nsh";
import { useTranslation } from "../hooks/use-translation";
import { middleEllipsis } from "../utils/display";
import { colors, Press } from "./primitives";

export function CompactId(props: {
  value: string;
  label?: string;
  head?: number;
  tail?: number;
  maxLength?: number;
  copyable?: boolean;
  mono?: boolean;
  style?: TextStyle;
}) {
  const { t } = useTranslation();
  const copied = signal(false);

  const display = () => props.label ?? middleEllipsis(
    props.value,
    props.head !== undefined && props.tail !== undefined
      ? { head: props.head, tail: props.tail, ...(props.maxLength !== undefined ? { maxLength: props.maxLength } : {}) }
      : (props.maxLength ?? 20),
  );

  const handleCopy = () => {
    void Clipboard.writeText(props.value).then(() => {
      copied.set(true);
      setTimeout(() => copied.set(false), 1500);
    }, () => undefined);
  };

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%" }}>
      <Text style={[{ fontSize: 11, color: colors.muted, numberOfLines: 1, userSelect: "text" }, props.style ?? null]}>
        {display()}
      </Text>
      <If when={!!props.copyable}>
        <Press
          onPress={handleCopy}
          accessibilityLabel={t(copied() ? "copiedIdentifier" : "copyIdentifier")}
          style={{
            borderRadius: 4, borderWidth: 1, borderColor: colors.border,
            paddingHorizontal: 6, paddingVertical: 2,
          }}
        >
          <Text style={{ fontSize: 10, color: colors.faint }}>{t(copied() ? "copiedIdentifier" : "copyIdentifier")}</Text>
        </Press>
      </If>
    </View>
  );
}
