import { QueryClient } from "nsh-query";
import type { DshStore } from "../../../../client/shared/app-store";
import type { JsonValue } from "../../../../client/shared/contracts/models";

export const supermeshQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

export const queryKeys = {
  project: ["supermesh", "project"] as const,
  repository: ["supermesh", "repository"] as const,
  ticket: ["supermesh", "ticket"] as const,
  ticketPage: (page: number, pageSize: number, filters?: unknown) =>
    filters ? ["supermesh", "ticket", "page", page, pageSize, filters] as const : ["supermesh", "ticket", "page", page, pageSize] as const,
  ticketBoard: (status: string, filters?: unknown) =>
    ["supermesh", "ticket", "board", status, filters ?? {}] as const,
  ticketCount: ["supermesh", "ticket", "count"] as const,
  ticketCountFiltered: (filters: unknown) => ["supermesh", "ticket", "count", filters] as const,
  ticketDetail: (id: string) => ["supermesh", "ticket", id] as const,
  ticketResult: (id: string) => ["supermesh", "ticket", id, "result"] as const,
  topic: ["supermesh", "topic"] as const,
  topicPage: (page: number, pageSize: number, filters: unknown) =>
    ["supermesh", "topic", "page", page, pageSize, filters] as const,
  topicCount: (filters?: unknown) => ["supermesh", "topic", "count", filters ?? {}] as const,
  topicDetail: (id: string) => ["supermesh", "topic", "detail", id] as const,
  image: (path: string) => ["supermesh", "image", path] as const,
  triggerStats: ["supermesh", "trigger", "stats"] as const,
  triggerDisposition: ["supermesh", "trigger", "disposition"] as const,
  node: ["supermesh", "node"] as const,
  edge: ["supermesh", "edge"] as const,
  group: ["supermesh", "group"] as const,
  worker: ["supermesh", "worker"] as const,
  status: ["supermesh", "status"] as const,
  pending: ["supermesh", "pending"] as const,
  deliveryBlocked: ["supermesh", "delivery", "blocked"] as const,
  channel: ["supermesh", "channel"] as const,
  channelAuth: (id: string, authId: string) => ["supermesh", "channel", id, "auth", authId] as const,
  chatAdminBind: (channelId?: string) =>
    channelId ? ["supermesh", "chat", "admin-bind", channelId] as const : ["supermesh", "chat", "admin-bind"] as const,
  chatRooms: (filters?: unknown) =>
    filters ? ["supermesh", "chat", "rooms", filters] as const : ["supermesh", "chat", "rooms"] as const,
  chatRoomDetail: (channelId: string, chatId: string, filters?: unknown) =>
    ["supermesh", "chat", "room", channelId, chatId, filters ?? {}] as const,
  setting: ["supermesh", "setting"] as const,
  mainAgent: ["supermesh", "main-agent"] as const,
  mainAgentMemory: (id: string) => ["supermesh", "main-agent", id, "memory"] as const,
  agentModel: ["supermesh", "agent", "model"] as const,
  agentModelCatalog: ["supermesh", "agent", "model", "catalog"] as const,
  agentPreset: ["supermesh", "agent", "preset"] as const,
  sessionRole: ["supermesh", "session", "role"] as const,
  administrator: ["supermesh", "administrator"] as const,
};

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export function withQuery(base: string, params?: Record<string, string | number | boolean | undefined | null>): string {
  if (!params) return base;
  const pairs: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return pairs.length ? `${base}?${pairs.join("&")}` : base;
}

export async function smRequest<T = any>(
  store: DshStore,
  method: HttpMethod,
  path: string,
  body?: unknown,
): Promise<T> {
  return store.requestAsync<T>("dsh/http", {
    method,
    path,
    ...(body !== undefined ? { body: body as JsonValue } : {}),
  });
}

// Generic loose types matching dsh-supermesh server API responses
export interface SmStatus {
  state?: "idle" | "queued" | "running" | "delivery_failed" | string;
  reason?: string | null;
  runningWorkers?: number;
  queuedTickets?: number;
  [k: string]: any;
}

export interface SmChannel {
  id: string;
  kind?: string;
  name: string;
  category?: "chat" | "git" | "bot" | string;
  status?: string;
  enabled?: boolean;
  host?: string | null;
  mainAgentId?: string | null;
  supportsMultiInstance?: boolean;
  administrators?: string[];
  configuration?: Record<string, any>;
  [k: string]: any;
}

export interface SmTicketCounts {
  all?: number;
  queued?: number;
  running?: number;
  ready?: number;
  done?: number;
  cancelled?: number;
  [k: string]: any;
}

export interface SmPending {
  pendingAsks?: any[];
  readyResults?: any[];
  [k: string]: any;
}

export interface SmNode {
  id: string;
  kind: string;
  label?: string | null;
  status?: string;
  projectId?: string | null;
  ticketId?: string | null;
  sessionId?: string | null;
  [k: string]: any;
}

export interface SmEdge {
  id?: string;
  source?: string;
  target?: string;
  from?: string;
  to?: string;
  kind?: string;
  label?: string;
  [k: string]: any;
}

export interface SmGroup {
  id: string;
  name?: string;
  label?: string;
  nodeIds?: string[];
  [k: string]: any;
}

export interface SmRepository {
  id: string;
  name: string;
  slug?: string;
  directory?: string;
  remoteUrl?: string | null;
  defaultBranch?: string;
  projectId?: string | null;
  [k: string]: any;
}

export interface SmProject {
  id: string;
  name: string;
  isGroup?: number | boolean;
  enabled?: boolean;
  available?: boolean;
  mainAgentId?: string | null;
  repositories?: SmRepository[];
  [k: string]: any;
}

export interface SmMainAgent {
  id: string;
  name: string;
  enabled?: boolean;
  isDefault?: boolean;
  description?: string | null;
  [k: string]: any;
}

export interface SmSettings {
  administrators?: string[];
  inferred?: "off" | "observe" | "auto" | string;
  publicBaseUrl?: string | null;
  maxWorkers?: number;
  humanReservedSlots?: number;
  backgroundLimitMinutes?: number;
  autoMerge?: boolean;
  autoMergeMaxLines?: number;
  uiVideoDemo?: boolean;
  autoArchiveWorkers?: boolean;
  inboxPush?: boolean;
  deliveryMaxAttempts?: number;
  deliveryRetryCeilingSeconds?: number;
  memoryLimits?: { maxTotalChars?: number; maxEntries?: number; maxEntryChars?: number };
  [k: string]: any;
}

export function asArray<T = any>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? "");
}

// API functions
export const api = {
  // Status & Overview
  getStatus: (s: DshStore) => smRequest<SmStatus>(s, "GET", "/api/supermesh/status"),
  getPending: (s: DshStore) => smRequest<SmPending>(s, "GET", "/api/supermesh/pending"),
  getNodes: (s: DshStore) => smRequest<SmNode[]>(s, "GET", "/api/supermesh/node"),
  getEdges: (s: DshStore) => smRequest<SmEdge[]>(s, "GET", "/api/supermesh/edge"),
  getGroups: (s: DshStore) => smRequest<SmGroup[]>(s, "GET", "/api/supermesh/group"),
  getWorkers: (s: DshStore) => smRequest<any[]>(s, "GET", "/api/supermesh/worker"),
  getBlockedDeliveries: (s: DshStore) => smRequest<any>(s, "GET", "/api/supermesh/delivery/blocked"),
  ackDelivery: (s: DshStore, body: Record<string, unknown>) =>
    smRequest(s, "POST", "/api/supermesh/delivery/ack", body),
  answerAsk: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "POST", `/api/supermesh/ask/${encodeURIComponent(id)}/answer`, body),

  // Tickets & Results
  getTickets: (s: DshStore, params?: Record<string, string | number | boolean | undefined>) =>
    smRequest<any>(s, "GET", withQuery("/api/supermesh/ticket", params)),
  getTicketCounts: (s: DshStore, params?: Record<string, string | number | boolean | undefined>) =>
    smRequest<SmTicketCounts>(s, "GET", withQuery("/api/supermesh/ticket/count", params)),
  getTicketDetail: (s: DshStore, id: string) =>
    smRequest<any>(s, "GET", `/api/supermesh/ticket/${encodeURIComponent(id)}`),
  patchTicket: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "PATCH", `/api/supermesh/ticket/${encodeURIComponent(id)}`, body),
  getTicketResult: (s: DshStore, id: string) =>
    smRequest<any>(s, "GET", `/api/supermesh/ticket/${encodeURIComponent(id)}/result`),
  mergeTicket: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "POST", `/api/supermesh/ticket/${encodeURIComponent(id)}/merge`, body),
  rejectTicket: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "POST", `/api/supermesh/ticket/${encodeURIComponent(id)}/reject`, body),
  acceptTicket: (s: DshStore, id: string) =>
    smRequest(s, "POST", `/api/supermesh/ticket/${encodeURIComponent(id)}/accept`, {}),
  exportTicket: (s: DshStore, id: string) =>
    smRequest<any>(s, "POST", `/api/supermesh/ticket/${encodeURIComponent(id)}/export`, {}),
  authorizeTicket: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "POST", `/api/supermesh/ticket/${encodeURIComponent(id)}/authorization`, body),
  postTicketTimeline: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "POST", `/api/supermesh/ticket/${encodeURIComponent(id)}/timeline`, body),

  // Activity (Triggers & Chat)
  getTopics: (s: DshStore, params?: Record<string, string | number | boolean | undefined>) =>
    smRequest<any>(s, "GET", withQuery("/api/supermesh/topic", params)),
  getTopicCount: (s: DshStore, params?: Record<string, string | number | boolean | undefined>) =>
    smRequest<any>(s, "GET", withQuery("/api/supermesh/topic/count", params)),
  getTopicDetail: (s: DshStore, params: { id: string } & Record<string, string | number | undefined>) =>
    smRequest<any>(s, "GET", withQuery("/api/supermesh/topic/detail", params)),
  getImageDataUrl: (s: DshStore, path: string) =>
    smRequest<{ dataUrl?: string }>(s, "GET", path),
  getTriggerStats: (s: DshStore, params?: Record<string, string | number | boolean | undefined>) =>
    smRequest<any>(s, "GET", withQuery("/api/supermesh/trigger/stats", params)),
  getTriggerDisposition: (s: DshStore, params?: Record<string, string | number | undefined>) =>
    smRequest<any>(s, "GET", withQuery("/api/supermesh/trigger/disposition", params)),
  getChatRooms: (s: DshStore, params?: Record<string, string | number | boolean | undefined>) =>
    smRequest<any>(s, "GET", withQuery("/api/supermesh/chat/room", params)),
  getChatRoomDetail: (
    s: DshStore,
    channelId: string,
    chatId: string,
    params?: Record<string, string | number | boolean | undefined>,
  ) =>
    smRequest<any>(
      s,
      "GET",
      withQuery(`/api/supermesh/chat/room/${encodeURIComponent(channelId)}/${encodeURIComponent(chatId)}`, params),
    ),
  observeChatRoom: (s: DshStore, channelId: string, chatId: string) =>
    smRequest<any>(
      s,
      "POST",
      `/api/supermesh/chat/room/${encodeURIComponent(channelId)}/${encodeURIComponent(chatId)}/observe`,
      {},
    ),
  patchObserverCriteria: (s: DshStore, body: Record<string, unknown>) =>
    smRequest(s, "PATCH", "/api/supermesh/chat/observer/criteria", body),

  // Channels
  getChannels: (s: DshStore) => smRequest<SmChannel[]>(s, "GET", "/api/supermesh/channel"),
  createChannel: (s: DshStore, body: Record<string, unknown>) =>
    smRequest<any>(s, "POST", "/api/supermesh/channel", body),
  deleteChannel: (s: DshStore, id: string) =>
    smRequest(s, "DELETE", `/api/supermesh/channel/${encodeURIComponent(id)}`),
  putChannelConfig: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "PUT", `/api/supermesh/channel/${encodeURIComponent(id)}/configuration`, body),
  putChannelAdmins: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "PUT", `/api/supermesh/channel/${encodeURIComponent(id)}/administrators`, body),
  deleteChannelCredential: (s: DshStore, id: string) =>
    smRequest(s, "DELETE", `/api/supermesh/channel/${encodeURIComponent(id)}/credential`),
  startChannelAuth: (s: DshStore, id: string, body: Record<string, unknown> = {}) =>
    smRequest<any>(s, "POST", `/api/supermesh/channel/${encodeURIComponent(id)}/authentication`, body),
  pollChannelAuth: (s: DshStore, id: string, authId: string) =>
    smRequest<any>(s, "GET", `/api/supermesh/channel/${encodeURIComponent(id)}/authentication/${encodeURIComponent(authId)}`),
  getAdminBinds: (s: DshStore, channelId?: string) =>
    smRequest<any>(s, "GET", withQuery("/api/supermesh/chat/admin-bind", channelId ? { channelId } : undefined)),
  createAdminBind: (s: DshStore, body: Record<string, unknown>) =>
    smRequest<any>(s, "POST", "/api/supermesh/chat/admin-bind", body),
  deleteAdminBind: (s: DshStore, id: string) =>
    smRequest(s, "DELETE", `/api/supermesh/chat/admin-bind/${encodeURIComponent(id)}`),

  // Projects & Repositories
  getProjects: (s: DshStore) => smRequest<SmProject[]>(s, "GET", "/api/supermesh/project"),
  syncProjects: (s: DshStore) => smRequest<any>(s, "POST", "/api/supermesh/project/sync", {}),
  createProject: (s: DshStore, body: Record<string, unknown>) =>
    smRequest<any>(s, "POST", "/api/supermesh/project", body),
  patchProject: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "PATCH", `/api/supermesh/project/${encodeURIComponent(id)}`, body),
  deleteProject: (s: DshStore, id: string) =>
    smRequest(s, "DELETE", `/api/supermesh/project/${encodeURIComponent(id)}`),
  openProjectSession: (s: DshStore, id: string) =>
    smRequest<{ sessionId?: string; message?: string }>(s, "PUT", `/api/supermesh/project/${encodeURIComponent(id)}/session`, {}),
  createRepository: (s: DshStore, body: Record<string, unknown>) =>
    smRequest<any>(s, "POST", "/api/supermesh/repository", body),
  patchRepository: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "PATCH", `/api/supermesh/repository/${encodeURIComponent(id)}`, body),
  deleteRepository: (s: DshStore, id: string) =>
    smRequest(s, "DELETE", `/api/supermesh/repository/${encodeURIComponent(id)}`),

  // Settings & Agents & Sessions
  getSettings: (s: DshStore) => smRequest<SmSettings>(s, "GET", "/api/supermesh/setting"),
  patchSettings: (s: DshStore, body: Record<string, unknown>) =>
    smRequest<SmSettings>(s, "PATCH", "/api/supermesh/setting", body),
  getMainAgents: (s: DshStore) => smRequest<SmMainAgent[]>(s, "GET", "/api/supermesh/main-agent"),
  createMainAgent: (s: DshStore, body: Record<string, unknown>) =>
    smRequest<any>(s, "POST", "/api/supermesh/main-agent", body),
  patchMainAgent: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "PATCH", `/api/supermesh/main-agent/${encodeURIComponent(id)}`, body),
  deleteMainAgent: (s: DshStore, id: string) =>
    smRequest(s, "DELETE", `/api/supermesh/main-agent/${encodeURIComponent(id)}`),
  getMainAgentMemory: (s: DshStore, id: string) =>
    smRequest<any>(s, "GET", `/api/supermesh/main-agent/${encodeURIComponent(id)}/memory`),
  putMainAgentMemory: (s: DshStore, id: string, body: Record<string, unknown>) =>
    smRequest(s, "PUT", `/api/supermesh/main-agent/${encodeURIComponent(id)}/memory`, body),
  getAgentModels: (s: DshStore) => smRequest<any>(s, "GET", "/api/supermesh/agent/model"),
  patchAgentModel: (s: DshStore, body: Record<string, unknown>) =>
    smRequest(s, "PATCH", "/api/supermesh/agent/model", body),
  getAgentModelCatalog: (s: DshStore) => smRequest<any>(s, "GET", "/api/supermesh/agent/model/catalog"),
  getAgentPresets: (s: DshStore) => smRequest<any>(s, "GET", "/api/supermesh/agent/preset"),
  patchAgentPreset: (s: DshStore, body: Record<string, unknown>) =>
    smRequest(s, "PATCH", "/api/supermesh/agent/preset", body),
  openOrchestratorSession: (s: DshStore, body: { mainAgentId?: string; role?: "reception" | "orchestrator" }) =>
    smRequest<{ sessionId?: string; message?: string }>(s, "PUT", "/api/supermesh/session/orchestrator", body),
  getSessionRoles: (s: DshStore) => smRequest<{ sessions?: any[] }>(s, "GET", "/api/supermesh/session/role"),
  getAdministrators: (s: DshStore) => smRequest<any[]>(s, "GET", "/api/supermesh/administrator"),
};

export function invalidateTickets(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.ticket }),
    qc.invalidateQueries({ queryKey: queryKeys.ticketCount }),
    qc.invalidateQueries({ queryKey: queryKeys.pending }),
    qc.invalidateQueries({ queryKey: queryKeys.node }),
    qc.invalidateQueries({ queryKey: queryKeys.status }),
  ]);
}
