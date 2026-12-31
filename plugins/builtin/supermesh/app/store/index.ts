/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/store/index.ts */
import { signal } from "nsh";
import { AGENT_GRAPH } from "../config/constants";
import type { TicketFilters, TicketViewMode } from "../pages/ticket/model";
import type { Filters } from "../pages/trigger/model";
import type { ReturnPage } from "../router/hash";
import type { OverviewView } from "../types";
import type { MessagingChannelId } from "../types/chat";
import { GROUPS, type RuntimeSettings, type Section, validSettings } from "./setting";

export type TabKind = "overview" | "ticket" | "activity" | "channel" | "setting";
export type ActivitySubTab = "chat" | "trigger";
export type Page = TabKind | "chat" | "trigger" | "channel/detail" | "ticket/detail" | "result/detail" | "trigger/detail";
export type ChatDetailSubTab = "messages" | "observer" | "rules";

export interface AppStoreState {
  navigation: {
    page: Page;
    ticketId: string | null;
    returnTo: ReturnPage;
  };
  overview: { view: OverviewView };
  activity: { subTab: ActivitySubTab };
  channel: { selected: string | null };
  chat: {
    selected: { channelId: MessagingChannelId; chatId: string } | null;
    channelFilter: "all" | MessagingChannelId;
    scopeFilter: "group" | "all";
    query: string;
    subTab: ChatDetailSubTab;
  };
  setting: {
    section: Section;
    saved: RuntimeSettings;
    draft: RuntimeSettings;
    notice: "saved" | "reset" | null;
    invalid: boolean;
  };
  ticket: {
    viewMode: TicketViewMode;
    fullscreen: boolean;
    openFilter: "channel" | "projectId" | null;
    filters: TicketFilters;
  };
  trigger: {
    selectedId: string | null;
    focusTriggerId: string | null;
    openFilter: "channel" | "kind" | "status" | null;
    filters: Filters;
  };
  graph: {
    zoom: number;
    x: number;
    y: number;
    selectedId: string | null;
    fullscreen: boolean;
  };
}

function toReturnPage(page: Page): ReturnPage {
  if (page === "overview" || page === "ticket" || page === "activity" || page === "chat" || page === "trigger" || page === "trigger/detail")
    return page;
  return "ticket";
}

function initialState(): AppStoreState {
  const saved: RuntimeSettings = {
    administrators: [],
    inferred: "observe",
    publicBaseUrl: "",
    maxWorkers: 10,
    humanReservedSlots: 1,
    backgroundLimitMinutes: 30,
    autoMerge: false,
    autoMergeMaxLines: 200,
    uiVideoDemo: false,
    autoArchiveWorkers: false,
    deliveryMaxAttempts: 3,
    deliveryRetryCeilingSeconds: 60,
    memoryMaxTotalChars: 8000,
    memoryMaxEntries: 40,
    memoryMaxEntryChars: 200,
  };
  return {
    navigation: {
      page: "overview",
      ticketId: null,
      returnTo: "overview",
    },
    overview: { view: "needs-action" },
    activity: { subTab: "trigger" },
    channel: { selected: null },
    chat: {
      selected: null,
      channelFilter: "all",
      scopeFilter: "group",
      query: "",
      subTab: "messages",
    },
    setting: { section: "general", saved, draft: { ...saved }, notice: null, invalid: false },
    ticket: {
      viewMode: "board",
      fullscreen: false,
      openFilter: null,
      filters: { query: "", channel: "all", projectId: "all", status: "all", showCancelled: false },
    },
    trigger: {
      selectedId: null,
      focusTriggerId: null,
      openFilter: null,
      filters: { query: "", channel: "all", status: "all", kind: "all", mentionedOnly: false },
    },
    graph: { zoom: 1, x: 0, y: 0, selectedId: null, fullscreen: false },
  };
}

function cloneState(s: AppStoreState): AppStoreState {
  return {
    navigation: { ...s.navigation },
    overview: { ...s.overview },
    activity: { ...s.activity },
    channel: { ...s.channel },
    chat: { ...s.chat },
    setting: {
      ...s.setting,
      saved: { ...s.setting.saved, administrators: [...s.setting.saved.administrators] },
      draft: { ...s.setting.draft, administrators: [...s.setting.draft.administrators] },
    },
    ticket: { ...s.ticket, filters: { ...s.ticket.filters } },
    trigger: { ...s.trigger, filters: { ...s.trigger.filters } },
    graph: { ...s.graph },
  };
}

export function createAppStore() {
  const state = signal<AppStoreState>(initialState());

  const mutate = (fn: (draft: AppStoreState) => void) => {
    state.update((prev) => {
      const next = cloneState(prev);
      fn(next);
      return next;
    });
  };

  const actions = {
    receiveGeneralSettings: (administrators: string[]) => mutate((draft) => {
      draft.setting.saved.administrators = [...administrators];
      draft.setting.draft.administrators = [...administrators];
      draft.setting.invalid = false;
      draft.setting.notice = "saved";
    }),
    receiveSettings: (value: RuntimeSettings, section: "runtime" | "execution" | "delivery") => mutate((draft) => {
      draft.setting.saved = { ...value, administrators: [...value.administrators] };
      for (const key of GROUPS[section])
        Object.assign(draft.setting.draft, { [key]: value[key] });
      draft.setting.draft.administrators = [...value.administrators];
      draft.setting.invalid = false;
      draft.setting.notice = "saved";
    }),
    syncHash: (_hash: string) => {},
    go: (page: Page) => mutate((draft) => {
      let targetPage: Page = page;
      if (page === "chat" || page === "trigger") {
        draft.activity.subTab = page;
        targetPage = "activity";
      } else if (page === "trigger/detail") {
        draft.activity.subTab = "trigger";
      }
      draft.navigation.page = targetPage;
      draft.ticket.openFilter = null;
      draft.trigger.openFilter = null;
      draft.trigger.focusTriggerId = null;
      draft.graph.fullscreen = false;
      draft.ticket.fullscreen = false;
      if (targetPage !== "ticket/detail" && targetPage !== "result/detail")
        draft.navigation.ticketId = null;
      if (targetPage !== "channel/detail")
        draft.channel.selected = null;
    }),
    setActivitySubTab: (subTab: ActivitySubTab) => mutate((draft) => {
      draft.activity.subTab = subTab;
    }),
    setOverviewView: (view: OverviewView) => mutate((draft) => {
      draft.overview.view = view;
      if (view !== "hierarchy")
        draft.graph.fullscreen = false;
    }),
    openChannel: (id: string) => mutate((draft) => {
      draft.channel.selected = id;
      draft.navigation.ticketId = null;
      draft.graph.fullscreen = false;
      draft.ticket.fullscreen = false;
      draft.navigation.page = "channel/detail";
    }),
    openTicket: (id: string) => mutate((draft) => {
      if (draft.navigation.page !== "ticket/detail" && draft.navigation.page !== "result/detail")
        draft.navigation.returnTo = toReturnPage(draft.navigation.page);
      draft.navigation.ticketId = id;
      draft.channel.selected = null;
      draft.graph.fullscreen = false;
      draft.ticket.fullscreen = false;
      draft.navigation.page = "ticket/detail";
    }),
    openResult: (id: string) => mutate((draft) => {
      if (draft.navigation.page !== "ticket/detail" && draft.navigation.page !== "result/detail")
        draft.navigation.returnTo = toReturnPage(draft.navigation.page);
      draft.navigation.ticketId = id;
      draft.channel.selected = null;
      draft.graph.fullscreen = false;
      draft.ticket.fullscreen = false;
      draft.navigation.page = "result/detail";
    }),
    openThread: (id: string) => mutate((draft) => {
      draft.activity.subTab = "trigger";
      draft.trigger.selectedId = id;
      draft.trigger.focusTriggerId = null;
      draft.navigation.ticketId = null;
      draft.channel.selected = null;
      draft.graph.fullscreen = false;
      draft.ticket.fullscreen = false;
      draft.navigation.page = "trigger/detail";
    }),
    openTriggerDelivery: (threadId: string, triggerId: string) => mutate((draft) => {
      draft.activity.subTab = "trigger";
      draft.trigger.selectedId = threadId;
      draft.trigger.focusTriggerId = triggerId;
      draft.navigation.ticketId = null;
      draft.channel.selected = null;
      draft.graph.fullscreen = false;
      draft.ticket.fullscreen = false;
      draft.navigation.page = "trigger/detail";
    }),
    setTicketViewMode: (viewMode: TicketViewMode) => mutate((draft) => {
      draft.ticket.viewMode = viewMode;
      if (viewMode === "board")
        draft.ticket.filters.status = "all";
    }),
    setTicketFullscreen: (fullscreen: boolean) => mutate((draft) => {
      draft.ticket.fullscreen = fullscreen;
      if (fullscreen)
        draft.graph.fullscreen = false;
    }),
    setTicketFilterMenu: (filter: "channel" | "projectId" | null) => mutate((draft) => {
      draft.ticket.openFilter = filter;
    }),
    setTicketFilters: (filters: Partial<TicketFilters>) => mutate((draft) => {
      Object.assign(draft.ticket.filters, filters);
      draft.ticket.openFilter = null;
    }),
    resetTicketFilters: () => mutate((draft) => {
      draft.ticket.openFilter = null;
      draft.ticket.filters = { query: "", channel: "all", projectId: "all", status: "all", showCancelled: false };
    }),
    setTriggerFilterMenu: (filter: "channel" | "kind" | "status" | null) => mutate((draft) => {
      draft.trigger.openFilter = filter;
    }),
    setTriggerFilters: (filters: Partial<Filters>) => mutate((draft) => {
      Object.assign(draft.trigger.filters, filters);
      draft.trigger.openFilter = null;
    }),
    resetTriggerFilters: () => mutate((draft) => {
      draft.trigger.openFilter = null;
      draft.trigger.filters = { query: "", channel: "all", status: "all", kind: "all", mentionedOnly: false };
    }),
    clearSettingNotice: () => mutate((draft) => {
      draft.setting.notice = null;
    }),
    setSettingSection: (section: Section) => mutate((draft) => {
      draft.setting.section = section;
      draft.setting.invalid = false;
      draft.setting.notice = null;
    }),
    editSettings: (patch: Partial<RuntimeSettings>) => mutate((draft) => {
      Object.assign(draft.setting.draft, patch);
      if (patch.autoMerge === false && !validSettings({ ...draft.setting.saved, autoMergeMaxLines: draft.setting.draft.autoMergeMaxLines }))
        draft.setting.draft.autoMergeMaxLines = draft.setting.saved.autoMergeMaxLines;
      draft.setting.invalid = false;
      draft.setting.notice = null;
    }),
    resetSettings: (section: "runtime" | "execution" | "delivery") => mutate((draft) => {
      for (const key of GROUPS[section])
        Object.assign(draft.setting.draft, { [key]: draft.setting.saved[key] });
      draft.setting.invalid = false;
      draft.setting.notice = null;
    }),
    zoomGraph: (delta: number) => mutate((draft) => {
      draft.graph.zoom = Math.max(AGENT_GRAPH.zoomMin, Math.min(AGENT_GRAPH.zoomMax, draft.graph.zoom + delta));
    }),
    setGraphView: (view: { zoom: number; x: number; y: number }) => mutate((draft) => {
      draft.graph.zoom = Math.max(AGENT_GRAPH.zoomMin, Math.min(AGENT_GRAPH.zoomMax, view.zoom));
      draft.graph.x = view.x;
      draft.graph.y = view.y;
    }),
    panGraph: (x: number, y: number) => mutate((draft) => {
      draft.graph.x += x;
      draft.graph.y += y;
    }),
    setGraphFullscreen: (fullscreen: boolean) => mutate((draft) => {
      draft.graph.fullscreen = fullscreen;
      if (fullscreen)
        draft.ticket.fullscreen = false;
    }),
    selectAgent: (id: string | null) => mutate((draft) => {
      draft.graph.selectedId = id;
    }),
    selectChatRoom: (room: { channelId: MessagingChannelId; chatId: string } | null) => mutate((draft) => {
      draft.chat.selected = room;
    }),
    setChatFilters: (patch: Partial<{ channelFilter: "all" | MessagingChannelId; scopeFilter: "group" | "all"; query: string }>) => mutate((draft) => {
      Object.assign(draft.chat, patch);
    }),
    setChatSubTab: (subTab: ChatDetailSubTab) => mutate((draft) => {
      draft.chat.subTab = subTab;
    }),
  };

  return {
    state,
    useStore: <S,>(select: (s: AppStoreState) => S): S => select(state()),
    actions,
  };
}

export type AppStore = ReturnType<typeof createAppStore>;
export type AppStoreActions = AppStore["actions"];
