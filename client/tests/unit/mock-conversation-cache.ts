import { mock } from "bun:test";

// Bun has no NSH package resolver. Native message-list tests use the real QueryClient.
mock.module("../../shared/conversation-cache", () => ({
  previewLimit: 48,
  previewItems: (items: unknown[]) => items.slice(-48),
  previewValue: (value: unknown) => value,
  createPreviewCache() {
    const pages = new Map<string, unknown>();
    return {
      read: (key: unknown) => pages.get(JSON.stringify(key)),
      save: (key: unknown, page: unknown) => pages.set(JSON.stringify(key), page),
      clear: () => pages.clear(),
    };
  },
}));
