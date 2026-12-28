// The native plugins/inspect bridge returns JSON, not a trusted grant plan.
// Only the registry form resolves to a pinnable package before installation.
export type InstallReview = {
  spec: string; kind: string; registry?: string; host?: string; identity?: string;
  bundle: boolean | null; fromCatalog: boolean;
};

const safe = (value: unknown): value is string => typeof value === "string" && !!value.trim()
  && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);

export function reviewInstall(spec: string, data: unknown, catalog?: { name: string; version: string }): InstallReview | null {
  if (!safe(spec) || !data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (d.status !== "accepted" || !safe(d.kind) || !["registry", "path", "tarball", "git"].includes(d.kind)
    || !(d.bundle === true || d.bundle === null)) return null;
  if (d.registry != null && !safe(d.registry)) return null;
  if (d.host != null && !safe(d.host)) return null;
  const identity = safe(d.name) && safe(d.version) ? `${d.name}@${d.version}` : undefined;
  if (d.kind === "registry" && (!safe(d.name) || d.name.length > 214
    || !/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u.test(d.name)
    || !safe(d.version) || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(d.version))) return null;
  // Adapter entries supply only the registry name. The Host catalog pins a version as well.
  if (catalog) {
    if (d.kind !== "registry" || d.name !== catalog.name || d.bundle !== true) return null;
    if (catalog.version === "" ? spec !== catalog.name : catalog.version !== d.version) return null;
  }
  return { spec: d.kind === "registry" ? identity! : spec, kind: d.kind, identity, bundle: d.bundle,
    host: safe(d.host) ? d.host : undefined, registry: safe(d.registry) ? d.registry : undefined, fromCatalog: !!catalog };
}

export const mirrorUrl = "https://registry.npmmirror.com/";
export function githubRecovery(review: InstallReview, result: { failedAt?: string; packageResult?: { kind?: string } }) {
  const host = review.host?.toLowerCase().split(":")[0];
  return !review.fromCatalog && result.failedAt === "spec-host" && (host === "github.com" || !!host?.endsWith(".github.com"))
    && (result.packageResult?.kind === "network" || result.packageResult?.kind === "timeout");
}

// Plugin manager registry.ts + manager-store.ts: host first, fallbacks and pnpm's own once.
export function normalizeRegistry(value: unknown): string | undefined {
  if (!safe(value) || !/^https?:\/\/\S+$/i.test(value)) return;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return;
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    return url.href;
  } catch { return; }
}

export function offeredRegistries(raw: unknown): string[] {
  const data = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const resolved = normalizeRegistry(data.resolved) ?? "";
  const offered = new Map<string, string>();
  for (const entry of [data.registry, ...Array.isArray(data.fallbackRegistries) ? data.fallbackRegistries : [], null]) {
    const url = entry === null ? "" : normalizeRegistry(entry);
    if (url !== undefined && !offered.has(url || resolved)) offered.set(url || resolved, url);
  }
  return [...offered.values()];
}
