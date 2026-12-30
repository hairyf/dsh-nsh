import type { HostUI } from "@dsh-nsh/ui";

export function Greeting(props: Pick<HostUI, "Badge">) {
  return <props.Badge label="Hello" tone="accent" />;
}
