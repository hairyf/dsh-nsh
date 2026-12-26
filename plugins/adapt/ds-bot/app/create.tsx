import type { CreationProps } from "./create-ui";
import { CreateBot } from "./create-bot";
import { GroupChat } from "./create-room";

export function Creation(p: CreationProps) {
  return (
    <If when={p.kind === "room"} else={<CreateBot {...p} />}>
      <GroupChat {...p} />
    </If>
  );
}
