import { mount } from "nsh";
import { compactWindow } from "../utils/geometry";
import { createManagement } from "../../shared/management";
import type { DshStore } from "../../shared/app-store";
import { Mcp } from "../pages/extensions";

mount(() => {
  const settings = () => ({ lang: "en" });
  let reads = 0, name = "";
  const management = createManagement({
    snapshot: { settings: settings() }, callAsync: async () => [],
    async requestAsync(action: string, args: {revision: string; draft: {name: string; url: string}}) {
      if (action === "mcp/list") {
        if (!reads++) return null;
        return { available: true, revision: `v${reads}`, servers: name ? [{id:"saved", name, state:"on"}] : [] };
      }
      if (action === "mcp/save" && args.revision === "v2" && args.draft.url === "https://example.invalid/mcp") {
        name = args.draft.name;
        return null;
      }
      throw Error("Unexpected request");
    }, showNotice() {},
  } as unknown as Parameters<typeof createManagement>[0]);
  const store = {
    settings, runtime: () => ({connected: true}), management,
    deviceScope: () => '["local","","default"]', workspaces: () => [],
    transcript: () => ({ cwd: "/projects" }), requestAsync: async () => [],
  } as unknown as DshStore;
  return <Mcp store={store} navigate={() => {}} compact={compactWindow()} />;
});
