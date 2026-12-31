import { host, mount, signal, Text, View } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { LoggingInfo, LoggingSettings } from "../../shared/contracts/rpc";
import { DiagnosticsPage } from "../pages/diagnostics";
import { NoticeToast } from "../ui/notice-toast";

mount(() => {
  const info: LoggingInfo = {
    level: "trace",
    includeSensitive: false,
    dir: "/tmp/dsh-nsh/logs/session-1",
    files: ["app.log"],
    crashes: [
      {
        at: 1760000000000,
        stage: "runtime",
        reason: "exit code 42",
        dir: "/tmp/dsh-nsh/logs/session-0",
      },
    ],
    recovery: {
      at: 1760000000000,
      line: 17,
      column: 4,
      source: "/tmp/backups/last-good.json",
      preserved: "/tmp/backups/damaged.json",
    },
  };
  let fail = !!host.params.fail;
  let reads = 0;
  const exports = signal(0);
  const store = {
    deviceScope: () => JSON.stringify(["local", null, "nsh"]),
    settings: () => ({ lang: host.params.zh ? "zh-CN" : "en" }),
    async requestAsync(action: string, args: Partial<LoggingSettings>) {
      if (action === "runtime/loggingInfo") {
        if (fail) {
          fail = false;
          throw Error("private details");
        }
        if (++reads === 2 && host.params.changed) info.includeSensitive = true;
        return { ...info };
      }
      if (action === "runtime/loggingUpdate") return { ...Object.assign(info, args) };
      if (action === "runtime/loggingOpen") return true;
      if (action === "runtime/loggingRead") return "Debug sessions/list";
      if (action === "runtime/loggingExport" && args.includeSensitive === info.includeSensitive) {
        exports.update((value) => value + 1);
        return {
          path: info.dir + "/test.zip",
          revealed: true,
          base64: "UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==",
        };
      }
      throw Error(action);
    },
  } as unknown as DshStore;
  return (
    <View style={{ flex: 1 }}>
      <NoticeToast />
      <DiagnosticsPage store={store} compact={!!host.params.compact} navigate={() => {}} />
      <If when={exports() > 0}>
        <Text>Bundles saved: {exports()}</Text>
      </If>
    </View>
  );
});
