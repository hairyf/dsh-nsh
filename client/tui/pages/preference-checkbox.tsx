import { Text } from "nsh";
import { Checkbox } from "nsh/base";
import { CELL_HEIGHT } from "../config";

const text = { numberOfLines: 1, lineHeight: CELL_HEIGHT };

// Page keymaps own focus. Keep the native indicator at the row's trailing edge.
export function PreferenceCheckbox(props: {
  testID: string; title: string; checked: boolean; focused: boolean; onChange: () => void;
}) {
  const color = () => props.focused ? "font-mono text-xs font-bold text-background bg-foreground" : "font-mono text-xs text-foreground";
  return <Checkbox testID={props.testID} focusable={false} checked={props.checked} onChange={props.onChange}
    class={props.focused ? "bg-foreground" : ""} style={{ height: CELL_HEIGHT, flexShrink: 0, overflow: "hidden", flexDirection: "row-reverse" }}
    indicator={<Text class={color()} style={text}>{props.checked ? "[✓]" : "[ ]"}</Text>}>
    <Text class={color()} style={{ ...text, flex: 1, minWidth: 0 }}>{props.title}</Text>
  </Checkbox>;
}
