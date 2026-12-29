import { rewindCommand } from "../adapt/rewind/command";
import { memoryCommand } from "../adapt/memory/command";
import { MemoryPicker } from "../adapt/memory/tui/picker";
import type { JSX } from "nsh";
import type { OverlayKind } from "../../client/shared/domain-types";
import type { TerminalAction, TerminalOverlayProps } from "../../client/inject/terminal-actions";
import { speechTerminal } from "../adapt/speech/terminal";
import { RewindPicker } from "../adapt/rewind/tui/picker";
import type { TuiPluginAdapter } from "../../client/inject/tui-types";
import { sidechatTuiPlugin } from "../adapt/sidechat/tui";
import { supermeshTuiPlugin } from "../adapt/supermesh/tui";
import { thirdKernelTuiPlugin } from "../adapt/kernel/tui";
export const tuiPlugins: readonly TuiPluginAdapter[] = [
  sidechatTuiPlugin,
  supermeshTuiPlugin,
  thirdKernelTuiPlugin,
];

export const terminalExtensions: readonly TerminalAction[] = [speechTerminal];
export const terminalOverlays: Partial<
  Record<NonNullable<OverlayKind>, (props: TerminalOverlayProps) => JSX.Element>
> = {
  [rewindCommand.name]: RewindPicker,
  [memoryCommand.name]: MemoryPicker,
};
