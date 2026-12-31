import { mount, signal, Text, View } from "nsh";
import { NoticeToast } from "../ui/notice-toast";
import type { DshStore } from "../../shared/app-store";
import type { Provider } from "../../shared/providers";
import { Providers } from "../pages/providers";

mount(() => {
  const status = signal("");
  let loggedIn = false, signingIn = false;
  const state = () => ({ status: "signed-out", attempt: signingIn ? { id: "test", phase: "initializing" } : null });
  const oauth = () => ({ revision: 4, providers: ["chatgpt", "githubcopilot", "supergrok"].map(id => ({ id, authorized: loggedIn && id === "chatgpt", available: true, enabled: false, models: [] })) });
  const sample: Provider = { id: "gateway", displayName: "Gateway", enabled: true, hasApiKey: true,
    protocol: "openai-completions", baseURL: "https://example.invalid/v1", models: [{ id: "group/model", name: "Example", enabled: true }] };
  const store = {
    starting: () => false, runtime: () => ({ connected: true, profile: "fixture" }),
    request(action: string) {
      if (action === "account/watch") return { revision: 1, credentialsRevision: 0, state: state() };
      if (action === "account/getState") return state();
      if (action === "account/startSignIn") { signingIn = true; return state(); }
      throw Error("Unexpected account action");
    },
    settings: () => ({ lang: "en" }), models: () => [], channels: () => [], readCatalog() {},
    async requestAsync(action: string, args: { provider: Provider; revision: number; apiKey?: string }) {
      if (action === "providers/oauthList") return oauth();
      if (action === "providers/oauthStart") return { attemptId: "mock", status: "pending", code: "ABCD-TEST" };
      if (action === "providers/oauthPoll") { loggedIn = true; return { attemptId: "mock", status: "success" }; }
      if (action === "providers/oauthLogout") { loggedIn = false; return oauth(); }
      if (action === "providers/list") return { revision: 4, providers: [sample] };
      if (action === "providers/discover") return { models: [{ id: "group/model" }, { id: "discovered" }] };
      if (action === "providers/save") {
        const d = args.provider;
        status.set(`${args.revision}:${d.id}:${d.models.length}:${d.protocol}:${args.apiKey ? "key" : "unchanged"}`);
        if (d.id === "openai") {
          const asr = d.models.filter((m) => m.type === "asr" && m.enabled !== false);
          status.set([args.revision, d.enabled, !!args.apiKey, asr.length].join(":"));
        }
        return { revision: args.revision + 1, providers: [{ ...d, hasApiKey: true }] };
      }
      throw Error("private details");
    },
  } as unknown as DshStore;
  return <View style={{ flex: 1 }}><NoticeToast /><Providers compact={false} store={store} navigate={() => {}} /><Text>{status()}</Text></View>;
});
