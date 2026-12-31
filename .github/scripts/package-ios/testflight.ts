import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { sign as cryptoSign } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import config from "../../../nsh.json" with { type: "json" };
import { iosPlan } from "./package.ts";

const HOST = "https://api.appstoreconnect.apple.com";
const ACTIVE = new Set([
  "WAITING_FOR_BETA_REVIEW",
  "IN_BETA_REVIEW",
  "BETA_APPROVED",
  "READY_FOR_BETA_TESTING",
  "IN_BETA_TESTING",
]);
const SUBMITTED = new Set(["WAITING_FOR_REVIEW", "IN_REVIEW", "APPROVED"]);

export function resourceId(value: unknown): string {
  assert(
    typeof value === "string" && /^[A-Za-z0-9-]+$/.test(value),
    "Invalid Apple resource identifier",
  );
  return value;
}

export function apiUrl(path: string): string {
  const url = path.startsWith("/") ? HOST + path : path;
  const parsed = new URL(url);
  assert(
    parsed.protocol === "https:" &&
      parsed.hostname === "api.appstoreconnect.apple.com" &&
      parsed.pathname.startsWith("/v1/") &&
      !parsed.hash,
    "Refusing untrusted Apple API URL",
  );
  return url;
}

export function queryPath(resource: string, filters: Record<string, string>): string {
  const params = new URLSearchParams(filters);
  return `/v1/${resource}?${params.toString()}`;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, method: string, url: string) {
    const cleanPath = new URL(url).pathname;
    let message = `Apple API ${method} ${cleanPath} HTTP ${status}; query and response omitted to protect account information`;
    if (status === 403) {
      message +=
        "; the endpoint may not support this operation, or the API key may lack App Manager permission";
    }
    super(message);
    this.status = status;
  }
}

export type RequestFn = (
  path: string,
  method?: "GET" | "POST" | "PATCH",
  payload?: unknown,
) => Promise<Record<string, any>>;

export interface AscClient {
  request: RequestFn;
  collection: (path: string) => Promise<Record<string, any>[]>;
  pause: (ms: number) => Promise<void>;
  remainingMs: () => number;
}

function base64Url(value: Buffer | string): string {
  return Buffer.from(value)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

export function createToken(
  keyPem: string,
  keyId: string,
  issuerId: string,
  nowSec = Math.floor(Date.now() / 1000),
) {
  assert(/^[A-Z0-9]{10}$/.test(keyId), "Invalid API key ID");
  assert(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issuerId),
    "Invalid API issuer ID",
  );
  const header = base64Url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({ iss: issuerId, iat: nowSec, exp: nowSec + 300, aud: "appstoreconnect-v1" }),
  );
  const message = `${header}.${claims}`;
  const sig = cryptoSign("sha256", Buffer.from(message), {
    key: keyPem,
    dsaEncoding: "ieee-p1363",
  });
  return `${message}.${base64Url(sig)}`;
}

export function createAscClient(
  keyPath: string,
  keyId: string,
  issuerId: string,
  timeoutMs = 1_800_000,
): AscClient {
  assert(timeoutMs > 0 && timeoutMs <= 1_800_000, "Processing timeout must be at most 30 minutes");
  const keyPem = readFileSync(keyPath, "utf8");
  const deadline = Date.now() + timeoutMs;

  const remainingMs = () => deadline - Date.now();
  const pause = async (ms: number) => {
    const left = remainingMs();
    assert(left > 0, "Timed out waiting for the exact uploaded build; rerun review safely");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, Math.min(ms, left)));
  };

  const request: RequestFn = async (path, method = "GET", payload) => {
    const url = apiUrl(path);
    for (let attempt = 0; attempt < 3; attempt++) {
      const left = remainingMs();
      assert(left > 0, "Apple API operation exceeded the 30-minute deadline");
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(30_000, left));
      try {
        const res = await fetch(url, {
          method,
          redirect: "error",
          signal: controller.signal,
          headers: {
            Authorization: "Bearer " + createToken(keyPem, keyId, issuerId),
            "Content-Type": "application/json",
          },
          body: payload !== undefined ? JSON.stringify(payload) : undefined,
        });
        const text = await res.text();
        if (!res.ok) {
          if (method === "GET" && (res.status === 429 || res.status >= 500) && attempt < 2) {
            await pause(5_000 * (attempt + 1));
            continue;
          }
          throw new ApiError(res.status, method, url);
        }
        return text ? JSON.parse(text) : {};
      } catch (error) {
        if (error instanceof ApiError) throw error;
        if (method === "GET" && attempt < 2) {
          await pause(5_000 * (attempt + 1));
          continue;
        }
        throw new Error(
          "Apple API transport failed; mutation outcome may be unknown, rerun safely after checking Apple state",
        );
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error("Apple API retry budget exhausted");
  };

  const collection = async (path: string) => {
    const results: Record<string, any>[] = [];
    const seen = new Set<string>();
    let next: string | undefined = path;
    while (next) {
      const url = apiUrl(next);
      assert(!seen.has(url) && seen.size < 20, "Apple API pagination exceeded safe bounds");
      seen.add(url);
      const page = await request(url);
      assert(Array.isArray(page.data), "Expected Apple resource collection");
      results.push(...page.data);
      next = page.links?.next;
    }
    return results;
  };

  return { request, collection, pause, remainingMs };
}

export function buildWhatsNew(
  marketing: string,
  build: string,
  sourceSha: string,
  repo = config.updater.github,
) {
  assert(/^\d+\.\d+\.\d+$/.test(marketing), "Invalid iOS marketing version");
  assert(/^[1-9]\d{0,8}$/.test(build), "Invalid iOS build number");
  assert(/^[0-9a-f]{40}$/i.test(sourceSha), "Expected a full 40-character SOURCE_SHA");
  return `请测试主机配对、会话交互、实时活动及语音输入\n版本：${marketing} (${build})\nhttps://github.com/${repo}/commit/${sourceSha}`;
}

async function preflight(client: AscClient, groupId: string, bundleId: string) {
  const apps = await client.collection(
    queryPath("apps", { "filter[bundleId]": bundleId, limit: "2" }),
  );
  assert(
    apps.length === 1 && apps[0]?.attributes?.bundleId === bundleId,
    `Expected exactly one matching App Store Connect app for ${bundleId}`,
  );
  const appId = resourceId(apps[0].id);

  const groupRes = await client.request(`/v1/betaGroups/${resourceId(groupId)}?include=app`);
  const group = groupRes.data;
  assert(
    group?.id === groupId && group?.attributes?.isInternalGroup === false,
    "Configured TESTFLIGHT_BETA_GROUP_ID must be an external Beta group",
  );
  assert.equal(
    group?.relationships?.app?.data?.id,
    appId,
    "Configured Beta group belongs to another app",
  );

  const detail = (await client.request(`/v1/apps/${appId}/betaAppReviewDetail`)).data?.attributes;
  for (const key of ["contactFirstName", "contactLastName", "contactPhone", "contactEmail"]) {
    assert(
      typeof detail?.[key] === "string" && detail[key].trim().length > 0,
      `Complete Beta review ${key} in App Store Connect`,
    );
  }
  assert(
    typeof detail?.demoAccountRequired === "boolean",
    "Set Beta review demoAccountRequired in App Store Connect",
  );
  if (detail.demoAccountRequired) {
    for (const key of ["demoAccountName", "demoAccountPassword"]) {
      assert(
        typeof detail?.[key] === "string" && detail[key].trim().length > 0,
        `Complete required Beta review ${key} in App Store Connect`,
      );
    }
  }

  const localizations = await client.collection(
    queryPath("betaAppLocalizations", { "filter[app]": appId, limit: "200" }),
  );
  assert(
    localizations.some(
      (item) =>
        item?.attributes?.locale === "zh-Hans" &&
        typeof item.attributes.description === "string" &&
        item.attributes.description.trim().length > 0 &&
        typeof item.attributes.feedbackEmail === "string" &&
        item.attributes.feedbackEmail.trim().length > 0,
    ),
    "Complete zh-Hans Beta app description and feedback email in App Store Connect",
  );
  return appId;
}

async function checkFailedUpload(
  client: AscClient,
  appId: string,
  marketing: string,
  buildNumber: string,
  startedAt: number,
  checkOnly: boolean,
) {
  let uploads: Record<string, any>[];
  try {
    uploads = await client.collection(
      queryPath(`apps/${appId}/buildUploads`, {
        "filter[cfBundleShortVersionString]": marketing,
        "filter[cfBundleVersion]": buildNumber,
        sort: "-uploadedDate",
        limit: "5",
      }),
    );
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return;
    throw error;
  }
  const latest = uploads[0]?.attributes;
  if (latest?.state?.state !== "FAILED") return;
  const uploadedMs =
    typeof latest.uploadedDate === "string" ? Date.parse(latest.uploadedDate) : Number.NaN;
  const isFresh = Number.isNaN(uploadedMs) || uploadedMs >= startedAt - 120_000;
  if (!checkOnly && !isFresh && Date.now() - startedAt < 120_000) return;
  const reasons = Array.isArray(latest.state.errors)
    ? latest.state.errors
        .map((item: { code?: string; description?: string }) =>
          [item.code ? `ITMS-${item.code}` : "", item.description ?? ""].filter(Boolean).join(": "),
        )
        .filter(Boolean)
    : [];
  throw new Error(
    `App Store Connect rejected uploaded build ${marketing} (${buildNumber})${reasons.length > 0 ? `: ${reasons.join(" | ")}` : ""}`,
  );
}

async function waitForBuild(
  client: AscClient,
  appId: string,
  marketing: string,
  buildNumber: string,
  checkOnly: boolean,
) {
  const startedAt = Date.now();
  for (;;) {
    const builds = await client.collection(
      queryPath("builds", {
        "filter[app]": appId,
        "filter[version]": buildNumber,
        "filter[preReleaseVersion.version]": marketing,
        limit: "5",
      }),
    );
    if (builds.length === 1) {
      const item = builds[0];
      const attr = item.attributes ?? {};
      if (attr.processingState === "VALID") {
        assert(attr.expired !== true, "Uploaded build is expired");
        assert(
          typeof attr.usesNonExemptEncryption === "boolean",
          "Build is missing export compliance declaration (ITSAppUsesNonExemptEncryption)",
        );
        return resourceId(item.id);
      }
      assert(
        attr.processingState === "PROCESSING",
        `Uploaded build entered terminal state: ${String(attr.processingState)}`,
      );
    } else {
      assert(builds.length === 0, `Expected at most one build for ${marketing} (${buildNumber})`);
      await checkFailedUpload(client, appId, marketing, buildNumber, startedAt, checkOnly);
    }
    if (checkOnly) {
      throw new Error(`Build ${marketing} (${buildNumber}) is not VALID yet`);
    }
    await client.pause(15_000);
  }
}

async function reviewState(client: AscClient, buildId: string) {
  const detail = (await client.request(`/v1/builds/${buildId}/buildBetaDetail`)).data;
  const externalState = detail?.attributes?.externalBuildState as string | undefined;
  const submissions = await client.collection(
    queryPath("betaAppReviewSubmissions", { "filter[build]": buildId, limit: "10" }),
  );
  const submitted = submissions.some((item) => SUBMITTED.has(item?.attributes?.betaReviewState));
  return { detail, externalState, submitted };
}

export async function submitBetaReview(
  client: AscClient,
  options: {
    groupId: string;
    marketing: string;
    buildNumber: string;
    sourceSha: string;
    bundleId?: string;
    repo?: string;
    checkOnly?: boolean;
  },
) {
  const {
    groupId,
    marketing,
    buildNumber,
    sourceSha,
    bundleId = config.id,
    repo = config.updater.github,
    checkOnly = false,
  } = options;
  resourceId(groupId);
  const whatsNew = buildWhatsNew(marketing, buildNumber, sourceSha, repo);
  const appId = await preflight(client, groupId, bundleId);
  const buildId = await waitForBuild(client, appId, marketing, buildNumber, checkOnly);
  const { detail, externalState, submitted } = await reviewState(client, buildId);
  const groupBuilds = await client.collection(
    queryPath(`betaGroups/${groupId}/builds`, { limit: "200" }),
  );
  const inGroup = groupBuilds.some((item) => item.id === buildId);

  if (checkOnly) {
    return (
      `Preflight passed for ${marketing} (${buildNumber}); no Apple resources changed\n` +
      JSON.stringify({
        appId,
        buildId,
        externalBuildState: externalState,
        submitted,
        inGroup,
        autoNotifyEnabled: detail?.attributes?.autoNotifyEnabled ?? null,
      })
    );
  }

  assert(
    externalState !== "BETA_REJECTED" &&
      externalState !== "EXPIRED" &&
      externalState !== "MISSING_EXPORT_COMPLIANCE",
    `Cannot submit build in state ${String(externalState)}`,
  );

  if (externalState === "READY_FOR_BETA_SUBMISSION" && !submitted) {
    const locales = await client.collection(
      queryPath("betaBuildLocalizations", { "filter[build]": buildId, limit: "200" }),
    );
    const matches = locales.filter((item) => item?.attributes?.locale === "zh-Hans");
    assert(matches.length <= 1, "Duplicate zh-Hans build localizations");
    if (matches.length === 1) {
      if (matches[0].attributes?.whatsNew !== whatsNew) {
        const id = resourceId(matches[0].id);
        await client.request(`/v1/betaBuildLocalizations/${id}`, "PATCH", {
          data: { type: "betaBuildLocalizations", id, attributes: { whatsNew } },
        });
      }
    } else {
      await client.request("/v1/betaBuildLocalizations", "POST", {
        data: {
          type: "betaBuildLocalizations",
          attributes: { locale: "zh-Hans", whatsNew },
          relationships: { build: { data: { type: "builds", id: buildId } } },
        },
      });
    }
  }

  if (detail?.attributes?.autoNotifyEnabled !== true) {
    const id = resourceId(detail?.id);
    await client.request(`/v1/buildBetaDetails/${id}`, "PATCH", {
      data: { type: "buildBetaDetails", id, attributes: { autoNotifyEnabled: true } },
    });
  }

  if (externalState === "READY_FOR_BETA_SUBMISSION" && !submitted) {
    try {
      await client.request("/v1/betaAppReviewSubmissions", "POST", {
        data: {
          type: "betaAppReviewSubmissions",
          relationships: { build: { data: { type: "builds", id: buildId } } },
        },
      });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error;
      const recheck = await reviewState(client, buildId);
      assert(
        (recheck.externalState && ACTIVE.has(recheck.externalState)) || recheck.submitted,
        "Apple rejected duplicate review submission check; inspect App Store Connect state",
      );
    }
  }

  if (!inGroup) {
    await client.request(`/v1/builds/${buildId}/relationships/betaGroups`, "POST", {
      data: [{ type: "betaGroups", id: groupId }],
    });
  }

  const final = await reviewState(client, buildId);
  assert.equal(
    final.detail?.attributes?.autoNotifyEnabled,
    true,
    "Apple did not retain automatic tester notification setting",
  );
  assert(
    (final.externalState && ACTIVE.has(final.externalState)) || final.submitted,
    "Apple has not confirmed Beta review submission; rerun safely",
  );
  return `Beta review configured for ${marketing} (${buildNumber}); automatic notification enabled for group ${groupId} after approval.`;
}

function uploadIpa(ipaPath: string, validateOnly: boolean) {
  assert.equal(process.platform, "darwin", "xcrun altool requires macOS");
  assert(existsSync(ipaPath), `Missing signed IPA: ${ipaPath}`);
  const keyPath = process.env.APPLE_API_KEY;
  const keyId = process.env.APPLE_API_KEY_ID;
  const issuer = process.env.APPLE_API_ISSUER;
  assert(keyPath && keyId && issuer, "Missing APPLE_API_KEY, APPLE_API_KEY_ID or APPLE_API_ISSUER");
  const flag = validateOnly ? "--validate-app" : "--upload-package";
  execFileSync(
    "xcrun",
    [
      "altool",
      flag,
      ipaPath,
      "--api-key",
      keyId,
      "--api-issuer",
      issuer,
      "--p8-file-path",
      keyPath,
    ],
    { stdio: "inherit" },
  );
}

if (import.meta.main) {
  const command = process.argv[2];
  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: { check: { type: "boolean" }, "validate-only": { type: "boolean" } },
  });
  const version = process.env.VERSION || config.version;
  const plan = iosPlan(version, process.env.IOS_BUILD_OVERRIDE);
  const signedIpa = join("dist/signed", plan.file.replace(".unsigned.ipa", ".appstore.ipa"));

  if (command === "upload") {
    uploadIpa(signedIpa, !!values["validate-only"]);
  } else if (command === "review") {
    const keyPath = process.env.APPLE_API_KEY ?? "";
    const keyId = process.env.APPLE_API_KEY_ID ?? "";
    const issuer = process.env.APPLE_API_ISSUER ?? "";
    const groupId = process.env.TESTFLIGHT_BETA_GROUP_ID ?? "";
    const sourceSha = process.env.SOURCE_SHA ?? "";
    assert(keyPath && existsSync(keyPath), "Missing APPLE_API_KEY file");
    const client = createAscClient(keyPath, keyId, issuer);
    const summary = await submitBetaReview(client, {
      groupId,
      marketing: plan.version,
      buildNumber: plan.build,
      sourceSha,
      checkOnly: !!values.check,
    });
    console.log(summary);
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
    }
  } else {
    throw new Error("Expected subcommand: upload | review");
  }
}
