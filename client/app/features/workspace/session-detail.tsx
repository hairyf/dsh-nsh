import { computed, effect, linkedSignal, safeArea, windowSize } from "nsh";
import { Dialog, Sheet } from "nsh/base";
import { backdrop, colors, sheetGrabber, sheetPanel } from "../../../components/gallery-ui";
import { modalEscape } from "../../../components/native/modal-escape";
import type { DshStore } from "../../../shared/app-store";
import { DetailPanelKey } from "../../shell/chrome";
import type { DetailLayout } from "../../shell/detail-layout";
import { DialogNotice } from "../../ui/notice-toast";
import { DesktopWorkspace } from "./desktop-workspace";
import { liveJob, projectTurns } from "./session-data";

type Props = { store: DshStore; details: DetailLayout; showPrompt: (seq: number) => void };

export function SessionDetail(p: Props) {
  const d = p.details;
  const zh = () => p.store.settings().lang === "zh-CN";
  const label = () => zh() ? "对话详情" : "Chat details";
  modalEscape(() => d.shown() && !d.wide(), () => d.dismiss());
  const dismiss = ({open}: {open: boolean}) => { if (!open && !d.wide()) d.dismiss(); };
  return <>
    <If when={d.wide()}><DetailPanelKey open={d.shown()} zh={zh()} action={d.toggle} bind={() => {}} /></If>
      <If when={d.layout().mode === "drawer"}>
        <Sheet
          open={d.shown()}
          side="right"
          accessibilityLabel={label()}
          onOpenChange={dismiss}
          backdropStyle={backdrop()}
          popupStyle={{
            width: windowSize().width,
            backgroundColor: colors.background,
            paddingTop: safeArea().top,
            paddingBottom: safeArea().bottom,
            paddingLeft: safeArea().left,
            paddingRight: safeArea().right,
          }}
        >
          <DetailContent {...p} />
          <If when={d.shown()}>
            <DialogNotice />
          </If>
        </Sheet>
      </If>
    <If when={d.layout().mode === "sheet"}>
      <Sheet open={d.shown()} side="bottom" accessibilityLabel={label()} onOpenChange={dismiss}
        detents={[{height: Math.round(windowSize().height / 2)}, {height: windowSize().height - safeArea().top - 12}]}
        grabber grabberStyle={sheetGrabber()} grabberAccessibilityLabel={zh() ? "调整详情高度" : "Resize chat details"}
        closeOnSwipe backdropStyle={backdrop()} popupStyle={{ ...sheetPanel("bottom"), paddingHorizontal: 0,
          paddingBottom: safeArea().bottom, gap: 0, width: Math.min(744, windowSize().width), alignSelf: "center" }}>
        <DetailContent {...p} />
      </Sheet>
    </If>
    <If when={d.layout().mode === "page"}>
      <Dialog open={d.shown()} onOpenChange={dismiss} accessibilityLabel={label()} animation="slide"
        style={{ flex: 1, width: "100%", backgroundColor: colors.background, paddingTop: safeArea().top,
          paddingBottom: safeArea().bottom, paddingLeft: safeArea().left, paddingRight: safeArea().right }}>
        <DetailContent {...p} />
        <If when={d.shown()}><DialogNotice /></If>
      </Dialog>
    </If>
  </>;
}

export function DetailContent(p: Props) {
  return <Each of={[JSON.stringify([p.store.activeSessionId(),p.store.transcript().cwd])]} key={id => id}>{() => <DetailPage {...p} />}</Each>;
}

function DetailPage(p: Props) {
  const { store } = p;
  const chat = store.transcript;
  const t = (cn: string, en: string) => (store.settings().lang === "zh-CN" ? cn : en);
  const live = computed(() => chat().running || chat().jobs.some(liveJob));
  const now = linkedSignal(() => { live(); return Date.now(); });
  const data = computed(() => projectTurns(chat()));
  effect(() => {
    if (!live()) return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });
  return (
    <DesktopWorkspace
      model={{ store, data, t, now }}
      details={p.details}
      showPrompt={p.showPrompt}
    />
  );
}
