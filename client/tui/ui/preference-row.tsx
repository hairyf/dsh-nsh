import { Text } from "nsh";
import { Button, Checkbox } from "nsh/base";
import { controlSize, listRow } from "../../components/gallery-ui/look/surface";
import { CELL_WIDTH } from "../config";
import { cellWidth, truncateCells } from "../utils/cells";

// Include the cursor and measure double-width terminal glyphs in cells.
export function preferenceColumn(labels: string[]) {
  return Math.max(...labels.map(cellWidth), 0) + 2;
}

export function PreferenceRow(props: {
  testID: string;
  title: string;
  value?: string | boolean;
  focused: boolean;
  muted?: boolean;
  column: number;
  columns: number;
  onPress: () => void;
}) {
  const label = () => (props.focused ? "❯ " : "  ") + props.title;
  const available = () => Math.max(1, props.columns - 1);
  const detail = () =>
    truncateCells(
      String(props.value ?? ""),
      Math.max(available() - cellWidth(label()), Math.floor(available() * 0.55)),
    );
  const labelWidth = () => Math.max(1, Math.min(props.column, available() - cellWidth(detail())));
  const toggleWidth = () =>
    Math.min(
      props.columns * CELL_WIDTH,
      (props.column + 1) * CELL_WIDTH + controlSize.gap + controlSize.control,
    );
  return (
    <If
      when={typeof props.value === "boolean"}
      else={
        <Button
          testID={props.testID}
          focusable={false}
          selected={props.focused}
          onPress={props.onPress}
          {...listRow()}
        >
          <Text style={{ width: labelWidth() * CELL_WIDTH, numberOfLines: 1 }}>
            {truncateCells(label(), labelWidth())}
          </Text>
          <Text
            class={props.muted && !props.focused ? "text-muted-foreground" : undefined}
            style={{ numberOfLines: 1 }}
          >
            {detail()}
          </Text>
        </Button>
      }
    >
      <Checkbox
        testID={props.testID}
        focusable={false}
        checked={props.value === true}
        onChange={props.onPress}
        {...listRow({ style: () => ({ flexDirection: "row-reverse", width: toggleWidth() }) })}
      >
        <Text style={{ flex: 1, numberOfLines: 1 }}>{truncateCells(label(), available() - 3)}</Text>
      </Checkbox>
    </If>
  );
}
