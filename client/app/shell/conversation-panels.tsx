import { platform, safeArea, View, windowSize, type JSX } from "nsh";
import { ResizablePanel, ResizablePanelGroup, Sheet } from "nsh/base";
import { backdrop, colors, sheetGrabber, sheetPanel } from "../../components/gallery-ui";
import { handleThumb } from "../../components/gallery-ui/look/workspace";
import { Dialog } from "../../components/native/dialog";
import { modalEscape } from "../../components/native/modal-escape";
import { DialogNotice } from "../ui/notice-toast";
import { titleBarHeight } from "./chrome";
import type { detailGeometry } from "./detail-geometry";
import type { createDetailSizing } from "./detail-layout";

export function ConversationPanels(p: {
  details: ReturnType<typeof createDetailSizing>;
  shown: boolean;
  maximized?: boolean;
  keepMounted?: boolean;
  compact: boolean;
  zh: boolean;
  testID?: string;
  dismiss: () => void;
  Panel: () => JSX.Element;
  children: JSX.Element;
}) {
  const { details, Panel } = p;
  const zoomed = () => p.maximized && details.wide() && p.shown;
  return (
    <View class="flex-1" style={{ position: "relative" }}>
      <ResizablePanelGroup
        axis="horizontal"
        handleClass="h-full w-1 bg-transparent"
        handleThumbClass={handleThumb}
        handleAccessibilityLabel={p.zh ? "调整详情栏宽度" : "Resize details panel"}
      >
        <ResizablePanel visible={!zoomed()} minSize={p.compact ? 0 : 320}>
          <View class="flex-1 overflow-hidden" style={{ minWidth: 0 }}>
            {p.children}
          </View>
        </ResizablePanel>
        <ResizablePanel
          visible={details.wide() && p.shown}
          size={zoomed() ? undefined : details.panelWidth()}
          minSize={details.minPanelWidth}
          maxSize={zoomed() ? undefined : details.maxPanelWidth()}
          onResize={({ size }) => {
            if (!zoomed()) details.setPanelWidth(size);
          }}
        >
          <View
            testID={p.testID}
            style={{
              flex: 1,
              minWidth: 0,
              overflow: "hidden",
              backgroundColor: colors.background,
              borderLeftWidth: 0.5,
              borderLeftColor: colors.line,
            }}
          >
            <If when={details.wide() && (p.shown || p.keepMounted)}>
              <Panel />
            </If>
          </View>
        </ResizablePanel>
      </ResizablePanelGroup>
      <DetailOverlay
        mode={details.layout().mode}
        shown={p.shown}
        zh={p.zh}
        dismiss={p.dismiss}
        Panel={Panel}
      />
    </View>
  );
}

function DetailOverlay(p: {
  mode: ReturnType<typeof detailGeometry>["mode"];
  shown: boolean;
  zh: boolean;
  dismiss: () => void;
  Panel: () => JSX.Element;
}) {
  const { Panel } = p;
  const label = () => (p.zh ? "对话详情" : "Chat details");
  modalEscape(
    () => p.shown && p.mode !== "panel",
    () => p.dismiss(),
  );
  const dismiss = ({ open }: { open: boolean }) => {
    if (!open && p.mode !== "panel") p.dismiss();
  };
  // A native full-window dialog covers the app-drawn caption buttons on Windows.
  // Keep compact workspace pages in the same window as the caption instead.
  const inline = () => platform.os === "windows" && p.mode === "page";
  return (
    <>
      <If when={inline() && p.shown}>
        <View
          testID="compact-workspace-page"
          accessibilityLabel={label()}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: colors.background,
          }}
        >
          <Panel />
        </View>
      </If>
      <If when={p.mode === "drawer"}>
        <Sheet
          open={p.shown}
          side="right"
          accessibilityLabel={label()}
          closeOnEscape={false}
          closeOnBackdropPress={false}
          onCancel={() => p.dismiss()}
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
          <Panel />
          <If when={p.shown}>
            <DialogNotice />
          </If>
        </Sheet>
      </If>
      <If when={!inline() && p.mode === "sheet"}>
        <Sheet
          open={p.shown}
          side="bottom"
          accessibilityLabel={label()}
          onOpenChange={dismiss}
          detents={[
            { height: Math.round(windowSize().height / 2) },
            { height: windowSize().height - Math.max(safeArea().top, titleBarHeight()) - 12 },
          ]}
          grabber
          grabberStyle={sheetGrabber()}
          grabberAccessibilityLabel={p.zh ? "调整详情高度" : "Resize chat details"}
          closeOnSwipe
          backdropStyle={backdrop()}
          popupStyle={{
            ...sheetPanel("bottom"),
            paddingHorizontal: 0,
            paddingBottom: safeArea().bottom,
            gap: 0,
            width: Math.min(744, windowSize().width),
            alignSelf: "center",
          }}
        >
          <Panel />
        </Sheet>
      </If>
      <If when={!inline() && p.mode === "page"}>
        <Dialog
          open={p.shown}
          onOpenChange={dismiss}
          accessibilityLabel={label()}
          animation="slide"
          style={{
            flex: 1,
            width: "100%",
            backgroundColor: colors.background,
            paddingTop: Math.max(safeArea().top, titleBarHeight()),
            paddingBottom: safeArea().bottom,
            paddingLeft: safeArea().left,
            paddingRight: safeArea().right,
          }}
        >
          <Panel />
          <If when={p.shown}>
            <DialogNotice />
          </If>
        </Dialog>
      </If>
    </>
  );
}
