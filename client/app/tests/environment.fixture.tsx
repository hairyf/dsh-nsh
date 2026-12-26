import { Toaster } from "../../components/gallery-ui/toast";
import { mount, signal, Text, View } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { RpcResult } from "../../shared/domain-types";
import { EnvironmentPage, environmentSummary } from "../pages/environment";

mount(() => {
  const saved = signal(""); const copied = signal("");
  const report: RpcResult<"runtime/environment"> = {
    appVersion: "1.0.0", platform: "windows-x64", proxy: "", mode: "auto", memoryMb: null,
    tools: [
      { name: "DSH", compatible: true, source: "managed", version: "1.2.3", path: "C:/private/dsh" },
      { name: "Node.js", compatible: true, source: "system", version: "v22.0.1", path: "C:/Users/test/tools/bin/node.exe" },
      { name: "npm", compatible: false, source: "managed", version: "10.1.1", path: "C:/managed/npm" },
      { name: "pnpm", compatible: false, source: "missing", version: null, path: null },
    ],
  };
  const summary = environmentSummary({ ...report, proxy: "http://secret@private" });
  const store = {
    runtime: () => ({ connected: true, profile: "nsh", serverUrl: "http://127.0.0.1:4820" }),
    settings: () => ({ lang: "en" }),
    async requestAsync(action: string, args: Record<string, unknown>) {
      if (action === "runtime/doctor") return { checks: [{id:"profile", ok:true, label:"Profile", detail:"C:/Users/test/.dsh/profiles/nsh"}] };
      if (action === "runtime/environment") return report;
      if (action === "runtime/proxyTest" && args.proxy === "http://localhost:7890") return { ok: true };
      if (action === "runtime/environmentSave" && args.commands) {
        saved.set(JSON.stringify(args.commands));
        return { ...report, commands: args.commands };
      }
      if (action === "runtime/environmentSave" && Object.keys(args).length === 3) {
        saved.set(`${args.mode}|${args.memoryMb}|${args.proxy}`);
        return { ...report, ...args };
      }
      throw Error("private details");
    },
  } as unknown as DshStore;
  return <View style={{ flex: 1 }}>
    <Toaster />
    <EnvironmentPage writeText={async value => { copied.set(value); return "ok"; }} store={store} compact={false} navigate={() => {}} />
    <Text>{saved()}</Text><Text>{copied() === "C:/Users/test/tools/bin/node.exe" ? "full path copied" : copied() === summary ? "summary copied" : ""}</Text>
    <Text>{summary === "App: 1.0.0\nDSH: 1.2.3\nNode.js: v22.0.1\nnpm: 10.1.1\npnpm: —" ? "versions only" : "invalid summary"}</Text>
  </View>;
});
