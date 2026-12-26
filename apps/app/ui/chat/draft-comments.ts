import type { DshStore } from "../../../../shared/app-store";

export function addBrowserComment(store: DshStore, item: { title: string; url: string; text: string; comment: string }) {
  store.addDraftComment({ kind: "browser", ...item });
}
