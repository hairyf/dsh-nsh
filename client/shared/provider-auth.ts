import type { ProviderModel } from "./providers";

export const oauthIds = ["chatgpt", "githubcopilot", "supergrok"] as const;
export const accountProviderId = "deepseek-custom";
export type OAuthId = typeof oauthIds[number];
export const isOAuth = (id: string): id is OAuthId => oauthIds.some(value => value === id);
export interface OAuthRoute {
  id: OAuthId;
  route: string;
  authorized: boolean;
  available: boolean;
  enabled: boolean;
  models: ProviderModel[];
  message?: string;
}
export interface OAuthList { providers: OAuthRoute[]; revision: number }
export interface OAuthAttempt {
  attemptId: string;
  status: "pending" | "prompt" | "success" | "failed" | "cancelled";
  url?: string;
  code?: string;
  prompt?: { kind: "text" | "secret" | "select"; message: string; options?: { id: string; label: string }[] };
  message?: string;
}
export interface ProviderAuthRpc {
  "providers/oauthList": [Record<string, never>, OAuthList];
  "providers/oauthStart": [{ id: OAuthId }, OAuthAttempt];
  "providers/oauthPoll": [{ id: OAuthId; attemptId: string }, OAuthAttempt];
  "providers/oauthAnswer": [{ id: OAuthId; attemptId: string; answer: string }, OAuthAttempt];
  "providers/oauthCancel": [{ id: OAuthId; attemptId: string }, OAuthAttempt];
  "providers/oauthLogout": [{ id: OAuthId }, OAuthList];
  "providers/oauthSave": [{ id: OAuthId; enabled: boolean; models: ProviderModel[]; revision: number }, OAuthList];
}
