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
  if (d.kind === "registry" && (!identity || !/^(?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(identity))) return null;
  if (catalog && (d.kind !== "registry" || catalog.name !== d.name || catalog.version !== d.version)) return null;
  return { spec: d.kind === "registry" ? identity! : spec, kind: d.kind, identity, bundle: d.bundle,
    host: safe(d.host) ? d.host : undefined, registry: safe(d.registry) ? d.registry : undefined, fromCatalog: !!catalog };
}
