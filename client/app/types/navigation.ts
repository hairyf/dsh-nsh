export type AppPage =
  | "chats"
  | "devices"
  | "settings"
  | "features"
  | "plugins"
  | "terminal"
  | "files"
  | "git"
  | "schedules"
  | `library:${string}`
  | "providers"
  | `plugin:${string}`;

export type Navigation = (page: AppPage) => void;
