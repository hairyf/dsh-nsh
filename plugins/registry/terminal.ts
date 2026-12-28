import { rewindCommand } from "../adapt/rewind/command";

export const emptyPromptAction = rewindCommand;
export const terminalCommands = [emptyPromptAction] as const;
export type TerminalCommand = (typeof terminalCommands)[number]["name"];
