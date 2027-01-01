import { bindPicker } from "../shared/runtime";
import { mount, signal, Text, View, windowSize } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import { createKernelPicker, type KernelStatus } from "../shared/picker";
import { KernelSettings } from "./settings";

mount(() => {
  const codex: KernelStatus = {
    id: "codex",
    command: "codex", provider:"third-kernel-codex", modelsLoaded:false,
    install: {supported:true,kind:'npm',label:'Codex'},
    name: "Codex",
    auth: "missing",
    installed: true,
    version: "1.0.0",
    executablePath: "/host/codex",
    models: [],
  };
  const claude: KernelStatus = {
    id: "claude",
    command: "claude", provider:"third-kernel-claude", modelsLoaded:false,
    name: "Claude Code",
    auth: "missing",
    installed: false,
    install: { supported: true, kind:'npm',label:'Claude Code' },
    models: [],
  };
  const actions = signal<string[]>([]);
  const kernel = createKernelPicker(
    {
      async requestAsync<T>(action: string, args: Record<string, unknown> = {}) {
        const body = args.body as {
          kernelId?: string;
          action?: string;
          method?: string;
          loginId?: string;
          authOnly?: boolean;
          refresh?: boolean;
          expectedPath?: string;
        };
        if (action !== "dsh/http") throw Error("Unexpected bridge action");
        if (args.path === "/api/third-kernel/detect" && (body.authOnly || body.refresh))
          return { kernels: [codex, claude] } as T;
        if (body.action !== "status")
          actions.update((list) => [...list, body.method ?? body.action ?? "unexpected"]);
        if (
          args.path === "/api/third-kernel/install" &&
          body.kernelId === "codex" &&
          body.action === "check"
        )
          return {
            update: { manageable: true, updateAvailable: true, latestVersion: "1.2.0" },
          } as T;
        if (args.path === "/api/third-kernel/install" && body.kernelId === "codex" && body.action === "uninstall" && body.expectedPath === codex.executablePath)
          return {kernel:{...codex,installed:false,executablePath:undefined,install:{supported:true}}} as T;
        if (args.path === "/api/third-kernel/auth" && body.kernelId === "codex") {
          if (body.action === "login" && body.method === "device-code")
            return {
              kernel: {
                ...codex,
                loginJob: {
                  state: "waiting",
                  loginId: "device",
                  method: body.method,
                  code: "ABCD-1234",
                },
              },
            } as T;
          if (body.action === "cancel" && body.loginId === "device") return { kernel: codex } as T;
          if (body.action === "login" && body.method === "api-key") return {
            kernel: {...codex, loginJob:{state:"waiting",loginId:"key",method:"api-key",acceptsCode:true}},
          } as T;
          if (body.action === "cancel" && body.loginId === "key") return { kernel: codex } as T;
        }
        if (args.path === "/api/third-kernel/install" && body.kernelId === "claude") {
          if (body.action === "cancel") return { kernel: claude } as T;
          if (body.action === "start" || body.action === "status")
            return {
              kernel: {
                ...claude,
                installJob: {
                  stage: "output",
                  progress: body.action === "start" ? 20 : 55,
                  progressText: "npm WARN simulated output",
                },
              },
            } as T;
        }
        throw Error("Unexpected kernel request");
      },
      showNotice() {},
    },
    () => null,
    () => false,
    () => {},
  );
  const store = { settings: () => ({ lang: "en" }) } as unknown as DshStore;
  bindPicker(store, kernel);
  return (
    <View style={{ flex: 1 }}>
      <KernelSettings store={store} compact={windowSize().width < 600} back={() => {}} />
      <Text>{`actions:${actions().join(",")}`}</Text>
    </View>
  );
});
