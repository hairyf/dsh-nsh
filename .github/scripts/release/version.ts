// The initial alpha series reserves native build numbers 1..1000 before 0.1.0.
export function appVersion(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^(?:(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}|0\.1\.0-alpha\.(?:[1-9]\d{0,2}|1000))$/.test(value)
  ) {
    throw Error("Expected a bare App version X.Y.Z or 0.1.0-alpha.N");
  }
  return value;
}
export function isAppAlpha(version: string) {
  return appVersion(version).includes("-alpha.");
}
export function appTag(version: string) {
  return "v" + appVersion(version);
}
export function nativeVersion(version: string) {
  return appVersion(version).split("-")[0];
}
