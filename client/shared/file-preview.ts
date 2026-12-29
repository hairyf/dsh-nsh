import type { DshStore } from "./app-store";
import type { FilePreviewRequest } from "./contracts/rpc";
import type { TranscriptItem } from "./domain-types";
import { relative } from "./workspace-access";

// Paths in messages are untrusted. The host enforces the same root after
// resolving symlinks. An attachment name alone never grants access to a file.
export function previewPath(cwd: string, path: string) {
  const name = path.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
  if (!cwd || !name || /[\p{Cc}]|^\/\/|\/$/u.test(name)) return null;
  const absolute = /^(?:[a-z]:)?\//i.test(name);
  if (!absolute && name.includes(":")) return null;
  return relative(cwd, absolute ? name : cwd.replace(/[\\/]+$/, "") + "/" + name) || null;
}

export function messageFile(store: DshStore, item: TranscriptItem, index: number): FilePreviewRequest | undefined {
  const file = item.attachments[index];
  const sessionId = store.activeSessionId();
  const { cwd, sessionId: loaded } = store.transcript();
  if (!file || !sessionId || sessionId !== loaded) return;
  // A gateway may only serve images. A recently sent document is still
  // available in this device/session's bounded, in-memory upload cache.
  const recent = item.role === "user" && item.requestId && store.recentFiles(item.requestId)[index];
  if (recent && recent.kind === "file" && recent.name === file.name && recent.size === file.sizeBytes)
    return { name: file.name, mediaType: recent.mediaType, data: recent.data };
  if (file.id) return { sessionId, attachmentId: file.id };
  const path = cwd && file.path && previewPath(cwd, file.path);
  if (cwd && path) return { sessionId, cwd, path };
}

export function previewError(reason: unknown, t: (cn: string, en: string) => string) {
  const message = reason instanceof Error ? reason.message : String(reason);
  if (/attachment\/(unavailable|not-found|host-required|invalid-id)/.test(message))
    return t("当前设备无法读取此附件。", "This attachment is unavailable on the current device.");
  if (message.includes("preview/too-large")) return t("文件过大，无法预览。", "This file is too large to preview.");
  if (message.includes("preview/invalid-document")) return t("无法解析此文档。", "Could not parse this document.");
  return message || t("无法读取文件", "Could not read file");
}
