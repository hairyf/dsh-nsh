/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/summary-card.tsx */
import { Text, View, type JSX } from "nsh";
import { Button, colors } from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";

export function SummaryCard(props: {
  row: boolean;
  title: string;
  meta?: string;
  icon: JSX.Element;
  actionLabel: string;
  onMore: () => void;
  children: JSX.Element;
  background?: JSX.Element;
}) {
  const { t } = useTranslation();
  return (
    <View class="transition-colors duration-150 ease-out motion-reduce:transition-none" hoverStyle={{ borderColor: colors.border }}
      style={{
        position: "relative",
        minWidth: 0,
        minHeight: props.row ? 192 : undefined,
        flexGrow: props.row ? 1 : 0,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.surface,
        paddingHorizontal: 20,
        paddingVertical: 16,
        overflow: "hidden",
      }}
    >
      {props.background}
      <View
        style={{
          position: "relative",
          zIndex: 1,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0, flexShrink: 1, flexWrap: "wrap" }}>
          {props.icon}
          <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
            {props.title}
          </Text>
          <If when={!!props.meta}>
            <Text style={{ fontSize: 12, fontWeight: "400", color: colors.faint, flexShrink: 0, fontVariant: ["tabular-nums"] }}>
              {props.meta!}
            </Text>
          </If>
        </View>
        <Button
          size="small"
          variant="ghost"
          label={t("overviewMore")}
          accessibilityLabel={props.actionLabel}
          onPress={props.onMore}
        />
      </View>
      <View style={{ position: "relative", zIndex: 1, marginTop: 8, flexGrow: 1 }}>
        {props.children}
      </View>
    </View>
  );
}
