import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import config from "../../../nsh.json" with { type: "json" };
import { matrix } from "../release/draft.ts";
import { mobile } from "../release/release.ts";
import { appVersion } from "../release/version.ts";
import { runners } from "../tui/packages.ts";

const systems: Record<string, string> = {
  linux: "Linux",
  macos: "macOS",
  windows: "Windows",
  android: "Android",
  ios: "iOS",
};
const desktop = {
  linux: runners["linux-x64"],
  macos: runners["darwin-arm64"],
  windows: runners["win32-x64"],
};
const app = { ...desktop, android: desktop.linux, ios: desktop.macos };

function hosts(product: "App" | "TUI", systemsToRun: Record<string, string>) {
  return Object.entries(systemsToRun).map(([platform, runner]) => ({
    id: product.toLowerCase() + "-" + platform,
    name: product + " (" + systems[platform] + ")",
    product,
    platform,
    runner,
  }));
}
export const platforms = [...hosts("App", app), ...hosts("TUI", desktop)];

const flavors: Record<string, string> = { standard: "Desktop", offline: "Offline", dnsh: "TUI" };
const native = matrix(config.version, new Set()).include.map((row) => {
  const platform = row.platform.replace("darwin", "macos").replace("win32", "windows");
  const name = flavors[row.flavor] + " (" + systems[platform] + ", " + row.arch + ")";
  return { ...row, name, platform };
});
export const packages = [
  ...native,
  ...Object.keys(mobile).map((id) => {
    const platform = id.slice("mobile-".length);
    return { id, platform, name: "Mobile (" + systems[platform] + ")", flavor: "mobile" };
  }),
];

export function selectTargets(
  kind: string,
  selection: string,
  platform: string,
  flavor: string,
  arch = "all",
) {
  const targets = kind === "platforms" ? platforms : packages;
  const ids: string[] | undefined = selection ? JSON.parse(selection) : undefined;
  if (ids) assert(Array.isArray(ids));
  const selected = targets.filter((row) => {
    if (ids) return ids.includes(row.id);
    if (platform && platform !== "all" && row.platform !== platform) return false;
    if (arch && arch !== "all" && "flavor" in row) {
      if (row.platform === "ios" && arch !== "arm64") return false;
      if ("arch" in row && row.arch !== arch) return false;
    }
    const group =
      "product" in row ? row.product.toLowerCase() : row.flavor === "dnsh" ? "tui" : row.flavor;
    return !flavor || flavor === "all" || group === flavor;
  });
  assert(
    selected.length && (!ids || selected.length === ids.length),
    "No matching targets or invalid selection",
  );
  return selected;
}

if (import.meta.main) {
  const { SELECTION = "", PLATFORM = "", FLAVOR = "", VERSION, GITHUB_OUTPUT } = process.env;
  const kind = process.argv[2];
  assert(kind === "platforms" || kind === "packages");
  const selected = selectTargets(kind, SELECTION, PLATFORM, FLAVOR, process.env.ARCH);
  const include = selected.filter((row) => "runner" in row);
  const outputs = {
    matrix: { include },
    native: include.length > 0,
    android: selected.some((row) => row.id === "mobile-android"),
    ios: selected.some((row) => row.id === "mobile-ios"),
    tui: selected.some((row) => "flavor" in row && row.flavor === "dnsh"),
    version: appVersion(VERSION || config.version),
  };
  for (const [key, value] of Object.entries(outputs)) {
    appendFileSync(
      GITHUB_OUTPUT!,
      key + "=" + (typeof value === "string" ? value : JSON.stringify(value)) + "\n",
    );
  }
  console.log(selected.map((row) => row.name).join("\n"));
}
