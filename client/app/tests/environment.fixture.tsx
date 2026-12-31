import { NoticeToast } from "../ui/notice-toast";
import { host, mount, signal, Text, View } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { RpcParams, RpcResult } from "../../shared/domain-types";
import { Button } from "../../components/gallery-ui";
import { EnvironmentPage, environmentSummary } from "../pages/environment";

mount(() => {
  const saved = signal("");
  const copied = signal("");
  const pending = signal(false);
  let releaseDownload: () => void;
  let fail = host.params.failOnce;
  const report: RpcResult<"runtime/environment"> = {
    appVersion: "1.0.0",
    platform: "windows-x64",
    proxy: "",
    mode: "auto",
    memoryMb: null,
    tools: [
      {
        name: "DSH",
        compatible: true,
        source: "managed",
        version: "1.2.3",
        path: "C:/private/dsh",
        systemCompatible: false,
        managed: true,
        canSwitch: false,
      },
      {
        name: "Node.js",
        compatible: true,
        source: "system",
        version: "v22.0.1",
        path: "C:/Users/test/tools/bin/node.exe",
        systemCompatible: true,
        managed: false,
        canSwitch: true,
      },
      {
        name: "npm",
        compatible: false,
        source: "managed",
        version: "10.1.1",
        path: "C:/managed/npm",
        systemCompatible: false,
        managed: true,
        canSwitch: false,
      },
      {
        name: "pnpm",
        compatible: false,
        source: "missing",
        version: null,
        path: null,
        systemCompatible: false,
        managed: true,
        canSwitch: false,
      },
    ],
  };
  if (host.params.legacy) {
    for (const item of report.tools) {
      delete item.systemCompatible;
      delete item.managed;
      delete item.canSwitch;
    }
  }
  const summary = environmentSummary({ ...report, proxy: "http://secret@private" });
  const store = {
    deviceScope: () => JSON.stringify([host.params.remote ? "remote" : "local", null, "nsh"]),
    runtime: () => ({ connected: true, profile: "nsh", serverUrl: "http://127.0.0.1:4820" }),
    settings: () => ({ lang: "en" }),
    async requestAsync(action: string, args: Record<string, unknown>) {
      if (action === "runtime/doctor")
        return {
          checks: [
            {
              id: "profile",
              ok: true,
              label: "Profile",
              detail: "C:/Users/test/.dsh/profiles/nsh",
            },
          ],
        };
      if (action === "runtime/environment") return report;
      if (action === "runtime/proxyTest" && args.proxy === "http://localhost:7890")
        return { ok: true };
      if (action === "runtime/environmentSave" && Object.keys(args).length === 1) {
        const patch: RpcParams<"runtime/environmentSave"> = args;
        if (patch.commands?.["Node.js"] && host.params.hold) {
          await new Promise<void>((resolve) => {
            releaseDownload = resolve;
            pending.set(true);
          });
          pending.set(false);
          if (fail) {
            fail = false;
            throw Error("private details");
          }
        }
        Object.assign(report, patch);
        const managed = report.mode === "managed" || !!report.commands?.["Node.js"];
        const tools = report.tools.map((item) =>
          item.name === "Node.js"
            ? {
                ...item,
                managed,
                canSwitch: report.mode === "auto",
                source: managed ? "managed" : "system",
                path: managed ? "C:/managed/node.exe" : item.path,
              }
            : item,
        );
        saved.set(
          patch.commands
            ? JSON.stringify(patch.commands)
            : `${report.mode}|${report.memoryMb}|${report.proxy}`,
        );
        return { ...report, tools };
      }
      throw Error("private details");
    },
  } as unknown as DshStore;
  return (
    <View style={{ flex: 1 }}>
      <NoticeToast />
      <If when={pending()}>
        <Button label="Finish download" onPress={() => releaseDownload()} />
      </If>
      <EnvironmentPage
        writeText={async (value) => {
          copied.set(value);
          return "ok";
        }}
        store={store}
        compact={false}
        navigate={() => {}}
      />
      <Text>{saved()}</Text>
      <Text>
        {copied() === "C:/Users/test/tools/bin/node.exe"
          ? "full path copied"
          : copied() === summary
            ? "summary copied"
            : ""}
      </Text>
      <Text>
        {summary === "App: 1.0.0\nDSH: 1.2.3\nNode.js: v22.0.1\nnpm: 10.1.1\npnpm: —"
          ? "versions only"
          : "invalid summary"}
      </Text>
    </View>
  );
});
