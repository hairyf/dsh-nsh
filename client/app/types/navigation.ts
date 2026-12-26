export type AppPage =
  | "chats" | "devices" | "settings" | "features" | "plugins"
  | "terminal" | "files" | "git" | "schedules" | "mcp" | "providers"
  | `plugin:${string}`;

export type Navigation = (page: AppPage) => void;
