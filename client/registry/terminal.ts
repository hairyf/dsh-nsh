import { manifests } from "./manifests.generated";

export const terminalCommands = manifests.flatMap((entry) =>
  "terminalCommands" in entry ? entry.terminalCommands : [],
);
export const emptyPromptAction = terminalCommands[0];
export type TerminalCommand = (typeof terminalCommands)[number]["name"];
