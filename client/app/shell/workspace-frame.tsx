import { keyboardFrame, platform, safeArea, signal, View, type JSX } from "nsh";
import { titleBar } from "nsh/desktop";
import { interfaceScale } from "../../components/native/zoom";
import { ResizablePanel, ResizablePanelGroup, Sheet } from "nsh/base";
import type { ModeFrameProps, ModeLayout } from "../../inject/app-types";
import { backdrop, colors } from "../../components/gallery-ui";
import { handleThumb } from "../../components/gallery-ui/look/workspace";
import { chrome } from "../config/layout";
import { sidebarSheetStyle, TitleBar, titleBarHeight, TitleInsets } from "./chrome";
import type { Modes } from "./modes";

// Both modes use the same native panels and title bar. Only the active layout
// decides which column yields to the inspector or occupies the mobile viewport.
export function WorkspaceFrame(p: {
  zh: boolean;
  compact: boolean;
  hideDrawerButton?: boolean;
  locked?: boolean;
  layout: ModeLayout;
  ids?: ModeFrameProps["ids"];
  Sidebar: (props: { rail: boolean }) => JSX.Element;
  Content: () => JSX.Element;
  TitleActions?: () => JSX.Element;
  titleModes?: Modes;
  sharedTitle?: boolean;
  Overlays?: () => JSX.Element;
  onLayout?: () => void;
}) {
  const { Sidebar, Content, Overlays } = p;
  const visible = () => !p.compact && p.layout.width() > 0;
  const rail = () => visible() && p.layout.rail();
  const fixedRail = () => rail() && p.layout.minWidth > chrome.sidebar.rail;
  const width = () => (fixedRail() ? chrome.sidebar.rail : p.layout.width());
  const drawer = () => p.compact || !!p.layout.drawerOnRail?.();
  // Some mobile content already owns its own safe area (including its keyboard).
  const inset = () => !!p.layout.insetContent;
  const fold = () => p.layout.fold();
  const titleInset = () => (platform.desktop ? titleBarHeight() : 0);
  const leading = signal(0);
  const trailing = signal(0);
  const insets = {
    left: () => {
      const offset = visible() ? width() : 0;
      return Math.max(0, leading() + (rail() ? 16 : 8) - offset);
    },
    right: () => titleBar().right / interfaceScale() + trailing() + 14,
  };
  return (
    <View testID={p.ids?.root ?? "app-root"} onLayout={p.onLayout} style={{
      flex: 1, backgroundColor: p.compact ? colors.background : colors.sidebar,
      paddingTop: inset() && !platform.desktop ? safeArea().top : 0,
      paddingBottom: inset() && !platform.desktop ? Math.max(safeArea().bottom, keyboardFrame().height) : 0,
      paddingLeft: inset() ? safeArea().left : 0, paddingRight: inset() ? safeArea().right : 0,
    }}>
      <View style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
        <ResizablePanelGroup
          axis="horizontal"
          disabled={p.locked || !visible() || fixedRail()}
          handleClass="h-full w-1 bg-transparent"
          handleThumbClass={handleThumb}
          handleAccessibilityLabel={p.zh ? "调整侧栏宽度" : "Resize sidebar"}
        >
          <ResizablePanel
            testID={p.ids?.sidebar ?? "app-sidebar-pane"}
            visible={visible()}
            minSize={visible() ? (fixedRail() ? chrome.sidebar.rail : p.layout.minWidth) : 0}
            maxSize={fixedRail() ? chrome.sidebar.rail : p.layout.maxWidth}
            size={visible() ? width() : undefined}
            onResize={({ size }) => {
              if (visible() && !fixedRail() && size >= p.layout.minWidth) p.layout.resize(size);
            }}
            style={{ backgroundColor: colors.sidebar, paddingTop: titleInset() }}
          >
            <If when={visible()}>
              <Sidebar rail={rail()} />
            </If>
          </ResizablePanel>
          <ResizablePanel
            minSize={p.compact ? 0 : p.layout.minContentWidth}
            style={{
              backgroundColor: colors.background,
              paddingTop: p.sharedTitle ? 0 : titleInset(),
            }}
          >
            <View
              testID="app-main-surface"
              style={{
                flex: 1,
                flexDirection: "column",
                minWidth: 0,
                overflow: "hidden",
                backgroundColor: colors.background,
              }}
            >
              <TitleInsets.Provider value={insets}>
                <Content />
              </TitleInsets.Provider>
            </View>
          </ResizablePanel>
        </ResizablePanelGroup>
      </View>
      <If when={platform.desktop}>
        <TitleBar
          shared={p.sharedTitle}
          onLeft={leading.set}
          onRight={trailing.set}
          rightWidth={trailing()}
          compact={p.compact}
          disabled={p.locked}
          zh={p.zh}
          railWidth={rail() ? width() : 0}
          sidebarOpen={visible() || (drawer() && p.layout.drawerOpen())}
          onFold={p.compact && p.hideDrawerButton ? undefined : fold}
          Actions={p.TitleActions}
          modes={p.titleModes}
        />
      </If>
      <If when={!p.locked && drawer()}>
        <Sheet side="left" open={p.layout.drawerOpen()} onOpenChange={({ open }) => p.layout.setDrawer(open)}
          accessibilityLabel={p.zh ? "侧栏" : "Sidebar"} backdropStyle={backdrop()}
          popupStyle={sidebarSheetStyle()}>
          <View testID={p.ids?.drawer ?? "app-mobile-drawer"} style={{ flex: 1, paddingLeft: safeArea().left }}>
            <Sidebar rail={false} />
          </View>
        </Sheet>
      </If>
      {Overlays && <Overlays />}
    </View>
  );
}
