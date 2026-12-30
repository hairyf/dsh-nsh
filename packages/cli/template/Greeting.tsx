import type { HostUI } from "@dsh-nsh/ui";

export function Greeting(props: { ui: HostUI; onPress: () => void }) {
  const Button = props.ui.Button;
  return <Button size="small" variant="ghost" label="Hello" onPress={props.onPress} />;
}
