import { View } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import { ConversationBar } from "../layout/chrome";
import type { DetailLayout } from "../layout/detail-layout";
import { Composer } from "../ui/chat/composer";
import { MessageList } from "../ui/chat/message-list";
import { SessionDetail } from "../ui/detail/session-detail";

type Props = {
  store: DshStore; compact: boolean; menu: () => void; create: () => void;
  onOpenPage: (cmd: string) => void; details: DetailLayout;
};

export function Chat(p: Props) {
  const details = p.details;
  let reveal: ((sessionId: string, seq: number) => boolean) | undefined;
  const showPrompt = (seq: number) => {
    if (!reveal?.(p.store.transcript().sessionId, seq)) return;
    if (!details.wide()) details.close();
  };
  return <View class="flex-1 flex-row">
    <View class="flex-1 overflow-hidden">
      <ConversationBar store={p.store} compact={p.compact} create={p.create} menu={p.menu} details={details.toggle}
        showPanelKey={(!!p.store.activeSessionId() || details.terminalMode()) && details.wide() && !details.shown()} />
      <MessageList store={p.store} compact={p.compact} bindReveal={fn => { reveal = fn; }} />
      <Composer store={p.store} compact={p.compact} onOpenPage={p.onOpenPage} />
    </View>
    <SessionDetail store={p.store} details={details} showPrompt={showPrompt} openTerminal={() => p.onOpenPage("terminal")} />
  </View>;
}
