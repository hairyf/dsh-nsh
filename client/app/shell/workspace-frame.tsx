import { keyboardFrame, platform, safeArea, View, type JSX } from "nsh";
import { ResizablePanel, ResizablePanelGroup, Sheet } from "nsh/base";
import type { ModeFrameProps, ModeLayout } from "../../inject/app-types";
import { backdrop, colors } from "../../components/gallery-ui";
import { handleThumb } from "../../components/gallery-ui/look/workspace";
import { chrome } from "../config/layout";
import { sidebarSheetStyle, TitleBar } from "./chrome";
import type { Modes } from "./modes";

// Both modes use the same native panels and title bar. Only the active layout
// decides which column yields to the inspector or occupies the mobile viewport.
export function WorkspaceFrame(p: {
  zh: boolean;
  searchShortcut?: string;
  compact: boolean;
  settings?: boolean;
  hideDrawerButton?: boolean;
  locked?: boolean;
  layout: ModeLayout;
  ids?: ModeFrameProps["ids"];
  Sidebar: (props: { rail: boolean }) => JSX.Element;
  Content: () => JSX.Element;
  TitleActions?: () => JSX.Element;
  titleModes?: Modes;
  Overlays?: () => JSX.Element;
  onLayout?: () => void;
}) {
  const { Sidebar, Content, Overlays } = p;
  const rail = () => !p.compact && p.layout.rail();
  const drawer = () => p.compact || !!p.layout.drawerOnRail?.();
  // Some mobile content already owns its own safe area (including its keyboard).
  const inset = () => !!p.layout.insetContent;
  const fold = () => p.layout.fold();
  return (
    <View testID={p.ids?.root ?? "app-root"} onLayout={p.onLayout} style={{
      flex: 1, backgroundColor: p.compact ? colors.background : colors.sidebar,
      paddingTop: inset() && !platform.desktop ? safeArea().top : 0,
      paddingBottom: inset() && !platform.desktop ? Math.max(safeArea().bottom, keyboardFrame().height) : 0,
      paddingLeft: inset() ? safeArea().left : 0, paddingRight: inset() ? safeArea().right : 0,
    }}>
      <If when={platform.desktop}>
        <TitleBar
          searchShortcut={p.searchShortcut}
          compact={p.compact}
          disabled={p.locked}
          zh={p.zh}
          rail={rail()}
          settings={p.settings}
          onFold={p.compact && p.hideDrawerButton ? undefined : fold}
          onSearch={() => p.layout.search()}
          Actions={p.TitleActions}
          modes={p.titleModes}
        />
      </If>
      <View style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
        <ResizablePanelGroup axis="horizontal" disabled={p.locked || p.compact || rail()}
          handleClass="h-full w-1 bg-transparent" handleThumbClass={handleThumb}
          handleAccessibilityLabel={p.zh ? "调整侧栏宽度" : "Resize sidebar"}>
          <ResizablePanel testID={p.ids?.sidebar ?? "app-sidebar-pane"} visible={!p.compact}
            minSize={p.compact ? 0 : rail() ? chrome.sidebar.rail : p.layout.minWidth}
            maxSize={p.compact ? undefined : rail() ? chrome.sidebar.rail : p.layout.maxWidth}
            size={p.compact ? undefined : rail() ? chrome.sidebar.rail : p.layout.width()}
            onResize={({ size }) => {
              if (!p.compact && !rail() && size >= p.layout.minWidth) p.layout.resize(size);
            }} style={{ backgroundColor: colors.sidebar }}>
            <If when={!p.compact}><Sidebar rail={rail()} /></If>
          </ResizablePanel>
          <ResizablePanel minSize={p.compact ? 0 : p.layout.minContentWidth}>
            <View testID="app-main-surface" style={{ flex: 1, flexDirection: "column", minWidth: 0, overflow: "hidden",
              backgroundColor: colors.background, borderTopLeftRadius: p.compact ? 0 : 16, borderCurve: "continuous" }}>
              <Content />
            </View>
          </ResizablePanel>
        </ResizablePanelGroup>
      </View>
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
