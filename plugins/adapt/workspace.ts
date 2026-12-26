import type { JSX } from "nsh";
import type { WorkspaceTab } from "../../client/app/shell/detail-layout";
import type { DetailData } from "../../client/app/features/workspace/parts";
import type { DshStore } from "../../client/shared/app-store";
import type { IconName } from "../../client/components/gallery-ui";
import { getActiveAppPlugins } from "./app";

export interface WorkspaceActivity {
  id: string;
  title: string;
  status: "attention" | "running" | "done";
  updatedAt: number;
}

export interface WorkspaceResources {
  renderSection(props: { store: DshStore; open(id: string): void; close(id: string): void }): JSX.Element;
  renderIcon(props: { store: DshStore; id?: string; size: number; tint: string }): JSX.Element;
}

export interface WorkspaceSlot {
  tab: `plugin:${string}`;
  commands: string[];
  agents?: boolean;
  display: [IconName, string, string];
  resources?: WorkspaceResources;
  render(props: {
    model: DetailData;
    initialValue?: string;
    resourceId?: string;
    bindResource?(id: string): void;
    active: () => boolean;
    agent?: { parentSessionId: string; childSessionId: string };
    agentTitle?: string;
    title(value: string): void;
    revealMain(): void;
  }): JSX.Element;
}

export function workspaceSlots(store: DshStore) {
  return getActiveAppPlugins(store).flatMap(p => p.workspaceSlot ? [p.workspaceSlot] : []);
}

export function workspaceCommand(store: DshStore, cmd: string): WorkspaceTab | undefined {
  return workspaceSlots(store).find(slot => slot.commands.includes(cmd))?.tab;
}

export function agentTab(store: DshStore) {
  return workspaceSlots(store).find(slot => slot.agents)?.tab;
}
