import { platform, View } from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { colors } from "../../../components/gallery-ui";
import { handleThumb } from "../../../components/gallery-ui/look/workspace";
import type { DshStore } from "../../../shared/app-store";
import { Overview } from "../ui/detail/overview";
import { ConversationBar } from "../layout/chrome";
import type { DetailLayout } from "../layout/detail-layout";
import { Composer } from "../ui/chat/composer";
import { MessageList } from "../ui/chat/message-list";
import { DetailContent, SessionDetail } from "../ui/detail/session-detail";
import type { MobileConnection } from "../utils/mobile-connection";

type Props = {
  store: DshStore; compact: boolean; menu: () => void; create: () => void;
  onOpenPage: (cmd: string, arg?: string) => void; details: DetailLayout;
  mobileConnection?: MobileConnection;
};

export function Chat(p: Props) {
  const details = p.details;
  const zoomed = () => details.maximized() && details.wide() && details.shown();
  const zh = () => p.store.settings().lang === "zh-CN";
  let reveal: ((sessionId: string, seq: number) => boolean) | undefined;
  const showPrompt = (seq: number) => {
    if (!reveal?.(p.store.transcript().sessionId, seq)) return;
    if (!details.wide()) details.close();
  };
  return <View class="flex-1" style={{ position: "relative" }}>
    <ResizablePanelGroup axis="horizontal" handleClass="h-full w-1 bg-transparent" handleThumbClass={handleThumb}
      handleAccessibilityLabel={zh() ? "调整详情栏宽度" : "Resize details panel"}>
      <ResizablePanel visible={!zoomed()} minSize={p.compact ? 0 : 320}>
        <View class="flex-1 overflow-hidden">
          <ConversationBar store={p.store} compact={p.compact} create={p.create} menu={p.menu} details={details.toggle}
            overview={platform.desktop ? <Overview store={p.store} details={details} /> : undefined}
            showPanelKey={details.wide() && !details.shown()} />
          <MessageList store={p.store} compact={p.compact} mobileConnection={p.mobileConnection}
            onOpenDevices={() => p.onOpenPage("devices")} bindReveal={fn => { reveal = fn; }} />
          <Composer store={p.store} compact={p.compact} onOpenPage={p.onOpenPage} />
        </View>
      </ResizablePanel>
      <ResizablePanel visible={details.wide() && details.shown()} size={zoomed()?undefined:details.panelWidth()} minSize={details.minPanelWidth} maxSize={zoomed()?undefined:details.maxPanelWidth()}
        onResize={({ size }) => {if(!zoomed())details.setPanelWidth(size);}}>
        <View testID="session-detail-panel" style={{ flex: 1, minWidth: 0, overflow: "hidden", borderLeftWidth: 0.5, borderLeftColor: colors.line }}>
          <If when={details.wide() && (details.shown() || (platform.desktop && details.desktopTabs().length > 0))}>
            <DetailContent store={p.store} details={details} showPrompt={showPrompt} openTerminal={() => p.onOpenPage("terminal")} />
          </If>
        </View>
      </ResizablePanel>
    </ResizablePanelGroup>
    <SessionDetail store={p.store} details={details} showPrompt={showPrompt} openTerminal={() => p.onOpenPage("terminal")} />
  </View>;
}
