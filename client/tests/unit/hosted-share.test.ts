import { expect, test } from "bun:test";
import { linkExpired, previewText, publishConsent } from "../../shared/hosted-share";
import type { HostedLink, HostedReview } from "../../shared/contracts/hosted-share";

const review: HostedReview = { sessionId: "a", ttl: "7d", review: "once", preview: { title: "Test", entries: [{ type: "user", t: 0, text: "sample" }] } };

test("publish requires explicit consent for exactly this session and lifetime", () => {
  expect(publishConsent(null, "a", "7d", true)).toBeNull();
  expect(publishConsent(review, "a", "7d", false)).toBeNull();
  expect(publishConsent(review, "b", "7d", true)).toBeNull();
  expect(publishConsent(review, "a", "forever", true)).toBeNull();
  expect(publishConsent(review, "a", "7d", true)).toEqual({sessionId: "a", ttl: "7d", review: "once", confirmed: true});
});

test("expiry boundary and server-expired links cannot be copied", () => {
  const link: HostedLink = { id: "123456789a", createdAt: 0, expiresAt: 10, ttl: "30d", expired: false };
  expect(linkExpired(link, 9)).toBeFalse();
  expect(linkExpired(link, 10)).toBeTrue();
  expect(linkExpired({...link, expired: true}, 0)).toBeTrue();
  expect(linkExpired({...link, expiresAt: null, ttl: "forever"}, 100)).toBeFalse();
});

test("preview is inert terminal text", () => {
  expect(previewText("中文\n\x1b[2J\u202e\t!")).toBe("中文\n�[2J�\t!");
});
