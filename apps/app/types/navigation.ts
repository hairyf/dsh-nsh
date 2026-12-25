export type AppPage = "chats" | "devices" | "agents" | "settings" | "features" | "plugins" | "terminal" | "files" | "git" | "schedules" | "mcp" | "providers";

export type Navigation = (page: AppPage) => void;
