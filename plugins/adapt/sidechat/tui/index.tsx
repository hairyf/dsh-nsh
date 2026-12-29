import { BtwPanel } from "./btw-panel";
import { createSideChat } from "./side-chat";
import type { TuiPluginAdapter } from "../../../../client/inject/tui-types";
import { sidechatCommand, sidechatMeta } from "../meta";

export const sidechatTuiPlugin: TuiPluginAdapter = {
  meta: sidechatMeta,
  mountPoints: ["tui.side-panel"],
  panelSlot: {
    id: "plugin:btw", num: "4", short: "btw", label: "BTW",
    labels: ["BTW", "旁问"],
    commands: [sidechatCommand.name, ...sidechatCommand.aliases],
    attachmentWarning: ["Remove images and quotes before starting side chat.", "请先移除图片与引用，再发起旁问。"],
    create(store, visible) {
      const chat = createSideChat(store, visible);
      return {
        pending() {
          const state = chat.running()?.state;
          return !!(state?.approvals.length || state?.questions.length);
        },
        submit: chat.askFromCommand,
        render: ctx => <BtwPanel ctx={ctx} chat={chat} />,
      };
    },
  },
};
