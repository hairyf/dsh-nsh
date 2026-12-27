// Only this App prerelease is approved. Stable tags keep their existing namespace.
const alpha = "0.1.0-alpha.1";

export function appVersion(value: unknown): string {
  if (
    typeof value !== "string" ||
    (value !== alpha && !/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(value))
  ) {
    throw new Error(`Expected a bare App version X.Y.Z or ${alpha}`);
  }
  return value;
}

export function isAppAlpha(version: string): boolean {
  return appVersion(version) === alpha;
}

export function appTag(version: string): string {
  return isAppAlpha(version) ? `app-v${version}` : `v${version}`;
}

export function nativeVersion(version: string): string {
  return isAppAlpha(version) ? version.slice(0, version.indexOf("-")) : version;
}
