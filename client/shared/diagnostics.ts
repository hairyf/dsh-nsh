import { cleanup, signal } from "nsh";
import type { DshStore } from "./app-store";
import type { LoggingInfo, LoggingSettings, RpcResult } from "./contracts/rpc";

export const logLevels = ["trace", "debug", "info", "warn", "error"].map((value) => ({
  value,
  title: value[0].toUpperCase() + value.slice(1),
}));

type Bundle = RpcResult<"runtime/loggingExport">;
type SendBundle = (bundle: Bundle, active: () => boolean) => Promise<boolean>;

/** Each mounted page owns its requests, disclosure state and privacy confirmation. */
export function createDiagnostics(store: DshStore, sendBundle?: SendBundle) {
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  const device = store.deviceScope();
  const info = signal<LoggingInfo | null>(null);
  const busy = signal("");
  const error = signal("");
  const message = signal("");
  const confirm = signal<boolean | null>(null);
  const preview = signal<{ name: string; text: string } | null>(null);
  const exported = signal("");
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const active = () => !disposed && store.deviceScope() === device;

  async function run(action: string, failure: string, request: () => Promise<void>) {
    if (busy() || !active()) return;
    busy.set(action);
    error.set("");
    message.set("");
    confirm.set(null);
    try {
      await request();
    } catch {
      if (active()) error.set(failure);
    } finally {
      if (active()) busy.set("");
    }
  }

  function load(refresh = false) {
    return run(
      "load",
      t("无法读取日志信息，请重试。", "Could not load log information. Try again."),
      async () => {
        const value = await store.requestAsync<LoggingInfo>("runtime/loggingInfo");
        if (!active()) return;
        preview.set(null);
        info.set(value);
        if (refresh) message.set(t("已刷新日志信息", "Log information refreshed"));
      },
    );
  }

  function update(patch: Partial<LoggingSettings>) {
    return run("save", t("保存失败，请重试。", "Could not save. Try again."), async () => {
      const value = await store.requestAsync<LoggingInfo>("runtime/loggingUpdate", patch);
      if (!active()) return;
      preview.set(null);
      info.set(value);
    });
  }

  function open() {
    return run(
      "open",
      t("无法打开目录，请复制路径后重试。", "Could not open the folder. Copy the path and retry."),
      async () => {
        await store.requestAsync("runtime/loggingOpen");
      },
    );
  }

  function read(name: string) {
    return run(
      "read",
      t("读取失败，请刷新后重试。", "Could not read the log. Refresh and try again."),
      async () => {
        preview.set(null);
        const text = await store.requestAsync<string>("runtime/loggingRead", { name });
        if (active()) preview.set({ name, text });
      },
    );
  }

  function prepare() {
    if (busy() || !info()) return;
    error.set("");
    message.set("");
    exported.set("");
    confirm.set(info()!.includeSensitive);
  }

  const warning = () =>
    confirm()
      ? t(
          "诊断包将包含敏感调试信息，可能涉及提示词、模型回复、工具参数和文件路径。请只保存到可信位置，并在分享前检查内容。",
          "This bundle includes sensitive details such as prompts, replies, tool arguments and file paths. Save it to a trusted location and review it before sharing.",
        )
      : t(
          "诊断包可能包含本机路径、运行环境和错误详情。请只保存到可信位置，并在分享前检查内容。",
          "The bundle may contain local paths, runtime details and error information. Save it to a trusted location and review it before sharing.",
        );

  function exportBundle() {
    const includeSensitive = confirm();
    if (includeSensitive === null) return;
    return run(
      "export",
      t("导出失败，请刷新后重试。", "Could not export. Refresh and try again."),
      async () => {
        const next = await store.requestAsync<LoggingInfo>("runtime/loggingInfo");
        if (!active()) return;
        info.set(next);
        preview.set(null);
        if (next.includeSensitive !== includeSensitive) {
          confirm.set(next.includeSensitive);
          error.set(
            t(
              "敏感信息设置已更改，请重新确认。",
              "Privacy settings changed. Please confirm again.",
            ),
          );
          return;
        }
        const bundle = await store.requestAsync<Bundle>("runtime/loggingExport", {
          includeSensitive,
          reveal: !sendBundle,
          download: !!sendBundle,
        });
        if (!active()) return;
        exported.set(bundle.path);
        if (sendBundle) {
          try {
            const sent = await sendBundle(bundle, active);
            if (active())
              message.set(
                sent
                  ? t("已分享诊断包", "Diagnostics shared")
                  : t("已取消分享", "Sharing cancelled"),
              );
          } catch {
            if (active())
              error.set(
                t(
                  "诊断包已保存在本机，分享失败，请重试。",
                  "Bundle saved locally. Could not share it. Try again.",
                ),
              );
          }
        } else if (bundle.revealed === false) {
          message.set(
            t("诊断包已导出，未能打开文件夹。", "Bundle saved. Could not open the folder."),
          );
        }
      },
    );
  }

  void load();
  return {
    info,
    busy,
    error,
    message,
    confirm,
    preview,
    exported,
    load,
    update,
    open,
    read,
    prepare,
    warning,
    exportBundle,
  };
}

export function crashLabel(stage: string, zh: boolean) {
  switch (stage) {
    case "client":
      return zh ? "客户端异常退出" : "Unexpected client exit";
    case "startup":
      return zh ? "DSH 启动时退出" : "DSH exited at startup";
    case "handshake":
      return zh ? "DSH 连接时退出" : "DSH exited during connection";
    default:
      return zh ? "DSH 运行时异常退出" : "Unexpected DSH exit";
  }
}
