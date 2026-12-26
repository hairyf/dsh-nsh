import type { HostedLink, HostedReview, HostedTtl } from "./contracts/hosted-share";
import type { RpcParams } from "./contracts/rpc";

export function publishConsent(review: HostedReview | null, sessionId: string | null, ttl: HostedTtl, confirmed: boolean): RpcParams<"share/hostedPublish"> | null {
  if (!confirmed || !review?.review || !sessionId || review.sessionId !== sessionId || review.ttl !== ttl) return null;
  return { sessionId, ttl, review: review.review, confirmed: true };
}

export function linkExpired(link: HostedLink, now: number) {
  return link.expired || (link.expiresAt !== null && link.expiresAt <= now);
}

// Do not allow incoming text to issue terminal escape sequences or reorder labels.
export function previewText(value: string) {
  return value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, c => c === "\n" || c === "\t" ? c : "�");
}
