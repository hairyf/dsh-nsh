import { BtwPanel } from "../../../../client/tui/side-panel/btw-panel";
import type { TuiPluginAdapter } from "../../types";
import { sidechatMeta } from "../meta";

export const sidechatTuiPlugin: TuiPluginAdapter = {
  meta: sidechatMeta,
  mountPoints: ["tui.side-panel"],
  tuiPanel: {
    id: "btw",
    render: (ctx) => <BtwPanel ctx={ctx} />,
  },
};
