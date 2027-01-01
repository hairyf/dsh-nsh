import { dshSlots } from "../client/inject/dsh-slots";
import { readFileSync } from "node:fs";
import { format } from "oxfmt";

function excerpt(file: string, from: string, until?: string) {
  const text = readFileSync("client/" + file, "utf8").replaceAll("\r\n", "\n");
  const start = text.indexOf(from);
  const end = until ? text.indexOf(until, start) : text.length;
  if (start < 0 || end < 0) throw Error("extension contract changed in " + file);
  return text.slice(start, end);
}
const declarations = [
  excerpt("app/utils/notify/chat_alerts.ts", "export type AlertKind", "\n"),
  'import type { JSX, TextStyle, ViewStyle } from "nsh";',
  'import type { Data, DshStore, Bundle, SessionSummary, TranscriptItem, QueuedMessage } from "./index";',
  "export type SlotName = " +
    Object.keys(dshSlots)
      .map((name) => JSON.stringify(name))
      .join(" | ") +
    ";",
  excerpt(
    "shared/notification-settings.ts",
    "export interface NotificationOption",
    "export const notificationOptions",
  ),
  excerpt(
    "app/utils/notify/activity.ts",
    "export interface Activity",
    "export function classicActivity",
  ),
  excerpt("components/gallery-ui/icons.tsx", "export type IconName", '  | "hamburger";') +
    '  | "hamburger";',
  excerpt("app/types/navigation.ts", "export type AppPage"),
  excerpt("app/shell/detail-layout.ts", "export type SessionTab", "export const commandTabs"),
  excerpt(
    "app/utils/session-notifications.ts",
    "export interface NotificationTarget",
    "export type Banner",
  ),
  excerpt("inject/types.ts", "export interface PluginMeta"),
  excerpt(
    "shared/contracts/models.ts",
    "export interface TeamMember",
    "export interface BackgroundJob",
  ),
  excerpt(
    "inject/builtin-types.ts",
    "export type PluginRequirement",
    "export interface BuiltinManifest",
  ),
  excerpt("inject/app-types.ts", "type PluginMountPoint").replaceAll(/import\("[^"\n]+"\)\./g, ""),
  excerpt("app/features/workspace/parts.tsx", "export type DetailData", "export const row").replace(
    "ReturnType<typeof projectTurns>",
    'Data<"workspace", unknown>',
  ),
  excerpt(
    "inject/workspace.ts",
    "export interface WorkspaceActivity",
    "export function workspaceSlots",
  ),
  excerpt("tui/types/navigation.ts", "export type TuiScene"),
  excerpt(
    "tui/side-panel/surface.tsx",
    "export interface Surface",
    "export function action",
  ).replace(
    "panel: SidePanel;",
    'panel: Data<"panel", { bind(handler: (key: string) => boolean): void }>;',
  ),
  excerpt("inject/panels.ts", "export interface PanelSlot", "export function tuiPanels"),
  excerpt("inject/tui-types.ts", "export interface TuiOverlayChoice").replace(
    'import("./panels").',
    "",
  ),
  excerpt(
    "inject/commands.ts",
    "export type PluginCommand",
    "export function createPluginCommands",
  ),
  excerpt("inject/actions.ts", "type MenuAction", "export function watchActions"),
  excerpt("inject/terminal-actions.ts", "type TerminalStyle", "export interface TerminalOverlay {"),
];
const file = "packages/extensions/adapters.d.ts";
const { code, errors } = await format(file, declarations.join("\n"));
if (errors.length) throw Error(JSON.stringify(errors));
if (process.argv.includes("--check")) {
  if ((await Bun.file(file).text()).replaceAll("\r\n", "\n") !== code)
    throw Error("Regenerate extension types with bun scripts/extension-types.ts");
} else await Bun.write(file, code);
