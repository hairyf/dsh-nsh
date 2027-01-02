import { ActionWatchers } from "../../inject/action-watchers";
import { builtinModes, startAppBuiltins } from "../../registry/app";
import { Slot } from "../../inject/slots";
import type { SettingsDestination } from "../../inject/app-types";
import { AppUpdateDialog } from "./app-update";
import { nativeNotifications } from "../utils/notify/native";
import { appUpdate, watchUpdates } from "./update-state";
import { libraryTabs } from "../../inject/library";
import { workspaceCommand } from "../../inject/workspace";
import { accountProviderId } from "../../shared/provider-auth";
import { copyReply } from "../../shared/commands/copy-reply";
import { cancelModal, modalEscape, modalOpen } from "../../components/native/modal-escape";
import {
  lifecycle,
  Clipboard,
  batch,
  cleanup,
  computed,
  effect,
  keymap,
  LayoutAnimation,
  linkedSignal,
  platform,
  reduceMotion,
  safeArea,
  signal,
  Storage,
  Text,
  untracked,
  View,
  type InputRef,
} from "nsh";
import { ZoomRoot, bindZoom, viewport } from "../../components/native/zoom";
import { Application, currentWindow } from "nsh/desktop";
import { DesktopLifecycle } from "./desktop-lifecycle";
import { BackHandler } from "nsh/mobile";
import { Button } from "nsh/base";
import { colors, Icon } from "../../components/gallery-ui";
import { LucideIcon } from "../../components/gallery-ui/toast-icons";
import {
  findSidebarPlugin,
  formatWorkspaceSessionNotice,
  getSidebarPluginItems,
  getWorkspaceProvider,
} from "../../inject/app";
import { workspacePath } from "../../shared/ssh-workspace";
import type { DshStore } from "../../shared/app-store";
import { chrome } from "../config/layout";
import { appShortcuts, shortcutRecording } from "../config/shortcuts";
import { PageHost, SettingsHost } from "../pages";
import { Directory } from "../pages/directory";
import { Chat } from "../pages/chat";
import { MessageEmpty } from "../features/chat/message-empty";
import { ReconnectNotice } from "../pages/remote-connection";
import { StartupRecovery } from "../pages/startup-recovery";
import { ModelSetup, createModelSetup } from "../pages/model-setup";
import { createRuntimeSetup } from "../pages/runtime-setup";
import { Onboarding } from "../pages/onboarding";
import { PairNavigation } from "../pages/devices/pair-scan-page";
import type { AppPage } from "../types/navigation";
import { MobileHostSheet } from "../features/sessions/mobile-host-bar";
import { observeComputerName } from "../features/sessions/sidebar-state";
import { pathKey } from "../features/sessions/workspace-tree";
import type { SidebarDestination } from "../features/sessions/sidebar-header";
import { SessionsDrawer } from "../features/sessions/sessions-drawer";
import { createArchiveToast } from "../features/sessions/archive-toast";
import { createSchedulesState } from "../features/sessions/schedules-state";
import {
  pluginSettingsGroups,
  SettingsSidebar,
  type SettingsSection,
} from "../features/sessions/settings-sidebar";
import { createWorkspaceCreator } from "../features/sessions/workspace-creator-state";
import { WorkspaceCreatorModal } from "../features/sessions/workspace-creator-modal";
import { DialogNotice, NoticeToast } from "../ui/notice-toast";
import { Palette } from "../ui/palette";
import { SessionSearch } from "../features/sessions/session-search";
import type { FindRequest } from "../features/chat/transcript-find";
import { compactWindow, sidebarWidth } from "../utils/geometry";
import { createMobileConnection } from "../utils/mobile-connection";
import {
  listenForSessionNotifications,
  showNotification,
  type Banner,
  type PublishNotification,
  type NotificationTarget,
} from "../utils/session-notifications";
import { createModes, primaryMode } from "./modes";
import { Overview } from "../features/workspace/overview";
import { DetailPanelKey, GlassKey, workspaceHeader } from "./chrome";
import { WorkspaceFrame } from "./workspace-frame";
import { commandTabs, createDetailLayout } from "./detail-layout";

import type { ModeProps, ModeLayout, ModeFrameProps } from "../../inject/app-types";

function CompactBack(p: { label: string; onPress: () => void }) {
  return (
    <Button
      testID="compact-page-back"
      accessibilityLabel={p.label}
      onPress={p.onPress}
      style={{
        height: 44,
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 8,
        borderRadius: 8,
      }}
      hoverStyle={{ backgroundColor: colors.raised }}
    >
      <Icon name="back" size={18} tint={colors.text} />
      <Text style={{ fontSize: 14, color: colors.text }}>{p.label}</Text>
    </Button>
  );
}

type SidebarPreference = { width: number; folded: boolean };

function createDesktopSidebar(mode: () => string): ModeProps["desktopSidebar"] {
  // Keep the old shared value as the initial preference for each unedited mode.
  const fallback = signal<SidebarPreference>({ width: chrome.sidebar.initial, folded: false });
  const preferences = signal<Record<string, SidebarPreference>>({});
  const current = () => {
    const saved = preferences()[mode()];
    return Number.isFinite(saved?.width) && typeof saved?.folded === "boolean" ? saved : fallback();
  };
  const clamp = (width: number) =>
    sidebarWidth(
      width,
      viewport().width,
      mode() === "classic" ? chrome.sidebar.min : chrome.sidebar.rail,
    );
  const key = "desktop.sidebars";
  let writes = Promise.resolve();
  if (platform.desktop) {
    const read = (key: string) =>
      Storage.getItem(key)
        .then((raw) => raw && JSON.parse(raw))
        .catch(() => null);
    writes = Promise.all([read("desktop.sidebar"), read(key)]).then(([legacy, saved]) => {
      if (Number.isFinite(legacy?.width))
        fallback.set({ width: legacy.width, folded: legacy.folded === true });
      if (saved) preferences.set({ ...saved, ...preferences() });
    });
  }
  function update(change: Partial<SidebarPreference>) {
    preferences.set({ ...preferences(), [mode()]: { ...current(), ...change } });
    writes = writes.then(() => Storage.setItem(key, JSON.stringify(preferences()))).catch(() => {});
  }
  return {
    folded: () => current().folded,
    width: () => clamp(current().width),
    resize: (width) => update({ width: clamp(width) }),
    setFolded(folded) {
      if (!compactWindow() && folded !== current().folded) update({ folded });
    },
  };
}

export function Shell(props: { store: DshStore }) {
  if (platform.desktop) {
    effect(() => {
      if (!shortcutRecording()) return bindZoom();
    });
    currentWindow().set({
      title: "DeepSeek Harness",
      titleBar: { style: "hidden", height: chrome.titleHeight },
      minSize: chrome.minWindow,
    });
  }
  const store = props.store;
  startAppBuiltins(store);
  const mobileConnection = createMobileConnection(
    store,
    () => !!hostSheet() || activePage() === "devices",
    (computerId) => hostSheet.set(computerId),
  );
  const setup = platform.desktop ? createRuntimeSetup(store) : undefined;
  const modelSetup = createModelSetup(store, mobileConnection, setup);
  const schedulesState = createSchedulesState();
  const scope = store.deviceScope;
  const configuration = linkedSignal(() => {
    scope();
    return "";
  });
  const modes = createModes(store, builtinModes, () => {
    if (modeSettings()) exitSettings();
    drawer.set(false);
    search.set(false);
    store.overlay.set(null);
    modePane.set(null);
  });
  let lastDevice: string | undefined;
  let lastMode: string | undefined;
  let lastUpdate: string | undefined;
  effect(() => {
    const device = scope();
    const mode = modes.active() ? "mode/plugin" : "mode/classic";
    if (lastDevice !== device)
      store.backend?.clientEvent?.(
        device.startsWith('["remote"') ? "device/remote" : "device/local",
      );
    if (lastMode !== mode) store.backend?.clientEvent?.(mode);
    lastDevice = device;
    lastMode = mode;
  });
  effect(() => {
    const event = appUpdate.failure()
      ? "app/failed"
      : appUpdate.progress()
        ? "app/download"
        : appUpdate.busy()
          ? "app/check"
          : appUpdate.ready()
            ? "app/downloaded"
            : "";
    if (event && event !== lastUpdate) store.backend?.clientEvent?.(event);
    lastUpdate = event;
  });
  const hostSheet = linkedSignal((): boolean | string => {
    scope();
    modes.active();
    return false;
  });
  const modePane = linkedSignal((): SidebarDestination | "devices" | "plugins" | null => {
    scope();
    modes.active();
    return null;
  });
  // Keep the mode's detail selection independent of the classic library underneath.
  const modeConfiguration = linkedSignal(() => {
    modePane();
    return "";
  });
  const recovering = computed(() =>
    platform.desktop
      ? !setup?.active() &&
        !modelSetup() &&
        (!!store.startupFailure() ||
          (store.starting() && !!store.runtime().installation && store.runtime().safeMode))
      : !mobileConnection.restoringLocal() &&
        mobileConnection.mode()?.kind !== "remote" &&
        !!mobileConnection.resumeFailure(),
  );
  if (platform.os === "windows") {
    const win = currentWindow();
    effect(() => {
      const system = recovering() || modelSetup() || mobileConnection.needsOnboarding();
      win.set({
        titleBar: {
          style: "hidden",
          height: chrome.titleHeight,
          controls: system ? "system" : "app",
        },
      });
    });
  }
  const page = linkedSignal<AppPage>(() => {
    scope();
    return "chats";
  });
  const modeSettings = linkedSignal(() => {
    scope();
    modes.active();
    return false;
  });
  const activePage = (): AppPage =>
    modes.active() && !modeSettings() ? (modePane() ?? "chats") : page();
  const computerName = observeComputerName(store, activePage);
  const lastAppPage = signal<AppPage>("chats");
  const workspaceOrigin = signal<"settings" | "features" | null>(null);
  const plugins = computed(() => pluginSettingsGroups(store));
  const selected = linkedSignal((): SettingsSection | null => {
    scope();
    return null;
  });
  const providerOrigin = linkedSignal((): SettingsSection | null => {
    scope();
    return null;
  });
  const providerSource = () =>
    plugins()
      .flatMap((group) => group.rows)
      .find((row) => row.id === providerOrigin());
  let providerBack: (() => void) | undefined;
  function bindProviderBack(handler: () => void) {
    providerBack = handler;
    return () => {
      if (providerBack === handler) providerBack = undefined;
    };
  }
  const selectSection = (id: SettingsSection) =>
    batch(() => {
      providerOrigin.set(null);
      if (workspaceOrigin()) {
        page.set(workspaceOrigin()!);
        workspaceOrigin.set(null);
      }
      selected.set(id);
    });
  // Clear invalid routes outside the reactive render pass, including the
  // return target behind settings. Recheck identity before each reset.
  effect(() => {
    const invalid = (route: AppPage | null) =>
      !!route && route.startsWith("plugin:") && !findSidebarPlugin(store, route);
    const current = page(),
      previous = lastAppPage(),
      pane = modePane(),
      section = selected();
    const staleCurrent = invalid(current),
      stalePrevious = invalid(previous),
      stalePane = invalid(pane);
    const staleSection =
      section?.startsWith("plugin:") &&
      !plugins().some((group) => group.rows.some((row) => row.id === section));
    if (!staleCurrent && !stalePrevious && !stalePane && !staleSection) return;
    let disposed = false;
    queueMicrotask(() => {
      if (disposed) return;
      batch(() => {
        if (staleCurrent && page() === current) page.set("chats");
        if (stalePrevious && lastAppPage() === previous) lastAppPage.set("chats");
        if (stalePane && modePane() === pane) modePane.set(null);
        if (staleSection && selected() === section) selected.set(null);
      });
    });
    return () => {
      disposed = true;
    };
  });
  const settingsSection = (): SettingsSection => selected() ?? "display";
  const directory = () => page() === "settings" || page() === "features";
  const compact = computed(compactWindow);
  const desktopSettings = computed(() => !compact() && (page() === "settings" || modeSettings()));
  const showDirectory = () => directory() && !desktopSettings() && !selected();
  const zh = () => store.settings().lang === "zh-CN";
  cleanup(
    watchUpdates(zh, (message, error) =>
      store.showNotice("DSH NSH", message, error ? "warning" : "info"),
    ),
  );
  const search = signal(false);
  const sidebarMode = () => (modes.active() ?? modes.preview())?.meta.id ?? "classic";
  const desktopSidebar = createDesktopSidebar(sidebarMode);
  const folded = desktopSidebar.folded;
  const preferredWidth = () => Math.max(chrome.sidebar.min, desktopSidebar.width());
  const chatSession = computed(() => (page() === "chats" ? store.activeSessionId() : null));
  const findInChat = linkedSignal((): FindRequest | null => {
    chatSession();
    store.deviceScope();
    modes.active();
    return null;
  });
  const closeFind = () => {
    findInChat.set(null);
    store.focusRequest.update((value) => value + 1);
  };
  const provider = computed(() => getWorkspaceProvider(store)?.workspaceProvider);
  const ssh = computed(() => {
    const p = provider();
    store.deviceScope();
    if (!p) return undefined;
    const c = untracked(() =>
      p.create(
        store,
        () => navigate("chats"),
        () => workspaceCreator.openModal("ssh"),
      ),
    );
    cleanup(() => c.dispose());
    return c;
  });
  const browserSession = computed(() => {
    const id =
      platform.desktop && store.runtime().connected && !ssh()?.isProject() ? chatSession() : null;
    return id && !store.sessions().some((s) => s.id === id && s.archived) ? id : null;
  });
  const details = createDetailLayout(
    chatSession,
    () => (folded() ? 0 : preferredWidth()),
    browserSession,
    () => workspacePath(store),
  );
  const forcedRail = () => !desktopSettings() && details.layout().rail;
  const railOnly = () => !folded() && forcedRail();
  const drawer = linkedSignal((): boolean => {
    compact();
    return false;
  });
  const actualWidth = () => (folded() ? 0 : forcedRail() ? chrome.sidebar.rail : preferredWidth());
  const fold = () => {
    if (compact()) {
      drawer.update((v) => !v);
      return;
    }
    if (!reduceMotion())
      LayoutAnimation.configureNext({
        duration: 210,
        update: { type: "easeInEaseOut" },
        create: { type: "easeOut", property: "opacity", duration: 160 },
        delete: { type: "easeIn", property: "opacity", duration: 110 },
      });
    desktopSidebar.setFolded(!folded());
  };
  const exitSettings = () =>
    batch(() => {
      modeSettings.set(false);
      page.set(lastAppPage());
      providerOrigin.set(null);
      selected.set(null);
      workspaceOrigin.set(null);
    });
  const navigate = (to: AppPage) =>
    batch(() => {
      if (modes.active() && to === "plugins") {
        if (modeSettings()) exitSettings();
        navigatePane(to);
        return;
      }
      if (modeSettings() && to === "chats") {
        exitSettings();
        return;
      }
      configuration.set("");
      if (to === "settings" || to === "features") {
        if (!directory() && !workspaceOrigin()) lastAppPage.set(page());
        selected.set(null);
      }
      workspaceOrigin.set(null);
      const remote = ssh()?.isProject();
      if (
        (to === "terminal" && (remote || !compact())) ||
        (remote && (to === "git" || to === "files"))
      ) {
        page.set("chats");
        drawer.set(false);
        store.overlay.set(null);
        search.set(false);
        if (to === "terminal") {
          if (!remote) store.ensureTerminal();
          details.openTerminal();
        } else details.openWorkspace(to === "git" ? "changes" : "files");
        return;
      }
      page.set(to);
      drawer.set(false);
      store.overlay.set(null);
      search.set(false);
      details.dismiss();
      if (to === "terminal") store.ensureTerminal();
    });
  const openSettings = (destination?: SettingsDestination) =>
    batch(() => {
      if (destination && destination !== "providers" && destination.startsWith("configuration:")) {
        navigate("plugins");
        const detail = modes.active() ? modeConfiguration : configuration;
        detail.set(destination.slice("configuration:".length));
        return;
      }
      if (modes.active() && !modeSettings()) {
        modeSettings.set(true);
        navigate("settings");
      }
      if (destination) {
        const origin = selected();
        selectSection(destination as SettingsSection);
        if (destination.startsWith("provider:") && origin?.startsWith("plugin:")) {
          providerOrigin.set(origin);
        }
      }
    });
  const fromSettings = (to: AppPage) => {
    if (to === "providers") {
      selected.set(to);
      return;
    }
    const origin = page();
    navigate(to);
    if (
      compact() &&
      (origin === "settings" || origin === "features") &&
      (to === "files" || to === "git" || to === "terminal")
    )
      workspaceOrigin.set(origin);
  };
  const chatWindow = platform.desktop ? currentWindow() : null;
  const foreground = () => {
    if (!chatWindow) return lifecycle() === "active";
    const state = chatWindow.state();
    return !!state?.focused && state.visible && !state.minimized;
  };
  const isViewingSession = (id: string) =>
    !modes.restoring() &&
    !modes.active() &&
    page() === "chats" &&
    !drawer() &&
    !search() &&
    !store.overlay() &&
    store.activeSessionId() === id &&
    foreground();
  const banner = signal<Banner | null>(null);
  const native = nativeNotifications(store, modes, foreground, (target) => listener.route(target));
  const publish: PublishNotification = (event, eligible) =>
    showNotification(
      event,
      eligible,
      (notice) => {
        if (!foreground()) return false;
        banner.set({
          ...notice,
          open: () => {
            banner.set(null);
            listener.route(notice.target);
          },
        });
        return true;
      },
      native.deliver,
    );
  effect(() => {
    const item = banner();
    if (!item) return;
    if (
      item.target.owner !== scope() ||
      !store.engineReady() ||
      !store.settings().notificationsEnabled ||
      (item.preference && store.settings().notificationPreferences?.[item.preference] === false) ||
      (item.target.mode !== "classic" &&
        !modes.available().some((p) => p.meta.id === item.target.mode))
    ) {
      banner.set(null);
      return;
    }
    if (
      item.target.mode === "classic" &&
      item.sessionUpdate &&
      isViewingSession(item.target.path[0])
    ) {
      const chat = store.transcript();
      if (chat.sessionId === item.target.path[0] && chat.turnError) banner.set(null);
    }
  });
  native.subscribe(publish);
  const openSession = (id: string) => {
    if (!store.engineReady()) return;
    store.selectSession(id);
    navigate("chats");
  };
  const modeNotification = signal<NotificationTarget | null>(null);
  const listener = listenForSessionNotifications(
    store,
    (id) => {
      modeNotification.set(null);
      modes.select("classic");
      openSession(id);
    },
    isViewingSession,
    scope,
    () => {
      modes.select("classic");
      navigate("devices");
      store.showNotice(
        zh() ? "设备" : "Devices",
        zh() ? "请先连接发送通知的设备" : "Connect to the device that sent this notification",
        "warning",
      );
    },
    (target) => {
      if (!modes.available().some((p) => p.meta.id === target.mode)) return;
      batch(() => {
        modes.select(target.mode);
        modeNotification.set(target);
      });
    },
    {
      publish,
      allow: native.allow,
      action: native.action,
      accepts: (target) =>
        !!modes
          .registered()
          .find((p) => p.meta.id === target.mode)
          ?.notifications?.accepts(target.path),
      modeReady: modes.ready,
      unavailable: () =>
        store.showNotice(
          zh() ? "通知" : "Notification",
          zh() ? "该模式不可用" : "Mode unavailable",
          "warning",
        ),
    },
  );
  cleanup(listener);
  effect(() => {
    const target = modeNotification();
    if (target && (target.owner !== scope() || target.mode !== modes.active()?.meta.id))
      modeNotification.set(null);
  });
  modalEscape(drawer, () => drawer.set(false));
  const back = () => {
    if (modalOpen()) {
      cancelModal();
      return;
    }
    if (findInChat()) {
      closeFind();
      return;
    }
    if (details.overviewOpen()) {
      details.overviewOpen.set(false);
      return;
    }
    if (configuration()) {
      configuration.set("");
      return;
    }
    if (directory() && settingsSection().startsWith("provider:") && providerBack) {
      providerBack();
      return;
    }
    if (directory() && settingsSection().startsWith("about-")) {
      selectSection(settingsSection().startsWith("about-license:") ? "about-licenses" : "about");
      return;
    }
    const origin = workspaceOrigin();
    if (origin) navigate(origin);
    else if (directory() && !desktopSettings() && selected()) selected.set(null);
    else if (directory()) exitSettings();
    else if (details.shown()) details.close();
    else if (page() !== "chats") navigate("chats");
  };
  const backToDirectory = () => !!workspaceOrigin() || (directory() && !!selected());
  const backLabel = () => {
    if (configuration()) return zh() ? "返回插件" : "Back to plugins";
    if (settingsSection().startsWith("provider:")) {
      return providerSource()?.title ?? (zh() ? "返回提供商" : "Back to providers");
    }
    if (settingsSection().startsWith("about-license:"))
      return zh() ? "第三方许可证" : "Third-party licenses";
    if (settingsSection().startsWith("about-")) return zh() ? "关于" : "About";
    if (backToDirectory()) return zh() ? "返回设置" : "Back to settings";
    return zh() ? "返回应用" : "Back to app";
  };
  effect(() => {
    if (
      (modes.active() && !modeSettings()) ||
      modelSetup() ||
      recovering() ||
      mobileConnection.needsOnboarding() ||
      platform.os !== "android" ||
      !compact() ||
      page() === "chats" ||
      drawer() ||
      store.overlay() ||
      search()
    )
      return;
    return BackHandler.on("press", () => {
      back();
      return true;
    });
  });
  const create = () => {
    store.newDraftHere();
    navigate("chats");
  };

  const startChat = (prompt?: string) => {
    const cwd = workspacePath(store) ?? undefined;
    if (prompt) {
      const workspace =
        cwd && store.workspaces().find((item) => pathKey(item.path) === pathKey(cwd));
      store.startTemplate(prompt, workspace ? workspace.id : undefined);
    } else store.newDraftHere(cwd);
    navigate("chats");
  };
  const workspaceCreator = createWorkspaceCreator(store, (ws) => {
    store.newDraft(ws.path, ws.id);
    navigate("chats");
  });
  let settingsInput: InputRef | undefined;
  let focusOnExpand = false;
  const bindSearch = (input?: InputRef) => {
    settingsInput = input;
    if (input && focusOnExpand) {
      focusOnExpand = false;
      queueMicrotask(() => {
        if (desktopSettings() && input === settingsInput) input.focus();
      });
    }
  };
  const openSearch = () => {
    if (desktopSettings()) {
      if (folded()) {
        focusOnExpand = true;
        fold();
      } else settingsInput?.focus();
      return;
    }
    store.overlay.set(null);
    search.set(true);
  };
  const openCommand = (cmd: string, arg?: string) => {
    const workspace = platform.desktop && workspaceCommand(store, cmd);
    const routes: Record<string, AppPage> = {
      chat: "chats",
      terminal: "terminal",
      devices: "devices",
      connect: "devices",
      plugin: "plugins",
      plugins: "plugins",
      schedule: "schedules",
      schedules: "schedules",
      provider: "providers",
      settings: "settings",
      features: "features",
      files: "files",
      git: "git",
    };
    for (const tab of libraryTabs(store)) {
      if (tab.command) routes[tab.command] = `library:${tab.page}`;
    }
    for (const item of getSidebarPluginItems(store, (zh, en) =>
      store.settings().lang === "zh-CN" ? zh : en,
    ))
      routes[item.id] = item.page;
    if (cmd === "copy") {
      const scope = store.deviceScope();
      const failed = () => {
        if (scope === store.deviceScope())
          store.showNotice("/copy", zh() ? "复制失败" : "Copy failed", "error");
      };
      return copyReply(
        store,
        arg ?? "",
        (row) => row.text,
        (text) => {
          void Clipboard.writeText(text).then((result) => {
            if (result === "failed") failed();
            else if (scope === store.deviceScope())
              store.showNotice("/copy", zh() ? "已复制" : "Copied", "success");
          }, failed);
        },
      );
    }
    if (cmd === "recap") {
      const sessionId = store.activeSessionId();
      if (!sessionId || !store.transcript().items.length) {
        store.showNotice(
          "/recap",
          zh() ? "会话还没有可总结的活动" : "No session activity to recap yet",
        );
        return false;
      }
      const result = store.call<{ summary: string }>("sessions/recap", { sessionId });
      if (!result) return false;
      store.showNotice("/recap", result.summary);
      return true;
    }
    if (cmd === "login") {
      navigate("settings");
      openSettings(`provider:${accountProviderId}`);
    } else if (cmd === "config") {
      navigate("settings");
      selectSection("environment");
    } else if (cmd === "setup") {
      if (platform.desktop) navigate("providers");
      else mobileConnection.reopenOnboarding("app");
    } else if (cmd === "exit") Application.quit();
    else if (cmd === "update") void appUpdate.check();
    else if (cmd === "init" && arg && ssh()?.isProject()) void ssh()?.initInstructions(arg);
    else if (workspace) details.openWorkspace(workspace, arg);
    else if (commandTabs[cmd] || cmd === "panel") {
      if (!platform.desktop && !store.activeSessionId()) {
        store.showNotice(`/${cmd}`, zh() ? "请先打开对话" : "Open a conversation first", "warning");
        return false;
      }
      if (cmd === "panel") details.toggle();
      else details.open(commandTabs[cmd]);
    } else if (routes[cmd]) navigate(routes[cmd]);
    else if (["continue", "resume", "home", "agentview", "bg"].includes(cmd)) openSearch();
    else {
      store.showNotice(
        `/${cmd}`,
        zh() ? "此命令在当前页面不可用" : "Command unavailable on this page",
        "warning",
      );
      return false;
    }
    return true;
  };
  const shortcut = computed(() => appShortcuts(store.settings().shortcuts));
  effect(() => {
    if (
      shortcutRecording() ||
      modes.restoring() ||
      recovering() ||
      modelSetup() ||
      mobileConnection.needsOnboarding() ||
      search() ||
      store.overlay() ||
      drawer()
    )
      return;
    if (modes.active()) {
      const shortcuts: Record<string, () => void> = {
        [shortcut().switchMode]: () => {
          if (!modalOpen()) modes.cycle();
        },
      };
      if (modeSettings()) {
        shortcuts.escape = back;
        if (desktopSettings())
          shortcuts[shortcut().search] = () => {
            if (!modalOpen()) openSearch();
          };
      } else if (modePane()) shortcuts.escape = backPane;
      return keymap.bind(shortcuts, { when: "always" });
    }
    if (details.terminalMode() || page() === "terminal") {
      if (details.overviewOpen()) return keymap.bind({ escape: back }, { when: "always" });
      return;
    }
    const keys = shortcut();
    const bindings: Record<string, () => void> = {
      [keys.search]: openSearch,
      [keys.newChat]: create,
      [keys.sidebar]: fold,
      [keys.settings]: () => navigate("settings"),
      [keys.switchMode]: modes.cycle,
      [keys.chats]: () => navigate("chats"),
      [keys.devices]: () => navigate("devices"),
      [keys.features]: () => navigate("features"),
      [keys.help]: () => store.overlay.set("help"),
    };
    const guarded: Record<string, () => void> = {};
    if (
      chatSession() &&
      !(details.shown() && (details.maximized() || details.desktopSection() === "changes"))
    ) {
      bindings[keys.findInChat] = () => {
        if (details.shown() && !details.wide()) details.dismiss();
        findInChat.set({ ...findInChat() });
      };
    }
    for (const [key, action] of Object.entries(bindings))
      guarded[key] = () => {
        if (!modalOpen()) action();
      };
    return keymap.bind({ ...guarded, escape: back }, { when: "always" });
  });
  store.management.observe(store, () => (store.runtime().connected ? "plugins" : null), true);
  const closePane = () => {
    if (modePane() === "devices" && mobileConnection.localSetupOpen()) {
      const nested = mobileConnection.localSetupOpen() === "devices";
      mobileConnection.leaveLocalSetup();
      if (nested) return;
    }
    modePane.set(null);
  };
  function backPane() {
    if (modalOpen()) cancelModal();
    else if (modeConfiguration()) modeConfiguration.set("");
    else closePane();
  }
  const navigatePane = (to: AppPage) => {
    if (to === "schedules" || to === "devices" || to === "plugins") modePane.set(to);
    else if (to.startsWith("plugin:")) {
      const plugin = findSidebarPlugin(store, to);
      if (plugin?.sidebarPage) modePane.set(plugin.sidebarPage.page);
    } else if (to === "settings") openSettings();
    else if (to === "chats") closePane();
  };
  const sidebarContent: NonNullable<ModeProps["sidebarContent"]> = {
    active: (page) => (page ? modePane() === page : !!modePane()),
    openPlugins: () => navigatePane("plugins"),
    back: backPane,
    close: closePane,
  };
  const classicLayout: ModeLayout = {
    rail: railOnly,
    width: actualWidth,
    minWidth: chrome.sidebar.min,
    maxWidth: chrome.sidebar.max,
    minContentWidth: 320,
    resize: desktopSidebar.resize,
    fold,
    search: openSearch,
    drawerOpen: drawer,
    setDrawer: (open) => drawer.set(open),
  };
  function StartupFrame() {
    const startup = modes.preview()?.modeStartup;
    const titleSwitch = () => platform.desktop && modes.preview()?.desktopModeSwitch === "titleBar";
    const Body = startup?.SidebarBody;
    const ignore = () => {};
    const layout: ModeLayout = {
      ...classicLayout,
      rail: () => !folded() && desktopSidebar.width() < chrome.sidebar.min,
      width: () => (folded() ? 0 : (startup?.width ?? desktopSidebar.width())),
      minWidth: chrome.sidebar.rail,
      fold: ignore,
      search: ignore,
      resize: ignore,
      setDrawer: ignore,
      drawerOpen: () => false,
      insetContent: true,
    };
    function Sidebar(p: { rail: boolean }) {
      const SidebarBody = () =>
        Body ? <Body rail={p.rail} compact={false} zh={zh()} /> : <View style={{ flex: 1 }} />;
      return (
        <SessionsDrawer
          store={store}
          computerName={computerName}
          modes={modes.preview() ? modes : undefined}
          modeInTitle={titleSwitch()}
          activePage={() => "chats"}
          rail={p.rail}
          SidebarBody={SidebarBody}
          startupFooter={modes.preview()?.modeSidebarActions === "footer"}
          newChat={ignore}
          onNavigate={ignore}
          mobileConnection={mobileConnection}
        />
      );
    }
    function Content() {
      return (
        <>
          <If when={compact() && !!Body}>{Body && <Body rail={false} compact zh={zh()} />}</If>
          <MessageEmpty store={store} compact={compact()} startingOnly />
        </>
      );
    }
    return (
      <WorkspaceFrame
        locked
        titleModes={titleSwitch() ? modes : undefined}
        zh={zh()}
        compact={compact()}
        layout={layout}
        Sidebar={Sidebar}
        Content={Content}
        ids={{
          root: "mode-restoring",
          sidebar: startup?.sidebarId ?? "mode-sidebar",
          drawer: "mode-drawer",
        }}
      />
    );
  }
  function AppFrame(p: { mode?: ModeFrameProps }) {
    const { onArchived, ArchiveToast } = createArchiveToast(store);
    const mode = p.mode;
    const Conversation = mode?.Content;
    const ModeOverlays = mode?.Overlays;
    const ModeTitleActions = mode?.TitleActions;
    const layout = () => (mode && !modeSettings() ? mode.layout : classicLayout);
    // A modal drawer covers the title bar, so the switch travels into the drawer.
    const desktopSwitch = () =>
      platform.desktop && primaryMode(modes)?.desktopModeSwitch === "titleBar";
    const drawerVisible = () => (compact() || layout().drawerOnRail?.()) && layout().drawerOpen();
    const titleSwitch = () => desktopSwitch() && !drawerVisible();
    const route = (): AppPage => (mode ? (modePane() ?? "chats") : page());
    const detail = mode ? modeConfiguration : configuration;
    const showSettings = () => (mode ? modeSettings() : directory());
    const go = mode
      ? (to: AppPage) =>
          batch(() => {
            navigatePane(to);
            mode.layout.setDrawer(false);
          })
      : navigate;
    const goBack = () =>
      batch(() => {
        // The header always returns to the conversation, even from a nested setup.
        if (route() === "devices" && mobileConnection.localSetupOpen())
          mobileConnection.leaveLocalSetup();
        if (mode) closePane();
        else back();
      });
    const openHostSheet = () =>
      batch(() => {
        layout().setDrawer(false);
        hostSheet.set(true);
      });
    function Sidebar(props: { rail: boolean }) {
      return (
        <If when={desktopSettings() && showSettings()} else={<SessionSidebar rail={props.rail} />}>
          <SettingsSidebar
            store={store}
            bindSearch={bindSearch}
            plugins={plugins}
            collapsed={folded()}
            section={settingsSection}
            onSelect={selectSection}
            onBack={exitSettings}
          />
        </If>
      );
    }
    function SessionSidebar(props: { rail: boolean }) {
      return (
        <>
          <SessionsDrawer
            store={store}
            computerName={computerName}
            modes={modes}
            modeInTitle={titleSwitch() || (props.rail && desktopSwitch())}
            activePage={route}
            rail={props.rail}
            SidebarBody={mode?.SidebarBody}
            newChat={create}
            onNavigate={go}
            onArchived={onArchived}
            mobileConnection={mobileConnection}
            onOpenHostSheet={openHostSheet}
            workspaceCreator={mode ? undefined : workspaceCreator}
            ssh={mode ? undefined : ssh()}
          />
          <If when={!props.rail && drawerVisible()}>
            <DialogNotice />
            <ArchiveToast />
          </If>
        </>
      );
    }
    function HostedPage(props: { workspace?: boolean }) {
      const fromMode = !!mode && !props.workspace;
      const startFromLibrary = (prompt?: string) =>
        batch(() => {
          modes.select("classic");
          startChat(prompt);
        });
      return (
        <PageHost
          page={props.workspace ? page : route}
          store={store}
          compact={compact()}
          navigate={fromMode ? go : navigate}
          back={fromMode ? backPane : back}
          mobileConnection={mobileConnection}
          configuration={detail}
          configure={(name) => detail.set(name)}
          schedulesState={mode ? undefined : schedulesState}
          openSession={mode ? undefined : openSession}
          startChat={mode ? (route() === "plugins" ? startFromLibrary : undefined) : startChat}
        />
      );
    }
    function Content() {
      // A mode owns its live conversation and draft. Settings replace the visible
      // pane, but neither that conversation nor a mode's public page is disposed.
      return (
        <>
          <If when={compact() && showSettings() && page() !== "terminal"}>
            <View style={{ paddingTop: safeArea().top, paddingLeft: 8, flexShrink: 0 }}>
              <CompactBack label={backLabel()} onPress={back} />
            </View>
          </If>
          <If when={showSettings() && !directory()}>
            <HostedPage workspace />
          </If>
          <If when={showSettings() && directory()}>
            <If
              when={showDirectory()}
              else={
                <SettingsHost
                  section={settingsSection}
                  plugins={plugins}
                  providerOrigin={() => providerSource()?.title}
                  returnFromProvider={() => selectSection(providerSource()?.id ?? "providers")}
                  bindProviderBack={bindProviderBack}
                  select={selectSection}
                  openSettings={openSettings}
                  back={back}
                  store={store}
                  compact={compact()}
                  navigate={fromSettings}
                />
              }
            >
              <Directory
                store={store}
                plugins={plugins}
                compact={compact()}
                features={page() === "features"}
                navigate={fromSettings}
                select={selectSection}
              />
            </If>
          </If>
          <If when={route() !== "chats" && (!!mode || !showSettings())}>
            <View
              testID={mode ? "mode-sidebar-content" : "app-page-content"}
              style={{
                flex: 1,
                flexDirection: "column",
                minHeight: 0,
                minWidth: 0,
                display: showSettings() ? "none" : "flex",
              }}
            >
              <If when={compact() && route() !== "terminal"}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    flexWrap: "wrap",
                    flexShrink: 0,
                    paddingTop: mode ? 0 : safeArea().top,
                    paddingLeft: mode ? 0 : 8,
                  }}
                >
                  <If when={!detail()}>
                    <CompactBack
                      label={mode ? (zh() ? "返回应用" : "Back to app") : backLabel()}
                      onPress={goBack}
                    />
                  </If>
                </View>
              </If>
              <HostedPage />
            </View>
          </If>
          {Conversation ? (
            <View
              style={{
                flex: 1,
                flexDirection: "column",
                minHeight: 0,
                display: showSettings() || sidebarContent.active() ? "none" : "flex",
              }}
            >
              <Conversation />
            </View>
          ) : (
            <If when={page() === "chats"}>
              <Chat
                store={store}
                find={findInChat()}
                closeFind={closeFind}
                compact={compact()}
                menu={() => drawer.set(true)}
                create={create}
                onOpenPage={openCommand}
                details={details}
                mobileConnection={mobileConnection}
              />
            </If>
          )}
          <If when={!platform.desktop && !showSettings() && route() === "chats"}>
            <ReconnectNotice
              connection={mobileConnection}
              session={!mode && store.reconnectingSession() && store.runtime().connected}
              zh={zh()}
              top={
                (layout().insetContent ? 0 : safeArea().top) +
                workspaceHeader.height -
                workspaceHeader.paddingBottom +
                2
              }
            />
          </If>
        </>
      );
    }
    function Overlays() {
      return (
        <>
          {mode ? ModeOverlays && <ModeOverlays /> : <ClassicOverlays />}
          <If when={!drawerVisible()}>
            <ArchiveToast />
          </If>
        </>
      );
    }
    function ClassicOverlays() {
      return (
        <>
          <SessionSearch
            store={store}
            showMatch={(match) => findInChat.set(match)}
            openSettings={(id) => {
              navigate("settings");
              selectSection(id);
            }}
            open={search()}
            close={() => search.set(false)}
            navigate={navigate}
          />
          <If when={!!ssh()}>
            {(() => {
              const Controls = ssh()!.Controls;
              return <Controls />;
            })()}
          </If>
          <Palette store={store} close={() => store.overlay.set(null)} />
          <If when={workspaceCreator.open()}>
            <Slot
              name="workspace.dialogs.directoryFlow"
              store={store}
              owner={{ creator: workspaceCreator }}
            />
            <WorkspaceCreatorModal
              creator={workspaceCreator}
              provider={ssh()}
              localSources={ssh()?.localSources}
            />
          </If>
        </>
      );
    }
    function TitleActions() {
      if (ModeTitleActions) {
        return <If when={!showSettings() && !sidebarContent.active()}><ModeTitleActions /></If>;
      }
      return (
        <If when={!mode && page() === "chats" && !sidebarContent.active()}>
          <If when={(!!chatSession() || !!ssh()?.isProject()) && !details.maximized()}>
            <Overview store={store} details={details} ssh={ssh()} />
          </If>
          <If when={details.wide() && details.shown()}>
            <GlassKey
              titleBar
              label={
                details.maximized()
                  ? zh()
                    ? "还原工作区"
                    : "Restore pane"
                  : zh()
                    ? "展开工作区"
                    : "Maximize pane"
              }
              icon={() => (
                <LucideIcon
                  name={details.maximized() ? "minimize-2" : "maximize-2"}
                  size={16}
                  tint={colors.text}
                />
              )}
              action={() => details.setMaximized(!details.maximized())}
            />
          </If>
          <DetailPanelKey
            testID={
              platform.os === "windows" && details.shown() && details.layout().mode === "page"
                ? "workspace-close"
                : undefined
            }
            open={details.shown()}
            zh={zh()}
            action={details.toggle}
          />
        </If>
      );
    }
    return (
      <WorkspaceFrame
        zh={zh()}
        compact={compact()}
        sharedTitle={
          platform.desktop &&
          (mode
            ? mode.sharedTitle && !showSettings() && !sidebarContent.active()
            : page() === "chats")
        }
        TitleActions={TitleActions}
        titleModes={titleSwitch() ? modes : undefined}
        ids={mode?.ids}
        layout={layout()}
        hideDrawerButton={mode ? modeSettings() : page() !== "chats"}
        onLayout={mode ? undefined : details.onLayout}
        Sidebar={Sidebar}
        Content={Content}
        Overlays={Overlays}
      />
    );
  }
  const ModeFrame: ModeProps["Frame"] = (slots) => <AppFrame mode={slots} />;
  return (
    <ZoomRoot>
      <PairNavigation>
        <ActionWatchers store={store} />
        <If when={platform.desktop}>
          <DesktopLifecycle
            store={store}
            create={create}
            canCreate={!modes.active() && !modes.restoring() && !mobileConnection.needsOnboarding()}
          />
        </If>
        <Slot
          name="workspace.toast"
          store={store}
          entryKey={store.notice()?.level}
          owner={{ notice: store.notice() }}
        />
        <If when={store.overlay() === "doctor"}>
          <Slot name="devtools.bottom.tab" store={store} />
        </If>
        <AppUpdateDialog zh={zh()} />
        <NoticeToast
          store={store}
          formatDetail={(detail, zh) => formatWorkspaceSessionNotice(store, detail, zh)}
          banner={banner}
          clearBanner={() => banner.set(null)}
        />
        <If when={!platform.desktop}>
          <MobileHostSheet
            open={() => !!hostSheet()}
            restore={() => hostSheet()}
            onClose={() => hostSheet.set(false)}
            store={store}
            connection={mobileConnection}
            onNavigate={(target) => (modes.active() ? navigatePane(target) : navigate(target))}
          />
        </If>
        <If
          when={!recovering()}
          else={<StartupRecovery store={store} connection={mobileConnection} />}
        >
          <If when={mobileConnection.needsOnboarding()}>
            <Onboarding
              store={store}
              connection={mobileConnection}
              onDone={(target) => navigate(target)}
            />
          </If>
          {/* A voluntary setup visit hides, rather than disposes, the current mode and its draft. */}
          <If when={!mobileConnection.needsOnboarding() || mobileConnection.canReturnToApp()}>
            <View
              style={{ flex: 1, display: mobileConnection.needsOnboarding() ? "none" : "flex" }}
            >
              <If
                when={!modelSetup()}
                else={
                  <ModelSetup
                    store={store}
                    compact={compact()}
                    connection={mobileConnection}
                    setup={setup}
                  />
                }
              >
                <Each
                  of={modes.active() ? [modes.active()!] : []}
                  key={(plugin) => JSON.stringify([scope(), plugin.meta.id])}
                >
                  {(plugin) => {
                    const Root = plugin().mode!;
                    const notificationPath = () => {
                      const target = modeNotification();
                      return target?.mode === plugin().meta.id && target.owner === scope()
                        ? target.path
                        : undefined;
                    };
                    return (
                      <Root
                        store={store}
                        compact={compact()}
                        scope={scope()}
                        switchMode={() => modes.select("classic")}
                        desktopSidebar={desktopSidebar}
                        Frame={ModeFrame}
                        sidebarContent={sidebarContent}
                        openSettings={openSettings}
                        settingsOpen={modeSettings}
                        suspended={mobileConnection.needsOnboarding}
                        notificationPath={notificationPath}
                        consumeNotification={() => modeNotification.set(null)}
                      />
                    );
                  }}
                </Each>
                <Each
                  of={modes.restoring() ? [modes.preview()] : []}
                  key={(plugin) => plugin?.meta.id ?? "pending"}
                >
                  {() => <StartupFrame />}
                </Each>
                <If when={!modes.restoring() && !modes.active()}>
                  <AppFrame />
                </If>
              </If>
            </View>
          </If>
        </If>
      </PairNavigation>
    </ZoomRoot>
  );
}
