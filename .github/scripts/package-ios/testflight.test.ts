import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import {
  ApiError,
  apiUrl,
  buildWhatsNew,
  createToken,
  resourceId,
  submitBetaReview,
  type AscClient,
} from "./testflight.ts";

const sha = "a".repeat(40);
const groupId = "ac3a16be-ed77-4711-af21-4935b124ba1c";
const appId = "6854076099";
const buildId = "f5ce3585-1b1a-468a-9ca2-2d7f4da77f04";

test("apiUrl and resourceId restrict requests to trusted Apple API paths", () => {
  assert.equal(apiUrl("/v1/apps"), "https://api.appstoreconnect.apple.com/v1/apps");
  assert.equal(
    apiUrl("https://api.appstoreconnect.apple.com/v1/builds?limit=5"),
    "https://api.appstoreconnect.apple.com/v1/builds?limit=5",
  );
  for (const bad of [
    "http://api.appstoreconnect.apple.com/v1/apps",
    "https://evil.example/v1/apps",
    "https://api.appstoreconnect.apple.com/v2/apps",
    "https://api.appstoreconnect.apple.com/v1/apps#frag",
  ]) {
    assert.throws(() => apiUrl(bad));
  }
  assert.equal(resourceId("6854076099"), "6854076099");
  for (const bad of ["", "../apps", "id?x=1", 123]) {
    assert.throws(() => resourceId(bad));
  }
});

test("createToken produces a valid three-part ES256 JWT without external binaries", () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const jwt = createToken(pem, "266YT6T3Z3", "8fbd0529-23a5-4c18-bb13-a1db8403b7ca", 1_700_000_000);
  const parts = jwt.split(".");
  assert.equal(parts.length, 3);
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  assert.deepEqual(header, { alg: "ES256", kid: "266YT6T3Z3", typ: "JWT" });
  assert.equal(claims.aud, "appstoreconnect-v1");
  assert.equal(claims.exp - claims.iat, 300);
  assert.equal(Buffer.from(parts[2], "base64url").length, 64);
});

test("buildWhatsNew validates exact marketing version, build number, and full commit SHA", () => {
  const text = buildWhatsNew("0.1.0", "4", sha, "hairyf/dsh-nsh");
  assert.ok(text.includes("版本：0.1.0 (4)"));
  assert.ok(text.includes(`https://github.com/hairyf/dsh-nsh/commit/${sha}`));
  assert.throws(() => buildWhatsNew("0.1.0-alpha.4", "4", sha));
  assert.throws(() => buildWhatsNew("0.1.0", "0", sha));
  assert.throws(() => buildWhatsNew("0.1.0", "4", "short"));
});

function mockClient(overrides: {
  isInternalGroup?: boolean;
  groupAppId?: string;
  externalBuildState?: string;
  autoNotifyEnabled?: boolean;
  inGroup?: boolean;
  submitted?: boolean;
  usesNonExemptEncryption?: boolean | null;
  processingSequence?: string[];
  emptyBuilds?: boolean;
  buildUploads?: Record<string, any>[];
  postSubmissionConflict?: boolean;
}) {
  const calls: Array<{ method: string; path: string; payload?: unknown }> = [];
  let autoNotify = overrides.autoNotifyEnabled ?? false;
  let extState = overrides.externalBuildState ?? "READY_FOR_BETA_SUBMISSION";
  let submitted = overrides.submitted ?? false;
  let inGroup = overrides.inGroup ?? false;
  const states = [...(overrides.processingSequence ?? ["VALID"])];

  const request: AscClient["request"] = async (path, method = "GET", payload) => {
    calls.push({ method, path, payload });
    if (method === "GET" && path.startsWith("/v1/apps?")) {
      return { data: [{ id: appId, attributes: { bundleId: "dev.dshnsh.app" } }] };
    }
    if (method === "GET" && path.startsWith(`/v1/betaGroups/${groupId}?`)) {
      return {
        data: {
          id: groupId,
          attributes: { isInternalGroup: overrides.isInternalGroup ?? false },
          relationships: { app: { data: { id: overrides.groupAppId ?? appId } } },
        },
      };
    }
    if (method === "GET" && path === `/v1/apps/${appId}/betaAppReviewDetail`) {
      return {
        data: {
          attributes: {
            contactFirstName: "Ronghao",
            contactLastName: "Cui",
            contactPhone: "+8618851827577",
            contactEmail: "idealclover@163.com",
            demoAccountRequired: false,
          },
        },
      };
    }
    if (method === "GET" && path.startsWith("/v1/betaAppLocalizations?")) {
      return {
        data: [
          {
            id: "loc-1",
            attributes: {
              locale: "zh-Hans",
              description: "DSH NSH mobile client",
              feedbackEmail: "idealclover@163.com",
            },
          },
        ],
      };
    }
    if (method === "GET" && path.startsWith("/v1/builds?")) {
      if (overrides.emptyBuilds) return { data: [] };
      const state = states.length > 1 ? states.shift()! : states[0];
      return {
        data: [
          {
            id: buildId,
            attributes: {
              processingState: state,
              expired: false,
              usesNonExemptEncryption:
                overrides.usesNonExemptEncryption === undefined
                  ? false
                  : overrides.usesNonExemptEncryption,
            },
          },
        ],
      };
    }
    if (method === "GET" && path.startsWith(`/v1/apps/${appId}/buildUploads?`)) {
      return { data: overrides.buildUploads ?? [] };
    }
    if (method === "GET" && path === `/v1/builds/${buildId}/buildBetaDetail`) {
      return {
        data: {
          id: buildId,
          attributes: { externalBuildState: extState, autoNotifyEnabled: autoNotify },
        },
      };
    }
    if (method === "GET" && path.startsWith("/v1/betaAppReviewSubmissions?")) {
      return {
        data: submitted
          ? [{ id: buildId, attributes: { betaReviewState: "WAITING_FOR_REVIEW" } }]
          : [],
      };
    }
    if (method === "GET" && path.startsWith(`/v1/betaGroups/${groupId}/builds?`)) {
      return { data: inGroup ? [{ id: buildId }] : [] };
    }
    if (method === "GET" && path.startsWith("/v1/betaBuildLocalizations?")) {
      return { data: [] };
    }
    if (method === "POST" && path === "/v1/betaBuildLocalizations") {
      return { data: { id: "bl-1" } };
    }
    if (method === "PATCH" && path === `/v1/buildBetaDetails/${buildId}`) {
      autoNotify = true;
      return { data: { id: buildId } };
    }
    if (method === "POST" && path === "/v1/betaAppReviewSubmissions") {
      submitted = true;
      extState = "WAITING_FOR_BETA_REVIEW";
      if (overrides.postSubmissionConflict) {
        throw new ApiError(409, "POST", "https://api.appstoreconnect.apple.com" + path);
      }
      return { data: { id: buildId } };
    }
    if (method === "POST" && path === `/v1/builds/${buildId}/relationships/betaGroups`) {
      inGroup = true;
      return {};
    }
    throw new Error(`Unexpected mock request: ${method} ${path}`);
  };

  const client: AscClient = {
    request,
    collection: async (path) => (await request(path, "GET")).data,
    pause: async () => {},
    remainingMs: () => 600_000,
  };
  return { client, calls };
}

test("submitBetaReview waits for VALID, sets whatsNew + autoNotify, submits review and attaches group", async () => {
  const { client, calls } = mockClient({
    processingSequence: ["PROCESSING", "VALID"],
    autoNotifyEnabled: false,
    inGroup: false,
  });
  const msg = await submitBetaReview(client, {
    groupId,
    marketing: "0.1.0",
    buildNumber: "4",
    sourceSha: sha,
  });
  assert.match(msg, /Beta review configured/);
  const writes = calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`);
  assert.deepEqual(writes, [
    "POST /v1/betaBuildLocalizations",
    `PATCH /v1/buildBetaDetails/${buildId}`,
    "POST /v1/betaAppReviewSubmissions",
    `POST /v1/builds/${buildId}/relationships/betaGroups`,
  ]);
});

test("submitBetaReview is read-only in --check mode and idempotent for already-approved builds", async () => {
  const check = mockClient({
    externalBuildState: "READY_FOR_BETA_TESTING",
    submitted: true,
    inGroup: true,
    autoNotifyEnabled: true,
  });
  const checkMsg = await submitBetaReview(check.client, {
    groupId,
    marketing: "0.1.0",
    buildNumber: "3",
    sourceSha: sha,
    checkOnly: true,
  });
  assert.match(checkMsg, /no Apple resources changed/);
  assert.equal(check.calls.filter((c) => c.method !== "GET").length, 0);

  const rerun = mockClient({
    externalBuildState: "READY_FOR_BETA_TESTING",
    submitted: true,
    inGroup: false,
    autoNotifyEnabled: true,
  });
  await submitBetaReview(rerun.client, {
    groupId,
    marketing: "0.1.0",
    buildNumber: "3",
    sourceSha: sha,
  });
  assert.deepEqual(
    rerun.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`),
    [`POST /v1/builds/${buildId}/relationships/betaGroups`],
  );
});

test("submitBetaReview rejects internal groups, wrong app, missing compliance, and handles 409 idempotently", async () => {
  await assert.rejects(
    () =>
      submitBetaReview(mockClient({ isInternalGroup: true }).client, {
        groupId,
        marketing: "0.1.0",
        buildNumber: "4",
        sourceSha: sha,
      }),
    /external Beta group/,
  );
  await assert.rejects(
    () =>
      submitBetaReview(mockClient({ groupAppId: "999999" }).client, {
        groupId,
        marketing: "0.1.0",
        buildNumber: "4",
        sourceSha: sha,
      }),
    /another app/,
  );
  await assert.rejects(
    () =>
      submitBetaReview(mockClient({ usesNonExemptEncryption: null }).client, {
        groupId,
        marketing: "0.1.0",
        buildNumber: "4",
        sourceSha: sha,
      }),
    /export compliance/,
  );
  const conflict = mockClient({ postSubmissionConflict: true });
  await submitBetaReview(conflict.client, {
    groupId,
    marketing: "0.1.0",
    buildNumber: "4",
    sourceSha: sha,
  });
});

test("submitBetaReview fails fast with ITMS details when App Store Connect rejects buildUpload", async () => {
  const rejected = mockClient({
    emptyBuilds: true,
    buildUploads: [
      {
        id: "upload-1",
        attributes: {
          uploadedDate: new Date().toISOString(),
          state: {
            state: "FAILED",
            errors: [{ code: "90898", description: "Invalid Mach-O entry point" }],
          },
        },
      },
    ],
  });
  await assert.rejects(
    () =>
      submitBetaReview(rejected.client, {
        groupId,
        marketing: "0.1.0",
        buildNumber: "4",
        sourceSha: sha,
      }),
    /ITMS-90898: Invalid Mach-O entry point/,
  );
});
