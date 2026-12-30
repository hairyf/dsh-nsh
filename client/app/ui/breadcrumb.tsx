import { platform, Scroll, type ScrollRef, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { alpha, colors, Icon, Tip } from "../../components/gallery-ui";

const row = { flexDirection: "row", alignItems: "center" } as const;
export const breadcrumbText = { fontSize: 12, lineHeight: 16 };
export function BreadcrumbItem(p: {
  label: string;
  testID: string;
  current?: boolean;
  separator?: boolean;
  truncate?: boolean;
  icon?: JSX.Element;
  onPress?: () => void;
}) {
  const style = { ...row, gap: 4, height: 28, paddingHorizontal: 4, borderRadius: 5 };
  const tooltip = () =>
    p.truncate && platform.desktop ? <Tip label={p.label} placement="bottom" /> : undefined;
  return (
    <View style={{ ...row, gap: 1, flexShrink: p.onPress && !p.truncate ? 0 : 1, minWidth: 0 }}>
      <If when={p.separator}>
        <Icon name="chevron" size={16} tint={colors.faint} />
      </If>
      <If
        when={!!p.onPress}
        else={
          <View testID={p.testID} tooltip={tooltip()} style={{ ...style, flexShrink: 1 }}>
            {p.icon}
            <Text
              style={{
                ...breadcrumbText,
                color: colors.text,
                flexShrink: 1,
                numberOfLines: 1,
                textOverflow: p.truncate ? "ellipsis" : undefined,
              }}
            >
              {p.label}
            </Text>
          </View>
        }
      >
        <Button
          testID={p.testID}
          accessibilityLabel={p.label}
          onPress={p.onPress}
          tooltip={tooltip()}
          hitSlop={p.truncate && !platform.desktop ? 8 : undefined}
          style={{ ...style, flexShrink: p.truncate ? 1 : 0 }}
          hoverStyle={{ backgroundColor: alpha(colors.text, 0.07) }}
        >
          {p.icon}
          <Text
            style={{
              ...breadcrumbText,
              color: p.current ? colors.text : colors.muted,
              ...(p.truncate
                ? {
                    flexShrink: 1,
                    minWidth: 0,
                    numberOfLines: 1,
                    textOverflow: "ellipsis" as const,
                  }
                : {}),
            }}
          >
            {p.label}
          </Text>
        </Button>
      </If>
    </View>
  );
}

export function FileBreadcrumbs(p: {
  labels: readonly string[];
  testID: string;
  crumbID: (index: number) => string;
  onNavigate: (index: number) => void;
  icon?: JSX.Element;
}) {
  let bar: ScrollRef | undefined;
  return (
    <Scroll
      horizontal
      ref={(node) => {
        bar = node;
      }}
      testID={p.testID}
      scrollbar={false}
      style={{ flex: 1, minWidth: 0 }}
    >
      <View style={{ ...row, gap: 1 }} onLayout={() => bar?.scrollToEnd({ animated: false })}>
        <Each of={p.labels} key="index">
          {(name, i) => (
            <BreadcrumbItem
              testID={p.crumbID(i())}
              label={name()}
              separator={i() > 0}
              current={i() === p.labels.length - 1}
              onPress={() => p.onNavigate(i())}
              icon={<If when={i() === p.labels.length - 1}>{p.icon}</If>}
            />
          )}
        </Each>
      </View>
    </Scroll>
  );
}
