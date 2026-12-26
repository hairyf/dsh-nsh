import type {} from "./rpc";

export type HostedTtl = "7d" | "30d" | "forever";
export type HostedPreview = {
  title: string;
  entries: { t: number; type: "user" | "reply"; text: string }[];
};
export type HostedDraft = { sessionId: string; ttl: HostedTtl };
export type HostedReview = HostedDraft & { review: string; preview: HostedPreview };
export type HostedLink = {
  id: string;
  ttl: HostedTtl;
  createdAt: number;
  expiresAt: number | null;
  expired: boolean;
};

declare module "./rpc" {
  interface RpcMap {
    "share/hostedReview": [HostedDraft, HostedReview];
    "share/hostedPublish": [HostedDraft & { review: string; confirmed: true }, HostedLink];
    "share/hostedDownload": [{ url: string }, HostedPreview];
    "share/hostedLinks": [Record<string, never>, HostedLink[]];
    "share/hostedCopy": [{ id: string }, { url: string }];
    "share/hostedRevoke": [{ id: string; confirmed: true }, { ok: true }];
    "share/hostedClearExpired": [Record<string, never>, HostedLink[]];
  }
}
