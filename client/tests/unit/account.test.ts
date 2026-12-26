import assert from "node:assert/strict";
import { test } from "bun:test";
import { accountAvailable, activeAttempt, authorizationUrl, profileName, signInError } from "../../app/features/sessions/account-model.ts";

const waiting = { id: "local-example", phase: "waiting-browser", expiresAt: 12345,
  authorizeUrl: "https://platform.test/dsh/authorize?example=1&theme=light" };

test("the active chat determines whether the official account is shown; drafts use the default", () => {
  assert.equal(accountAvailable("chat", "dsh", "shell"), true);
  assert.equal(accountAvailable("chat", "shell", "dsh"), false);
  assert.equal(accountAvailable(null, "dsh", "shell"), false);
  assert.equal(accountAvailable(null, "shell", "dsh"), true);
});

test("terminal outcomes and stored credentials never resume a browser attempt", () => {
  for (const phase of ["initializing", "waiting-browser", "exchanging", "committing"]) {
    const attempt = { ...waiting, phase };
    assert.equal(activeAttempt({ status: "signed-out", attempt }), attempt);
    assert.equal(activeAttempt({ status: "credential-stored", attempt }), null);
  }
  for (const phase of ["cancelled", "failed", "expired", "succeeded"]) {
    assert.equal(activeAttempt({ status: "signed-out", attempt: { ...waiting, phase } }), null);
  }
  assert.equal(activeAttempt(null), null);
});

test("authorization preserves Host query parameters, uses the current theme and respects expiry", () => {
  assert.equal(authorizationUrl(waiting, "dark", 12344), "https://platform.test/dsh/authorize?example=1&theme=dark");
  assert.equal(authorizationUrl(waiting, "light", 12345), null);
  assert.equal(authorizationUrl({ ...waiting, phase: "exchanging" }, "light", 10), null);
  for (const authorizeUrl of ["http://platform.test/dsh/authorize", "https://platform.test/dsh/authorized", "bad url"]) {
    assert.equal(authorizationUrl({ ...waiting, authorizeUrl }, "dark", 10), null);
  }
});

test("profile fallback uses masked contact; errors expose only a localized message", () => {
  const value = { name: "Example", contact: "***" };
  assert.equal(profileName({ status: "ready", value }), "Example");
  assert.equal(profileName({ status: "ready", value: { ...value, name: null } }), "***");
  assert.equal(profileName({ status: "failed" }), null);
  assert.equal(profileName(null), null);
  const en = (_zh, english) => english;
  assert.match(signInError({ ...waiting, phase: "expired" }, en), /expired/);
  assert.match(signInError({ ...waiting, phase: "failed", errorCode: "storage" }, en), /storage/);
  assert.match(signInError({ ...waiting, phase: "failed", errorCode: "network" }, en), /network/);
});
