import { rewindCommand } from "../adapt/rewind/command";
import { memoryCommand } from "../adapt/memory/command";

export const emptyPromptAction = rewindCommand;
export const terminalCommands = [emptyPromptAction, memoryCommand] as const;
export type TerminalCommand = (typeof terminalCommands)[number]["name"];
