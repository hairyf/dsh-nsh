/*
 * 1:1 adapted from omdsh-dev/dsh-supermesh src/client/apis/index.ts
 * Routes every /api/supermesh/* request through DSH host RPC (dsh/http).
 */

import type * as Types from "./index.type";
import type { DshStore } from "../../../../../client/shared/app-store";
import type { JsonValue } from "../../../../../client/shared/contracts/models";

let activeStore: DshStore | null = null;

export function bindSupermeshStore(store: DshStore): void {
  activeStore = store;
}

export function getBoundSupermeshStore(): DshStore | null {
  return activeStore;
}

async function dshFetch<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  if (!activeStore) throw new Error("Supermesh DshStore is not bound");
  return activeStore.requestAsync<T>("dsh/http", {
    method,
    path,
    ...(body !== undefined ? { body: body as JsonValue } : {}),
  });
}

function buildQuery(query?: Record<string, unknown>): string {
  if (!query) return "";
  const pairs: string[] = [];
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return pairs.length ? `?${pairs.join("&")}` : "";
}

export async function getApiSupermeshImageDataUrl(path: string): Promise<{ dataUrl?: string }> {
  return dshFetch<{ dataUrl?: string }>("GET", path);
}

/** @method get */
export async function getApiSupermeshProject(config?: RequestInit): Promise<Types.GetApiSupermeshProjectResponse> {
  return dshFetch<Types.GetApiSupermeshProjectResponse>("GET", "/api/supermesh/project");
}

/** @method post */
export async function postApiSupermeshProject(body: Types.PostApiSupermeshProjectBody, config?: RequestInit): Promise<Types.PostApiSupermeshProjectResponse> {
  return dshFetch<Types.PostApiSupermeshProjectResponse>("POST", "/api/supermesh/project", body);
}

/** @method post */
export async function postApiSupermeshProjectSync(config?: RequestInit): Promise<Types.PostApiSupermeshProjectSyncResponse> {
  return dshFetch<Types.PostApiSupermeshProjectSyncResponse>("POST", "/api/supermesh/project/sync");
}

/** @method delete */
export async function deleteApiSupermeshProjectId(paths: Types.DeleteApiSupermeshProjectidPath, config?: RequestInit): Promise<Types.DeleteApiSupermeshProjectidResponse> {
  return dshFetch<Types.DeleteApiSupermeshProjectidResponse>("DELETE", `/api/supermesh/project/${paths.id}`);
}

/** @method patch */
export async function patchApiSupermeshProjectId(paths: Types.PatchApiSupermeshProjectidPath, body: Types.PatchApiSupermeshProjectidBody, config?: RequestInit): Promise<Types.PatchApiSupermeshProjectidResponse> {
  return dshFetch<Types.PatchApiSupermeshProjectidResponse>("PATCH", `/api/supermesh/project/${paths.id}`, body);
}

/** @method put */
export async function putApiSupermeshProjectIdSession(paths: Types.PutApiSupermeshProjectidSessionPath, config?: RequestInit): Promise<Types.PutApiSupermeshProjectidSessionResponse> {
  return dshFetch<Types.PutApiSupermeshProjectidSessionResponse>("PUT", `/api/supermesh/project/${paths.id}/session`);
}

/** @method post */
export async function postApiSupermeshRepository(body: Types.PostApiSupermeshRepositoryBody, config?: RequestInit): Promise<Types.PostApiSupermeshRepositoryResponse> {
  return dshFetch<Types.PostApiSupermeshRepositoryResponse>("POST", "/api/supermesh/repository", body);
}

/** @method delete */
export async function deleteApiSupermeshRepositoryId(paths: Types.DeleteApiSupermeshRepositoryidPath, config?: RequestInit): Promise<Types.DeleteApiSupermeshRepositoryidResponse> {
  return dshFetch<Types.DeleteApiSupermeshRepositoryidResponse>("DELETE", `/api/supermesh/repository/${paths.id}`);
}

/** @method patch */
export async function patchApiSupermeshRepositoryId(paths: Types.PatchApiSupermeshRepositoryidPath, body: Types.PatchApiSupermeshRepositoryidBody, config?: RequestInit): Promise<Types.PatchApiSupermeshRepositoryidResponse> {
  return dshFetch<Types.PatchApiSupermeshRepositoryidResponse>("PATCH", `/api/supermesh/repository/${paths.id}`, body);
}

/** @method get */
export async function getApiSupermeshTicket(query?: Types.GetApiSupermeshTicketQuery, config?: RequestInit): Promise<Types.GetApiSupermeshTicketResponse> {
  return dshFetch<Types.GetApiSupermeshTicketResponse>("GET", `/api/supermesh/ticket${buildQuery(query as Record<string, unknown>)}`);
}

/** @method get */
export async function getApiSupermeshTicketCount(query?: Types.GetApiSupermeshTicketCountQuery, config?: RequestInit): Promise<Types.GetApiSupermeshTicketCountResponse> {
  return dshFetch<Types.GetApiSupermeshTicketCountResponse>("GET", `/api/supermesh/ticket/count${buildQuery(query as Record<string, unknown>)}`);
}

/** @method get */
export async function getApiSupermeshTicketCurrent(config?: RequestInit): Promise<Types.GetApiSupermeshTicketCurrentResponse> {
  return dshFetch<Types.GetApiSupermeshTicketCurrentResponse>("GET", "/api/supermesh/ticket/current");
}

/** @method get */
export async function getApiSupermeshTicketId(paths: Types.GetApiSupermeshTicketidPath, config?: RequestInit): Promise<Types.GetApiSupermeshTicketidResponse> {
  return dshFetch<Types.GetApiSupermeshTicketidResponse>("GET", `/api/supermesh/ticket/${paths.id}`);
}

/** @method patch */
export async function patchApiSupermeshTicketId(paths: Types.PatchApiSupermeshTicketidPath, body: Types.PatchApiSupermeshTicketidBody, config?: RequestInit): Promise<Types.PatchApiSupermeshTicketidResponse> {
  return dshFetch<Types.PatchApiSupermeshTicketidResponse>("PATCH", `/api/supermesh/ticket/${paths.id}`, body);
}

/** @method get */
export async function getApiSupermeshTicketIdResult(paths: Types.GetApiSupermeshTicketidResultPath, config?: RequestInit): Promise<Types.GetApiSupermeshTicketidResultResponse> {
  return dshFetch<Types.GetApiSupermeshTicketidResultResponse>("GET", `/api/supermesh/ticket/${paths.id}/result`);
}

/** @method post */
export async function postApiSupermeshTicketIdExport(paths: Types.PostApiSupermeshTicketidExportPath, config?: RequestInit): Promise<Types.PostApiSupermeshTicketidExportResponse> {
  return dshFetch<Types.PostApiSupermeshTicketidExportResponse>("POST", `/api/supermesh/ticket/${paths.id}/export`);
}

/** @method post */
export async function postApiSupermeshTicketIdMerge(paths: Types.PostApiSupermeshTicketidMergePath, body: Types.PostApiSupermeshTicketidMergeBody, config?: RequestInit): Promise<Types.PostApiSupermeshTicketidMergeResponse> {
  return dshFetch<Types.PostApiSupermeshTicketidMergeResponse>("POST", `/api/supermesh/ticket/${paths.id}/merge`, body);
}

/** @method post */
export async function postApiSupermeshTicketIdReject(paths: Types.PostApiSupermeshTicketidRejectPath, body: Types.PostApiSupermeshTicketidRejectBody, config?: RequestInit): Promise<Types.PostApiSupermeshTicketidRejectResponse> {
  return dshFetch<Types.PostApiSupermeshTicketidRejectResponse>("POST", `/api/supermesh/ticket/${paths.id}/reject`, body);
}

/** @method post */
export async function postApiSupermeshTicketIdAccept(paths: Types.PostApiSupermeshTicketidAcceptPath, config?: RequestInit): Promise<Types.PostApiSupermeshTicketidAcceptResponse> {
  return dshFetch<Types.PostApiSupermeshTicketidAcceptResponse>("POST", `/api/supermesh/ticket/${paths.id}/accept`);
}

/** @method post */
export async function postApiSupermeshTicketIdTimeline(paths: Types.PostApiSupermeshTicketidTimelinePath, body: Types.PostApiSupermeshTicketidTimelineBody, config?: RequestInit): Promise<Types.PostApiSupermeshTicketidTimelineResponse> {
  return dshFetch<Types.PostApiSupermeshTicketidTimelineResponse>("POST", `/api/supermesh/ticket/${paths.id}/timeline`, body);
}

/** @method post */
export async function postApiSupermeshTicketIdAuthorization(paths: Types.PostApiSupermeshTicketidAuthorizationPath, body: Types.PostApiSupermeshTicketidAuthorizationBody, config?: RequestInit): Promise<Types.PostApiSupermeshTicketidAuthorizationResponse> {
  return dshFetch<Types.PostApiSupermeshTicketidAuthorizationResponse>("POST", `/api/supermesh/ticket/${paths.id}/authorization`, body);
}

/** @method get */
export async function getApiSupermeshAdministrator(config?: RequestInit): Promise<Types.GetApiSupermeshAdministratorResponse> {
  return dshFetch<Types.GetApiSupermeshAdministratorResponse>("GET", "/api/supermesh/administrator");
}

/** @method post */
export async function postApiSupermeshAskIdAnswer(paths: Types.PostApiSupermeshAskidAnswerPath, body: Types.PostApiSupermeshAskidAnswerBody, config?: RequestInit): Promise<Types.PostApiSupermeshAskidAnswerResponse> {
  return dshFetch<Types.PostApiSupermeshAskidAnswerResponse>("POST", `/api/supermesh/ask/${paths.id}/answer`, body);
}

/** @method get */
export async function getApiSupermeshWorker(config?: RequestInit): Promise<Types.GetApiSupermeshWorkerResponse> {
  return dshFetch<Types.GetApiSupermeshWorkerResponse>("GET", "/api/supermesh/worker");
}

/** @method get */
export async function getApiSupermeshScope(config?: RequestInit): Promise<Types.GetApiSupermeshScopeResponse> {
  return dshFetch<Types.GetApiSupermeshScopeResponse>("GET", "/api/supermesh/scope");
}

/** @method get */
export async function getApiSupermeshNode(config?: RequestInit): Promise<Types.GetApiSupermeshNodeResponse> {
  return dshFetch<Types.GetApiSupermeshNodeResponse>("GET", "/api/supermesh/node");
}

/** @method get */
export async function getApiSupermeshEdge(config?: RequestInit): Promise<Types.GetApiSupermeshEdgeResponse> {
  return dshFetch<Types.GetApiSupermeshEdgeResponse>("GET", "/api/supermesh/edge");
}

/** @method get */
export async function getApiSupermeshGroup(config?: RequestInit): Promise<Types.GetApiSupermeshGroupResponse> {
  return dshFetch<Types.GetApiSupermeshGroupResponse>("GET", "/api/supermesh/group");
}

/** @method get */
export async function getApiSupermeshStatus(config?: RequestInit): Promise<Types.GetApiSupermeshStatusResponse> {
  return dshFetch<Types.GetApiSupermeshStatusResponse>("GET", "/api/supermesh/status");
}

/** @method get */
export async function getApiSupermeshMessage(config?: RequestInit): Promise<Types.GetApiSupermeshMessageResponse> {
  return dshFetch<Types.GetApiSupermeshMessageResponse>("GET", "/api/supermesh/message");
}

/** @method get */
export async function getApiSupermeshPending(config?: RequestInit): Promise<Types.GetApiSupermeshPendingResponse> {
  return dshFetch<Types.GetApiSupermeshPendingResponse>("GET", "/api/supermesh/pending");
}

/** @method get */
export async function getApiSupermeshDelivery(config?: RequestInit): Promise<Types.GetApiSupermeshDeliveryResponse> {
  return dshFetch<Types.GetApiSupermeshDeliveryResponse>("GET", "/api/supermesh/delivery");
}

/** @method get */
export async function getApiSupermeshDeliveryBlocked(config?: RequestInit): Promise<Types.GetApiSupermeshDeliveryBlockedResponse> {
  return dshFetch<Types.GetApiSupermeshDeliveryBlockedResponse>("GET", "/api/supermesh/delivery/blocked");
}

/** @method post */
export async function postApiSupermeshDeliveryAck(body: Types.PostApiSupermeshDeliveryAckBody, config?: RequestInit): Promise<Types.PostApiSupermeshDeliveryAckResponse> {
  return dshFetch<Types.PostApiSupermeshDeliveryAckResponse>("POST", "/api/supermesh/delivery/ack", body);
}

/** @method get */
export async function getApiSupermeshThread(config?: RequestInit): Promise<Types.GetApiSupermeshThreadResponse> {
  return dshFetch<Types.GetApiSupermeshThreadResponse>("GET", "/api/supermesh/thread");
}

/** @method get */
export async function getApiSupermeshTriggerDisposition(config?: RequestInit): Promise<Types.GetApiSupermeshTriggerDispositionResponse> {
  return dshFetch<Types.GetApiSupermeshTriggerDispositionResponse>("GET", "/api/supermesh/trigger/disposition");
}

/** @method get */
export async function getApiSupermeshTriggerStats(config?: RequestInit): Promise<Types.GetApiSupermeshTriggerStatsResponse> {
  return dshFetch<Types.GetApiSupermeshTriggerStatsResponse>("GET", "/api/supermesh/trigger/stats");
}

/** @method get */
export async function getApiSupermeshTrigger(config?: RequestInit): Promise<Types.GetApiSupermeshTriggerResponse> {
  return dshFetch<Types.GetApiSupermeshTriggerResponse>("GET", "/api/supermesh/trigger");
}

/** @method get */
export async function getApiSupermeshTopic(query?: Types.GetApiSupermeshTopicQuery, config?: RequestInit): Promise<Types.GetApiSupermeshTopicResponse> {
  return dshFetch<Types.GetApiSupermeshTopicResponse>("GET", `/api/supermesh/topic${buildQuery(query as Record<string, unknown>)}`);
}

/** @method get */
export async function getApiSupermeshTopicCount(query?: Types.GetApiSupermeshTopicCountQuery, config?: RequestInit): Promise<Types.GetApiSupermeshTopicCountResponse> {
  return dshFetch<Types.GetApiSupermeshTopicCountResponse>("GET", `/api/supermesh/topic/count${buildQuery(query as Record<string, unknown>)}`);
}

/** @method get */
export async function getApiSupermeshTopicDetail(query?: Types.GetApiSupermeshTopicDetailQuery, config?: RequestInit): Promise<Types.GetApiSupermeshTopicDetailResponse> {
  return dshFetch<Types.GetApiSupermeshTopicDetailResponse>("GET", `/api/supermesh/topic/detail${buildQuery(query as Record<string, unknown>)}`);
}

/** @method get */
export async function getApiSupermeshSubscription(config?: RequestInit): Promise<Types.GetApiSupermeshSubscriptionResponse> {
  return dshFetch<Types.GetApiSupermeshSubscriptionResponse>("GET", "/api/supermesh/subscription");
}

/** @method get */
export async function getApiSupermeshChannel(config?: RequestInit): Promise<Types.GetApiSupermeshChannelResponse> {
  return dshFetch<Types.GetApiSupermeshChannelResponse>("GET", "/api/supermesh/channel");
}

/** @method post */
export async function postApiSupermeshChannel(body: Types.PostApiSupermeshChannelBody, config?: RequestInit): Promise<Types.PostApiSupermeshChannelResponse> {
  return dshFetch<Types.PostApiSupermeshChannelResponse>("POST", "/api/supermesh/channel", body);
}

/** @method delete */
export async function deleteApiSupermeshChannelId(paths: Types.DeleteApiSupermeshChannelidPath, config?: RequestInit): Promise<Types.DeleteApiSupermeshChannelidResponse> {
  return dshFetch<Types.DeleteApiSupermeshChannelidResponse>("DELETE", `/api/supermesh/channel/${paths.id}`);
}

/** @method put */
export async function putApiSupermeshChannelIdConfiguration(paths: Types.PutApiSupermeshChannelidConfigurationPath, body: Types.PutApiSupermeshChannelidConfigurationBody, config?: RequestInit): Promise<Types.PutApiSupermeshChannelidConfigurationResponse> {
  return dshFetch<Types.PutApiSupermeshChannelidConfigurationResponse>("PUT", `/api/supermesh/channel/${paths.id}/configuration`, body);
}

/** @method put */
export async function putApiSupermeshChannelIdAdministrators(paths: Types.PutApiSupermeshChannelidAdministratorsPath, body: Types.PutApiSupermeshChannelidAdministratorsBody, config?: RequestInit): Promise<Types.PutApiSupermeshChannelidAdministratorsResponse> {
  return dshFetch<Types.PutApiSupermeshChannelidAdministratorsResponse>("PUT", `/api/supermesh/channel/${paths.id}/administrators`, body);
}

/** @method delete */
export async function deleteApiSupermeshChannelIdCredential(paths: Types.DeleteApiSupermeshChannelidCredentialPath, config?: RequestInit): Promise<Types.DeleteApiSupermeshChannelidCredentialResponse> {
  return dshFetch<Types.DeleteApiSupermeshChannelidCredentialResponse>("DELETE", `/api/supermesh/channel/${paths.id}/credential`);
}

/** @method delete */
export async function deleteApiSupermeshChannelDsBotRoleBotId(paths: Types.DeleteApiSupermeshChannelDsBotRolebotIdPath, config?: RequestInit): Promise<Types.DeleteApiSupermeshChannelDsBotRolebotIdResponse> {
  return dshFetch<Types.DeleteApiSupermeshChannelDsBotRolebotIdResponse>("DELETE", `/api/supermesh/channel/ds-bot/role/${paths.botId}`);
}

/** @method post */
export async function postApiSupermeshChannelIdAuthentication(paths: Types.PostApiSupermeshChannelidAuthenticationPath, body: Types.PostApiSupermeshChannelidAuthenticationBody, config?: RequestInit): Promise<Types.PostApiSupermeshChannelidAuthenticationResponse> {
  return dshFetch<Types.PostApiSupermeshChannelidAuthenticationResponse>("POST", `/api/supermesh/channel/${paths.id}/authentication`, body);
}

/** @method get */
export async function getApiSupermeshChannelIdAuthenticationAuthenticationId(paths: Types.GetApiSupermeshChannelidAuthenticationauthenticationIdPath, config?: RequestInit): Promise<Types.GetApiSupermeshChannelidAuthenticationauthenticationIdResponse> {
  return dshFetch<Types.GetApiSupermeshChannelidAuthenticationauthenticationIdResponse>("GET", `/api/supermesh/channel/${paths.id}/authentication/${paths.authenticationId}`);
}

/** @method get */
export async function getApiSupermeshChatAdminBind(query?: Types.GetApiSupermeshChatAdminBindQuery, config?: RequestInit): Promise<Types.GetApiSupermeshChatAdminBindResponse> {
  return dshFetch<Types.GetApiSupermeshChatAdminBindResponse>("GET", `/api/supermesh/chat/admin-bind${buildQuery(query as Record<string, unknown>)}`);
}

/** @method post */
export async function postApiSupermeshChatAdminBind(body: Types.PostApiSupermeshChatAdminBindBody, config?: RequestInit): Promise<Types.PostApiSupermeshChatAdminBindResponse> {
  return dshFetch<Types.PostApiSupermeshChatAdminBindResponse>("POST", "/api/supermesh/chat/admin-bind", body);
}

/** @method delete */
export async function deleteApiSupermeshChatAdminBindId(paths: Types.DeleteApiSupermeshChatAdminBindidPath, config?: RequestInit): Promise<Types.DeleteApiSupermeshChatAdminBindidResponse> {
  return dshFetch<Types.DeleteApiSupermeshChatAdminBindidResponse>("DELETE", `/api/supermesh/chat/admin-bind/${paths.id}`);
}

/** @method get */
export async function getApiSupermeshChatMember(query?: Types.GetApiSupermeshChatMemberQuery, config?: RequestInit): Promise<Types.GetApiSupermeshChatMemberResponse> {
  return dshFetch<Types.GetApiSupermeshChatMemberResponse>("GET", `/api/supermesh/chat/member${buildQuery(query as Record<string, unknown>)}`);
}

/** @method get */
export async function getApiSupermeshChatRoom(query?: Types.GetApiSupermeshChatRoomQuery, config?: RequestInit): Promise<Types.GetApiSupermeshChatRoomResponse> {
  return dshFetch<Types.GetApiSupermeshChatRoomResponse>("GET", `/api/supermesh/chat/room${buildQuery(query as Record<string, unknown>)}`);
}

/** @method get */
export async function getApiSupermeshChatRoomChannelIdChatId(paths: Types.GetApiSupermeshChatRoomchannelIdchatIdPath, query?: Types.GetApiSupermeshChatRoomchannelIdchatIdQuery, config?: RequestInit): Promise<Types.GetApiSupermeshChatRoomchannelIdchatIdResponse> {
  return dshFetch<Types.GetApiSupermeshChatRoomchannelIdchatIdResponse>("GET", `/api/supermesh/chat/room/${paths.channelId}/${paths.chatId}${buildQuery(query as Record<string, unknown>)}`);
}

/** @method post */
export async function postApiSupermeshChatRoomChannelIdChatIdObserve(paths: Types.PostApiSupermeshChatRoomchannelIdchatIdObservePath, config?: RequestInit): Promise<Types.PostApiSupermeshChatRoomchannelIdchatIdObserveResponse> {
  return dshFetch<Types.PostApiSupermeshChatRoomchannelIdchatIdObserveResponse>("POST", `/api/supermesh/chat/room/${paths.channelId}/${paths.chatId}/observe`);
}

/** @method patch */
export async function patchApiSupermeshChatObserverCriteria(body: Types.PatchApiSupermeshChatObserverCriteriaBody, config?: RequestInit): Promise<Types.PatchApiSupermeshChatObserverCriteriaResponse> {
  return dshFetch<Types.PatchApiSupermeshChatObserverCriteriaResponse>("PATCH", "/api/supermesh/chat/observer/criteria", body);
}

/** @method get */
export async function getApiSupermeshSetting(config?: RequestInit): Promise<Types.GetApiSupermeshSettingResponse> {
  return dshFetch<Types.GetApiSupermeshSettingResponse>("GET", "/api/supermesh/setting");
}

/** @method patch */
export async function patchApiSupermeshSetting(body: Types.PatchApiSupermeshSettingBody, config?: RequestInit): Promise<Types.PatchApiSupermeshSettingResponse> {
  return dshFetch<Types.PatchApiSupermeshSettingResponse>("PATCH", "/api/supermesh/setting", body);
}

/** @method get */
export async function getApiSupermeshMainAgent(config?: RequestInit): Promise<Types.GetApiSupermeshMainAgentResponse> {
  return dshFetch<Types.GetApiSupermeshMainAgentResponse>("GET", "/api/supermesh/main-agent");
}

/** @method post */
export async function postApiSupermeshMainAgent(body: Types.PostApiSupermeshMainAgentBody, config?: RequestInit): Promise<Types.PostApiSupermeshMainAgentResponse> {
  return dshFetch<Types.PostApiSupermeshMainAgentResponse>("POST", "/api/supermesh/main-agent", body);
}

/** @method delete */
export async function deleteApiSupermeshMainAgentId(paths: Types.DeleteApiSupermeshMainAgentidPath, config?: RequestInit): Promise<Types.DeleteApiSupermeshMainAgentidResponse> {
  return dshFetch<Types.DeleteApiSupermeshMainAgentidResponse>("DELETE", `/api/supermesh/main-agent/${paths.id}`);
}

/** @method patch */
export async function patchApiSupermeshMainAgentId(paths: Types.PatchApiSupermeshMainAgentidPath, body: Types.PatchApiSupermeshMainAgentidBody, config?: RequestInit): Promise<Types.PatchApiSupermeshMainAgentidResponse> {
  return dshFetch<Types.PatchApiSupermeshMainAgentidResponse>("PATCH", `/api/supermesh/main-agent/${paths.id}`, body);
}

/** @method get */
export async function getApiSupermeshMainAgentIdMemory(paths: Types.GetApiSupermeshMainAgentidMemoryPath, config?: RequestInit): Promise<Types.GetApiSupermeshMainAgentidMemoryResponse> {
  return dshFetch<Types.GetApiSupermeshMainAgentidMemoryResponse>("GET", `/api/supermesh/main-agent/${paths.id}/memory`);
}

/** @method put */
export async function putApiSupermeshMainAgentIdMemory(paths: Types.PutApiSupermeshMainAgentidMemoryPath, body: Types.PutApiSupermeshMainAgentidMemoryBody, config?: RequestInit): Promise<Types.PutApiSupermeshMainAgentidMemoryResponse> {
  return dshFetch<Types.PutApiSupermeshMainAgentidMemoryResponse>("PUT", `/api/supermesh/main-agent/${paths.id}/memory`, body);
}

/** @method get */
export async function getApiSupermeshAgentModel(config?: RequestInit): Promise<Types.GetApiSupermeshAgentModelResponse> {
  return dshFetch<Types.GetApiSupermeshAgentModelResponse>("GET", "/api/supermesh/agent/model");
}

/** @method patch */
export async function patchApiSupermeshAgentModel(body: Types.PatchApiSupermeshAgentModelBody, config?: RequestInit): Promise<Types.PatchApiSupermeshAgentModelResponse> {
  return dshFetch<Types.PatchApiSupermeshAgentModelResponse>("PATCH", "/api/supermesh/agent/model", body);
}

/** @method get */
export async function getApiSupermeshAgentModelCatalog(config?: RequestInit): Promise<Types.GetApiSupermeshAgentModelCatalogResponse> {
  return dshFetch<Types.GetApiSupermeshAgentModelCatalogResponse>("GET", "/api/supermesh/agent/model/catalog");
}

/** @method get */
export async function getApiSupermeshAgentPreset(config?: RequestInit): Promise<Types.GetApiSupermeshAgentPresetResponse> {
  return dshFetch<Types.GetApiSupermeshAgentPresetResponse>("GET", "/api/supermesh/agent/preset");
}

/** @method patch */
export async function patchApiSupermeshAgentPreset(body: Types.PatchApiSupermeshAgentPresetBody, config?: RequestInit): Promise<Types.PatchApiSupermeshAgentPresetResponse> {
  return dshFetch<Types.PatchApiSupermeshAgentPresetResponse>("PATCH", "/api/supermesh/agent/preset", body);
}

/** @method put */
export async function putApiSupermeshSessionOrchestrator(body: Types.PutApiSupermeshSessionOrchestratorBody, config?: RequestInit): Promise<Types.PutApiSupermeshSessionOrchestratorResponse> {
  return dshFetch<Types.PutApiSupermeshSessionOrchestratorResponse>("PUT", "/api/supermesh/session/orchestrator", body);
}

/** @method get */
export async function getApiSupermeshSessionRole(config?: RequestInit): Promise<Types.GetApiSupermeshSessionRoleResponse> {
  return dshFetch<Types.GetApiSupermeshSessionRoleResponse>("GET", "/api/supermesh/session/role");
}

/** @method get */
export async function getApiSupermeshSessionIdContext(paths: Types.GetApiSupermeshSessionidContextPath, config?: RequestInit): Promise<Types.GetApiSupermeshSessionidContextResponse> {
  return dshFetch<Types.GetApiSupermeshSessionidContextResponse>("GET", `/api/supermesh/session/${paths.id}/context`);
}

/** @method get */
export async function getApiSupermeshSessionIdMailbox(paths: Types.GetApiSupermeshSessionidMailboxPath, config?: RequestInit): Promise<Types.GetApiSupermeshSessionidMailboxResponse> {
  return dshFetch<Types.GetApiSupermeshSessionidMailboxResponse>("GET", `/api/supermesh/session/${paths.id}/mailbox`);
}

/** @method patch */
export async function patchApiSupermeshSessionIdMailboxMessageId(paths: Types.PatchApiSupermeshSessionidMailboxmessageIdPath, body: Types.PatchApiSupermeshSessionidMailboxmessageIdBody, config?: RequestInit): Promise<Types.PatchApiSupermeshSessionidMailboxmessageIdResponse> {
  return dshFetch<Types.PatchApiSupermeshSessionidMailboxmessageIdResponse>("PATCH", `/api/supermesh/session/${paths.id}/mailbox/${paths.messageId}`, body);
}
