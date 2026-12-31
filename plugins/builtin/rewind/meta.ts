import { rewindCommand } from "./shared/command";

export const metadata = {
  id: "rewind",
  order: 0,
  packages: [],
  terminalCommands: [rewindCommand],
} as const;
