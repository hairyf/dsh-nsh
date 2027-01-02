import type { IconName } from "../components/gallery-ui";
export interface PluginMeta {
  id: string;
  packageName: string;
  installSpec?: string;
  /** Provider routes managed by this package and unavailable while disabled. */
  modelProviderPrefixes?: readonly string[];
  auxiliaryModels?: Readonly<Record<string, { zh: string; en: string }>>;
  /** Supplied by the Host. Only offer a package if the Host actually lists it. */
  hostProvided?: boolean;
  hostRowId?: string;
  requiredRows?: readonly string[];
  componentRows?: readonly string[];
  enabledSetting?: { ns: string; key: string };
  /** A module supplied and managed by this bundle, with no independent install. */
  embeddedIn?: string;
  /** Only expose the graphical UI on desktop; services and TUI are independent. */
  desktopOnly?: boolean;
  /** Exact host titles of durable workspaces initially pinned in the classic sidebar. */
  defaultPinnedWorkspaces?: readonly string[];
  /** A durable workspace managed by the adapter, also covered by Hide default workspace. */
  defaultWorkspaceSuffix?: string;
  /** Dedicated workspace whose sessions belong to a separate conversation mode. */
  modeWorkspaceSuffix?: string;
  title: { zh: string; en: string };
  description: { zh: string; en: string };
  icon: IconName;
  cardIconSize?: number;
}
