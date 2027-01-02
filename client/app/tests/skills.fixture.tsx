import { keymap, mount, signal } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { InstalledSkill, SkillSource } from "../../shared/contracts/rpc";
import { dynamicApp } from "../../inject/dynamic";
import { createManagement } from "../../shared/management";
import { Plugins } from "../pages/extensions";
import { compactWindow } from "../utils/geometry";

mount(() => {
  const remote = signal(false);
  keymap.bind("mod+shift+4", () => remote.set(!remote()));
  const git: InstalledSkill = {
    name: "Git Review",
    description: "Review pull requests",
    path: "/home/me/skills/git/SKILL.md",
    enabled: true,
    manageable: true,
    modelInvocable: true,
    source: "user",
  };
  let installed: InstalledSkill[] = [
    git,
    {
      ...git,
      name: "Release notes",
      description: "Prepare release notes from the selected revisions.",
      path: "/home/me/skills/notes/SKILL.md",
    },
    {
      ...git,
      name: "Document review",
      description: "Inspect the structure and contents of documents.",
      path: "/project/.agents/skills/doc/SKILL.md",
      manageable: false,
      toggleable: true,
      source: "project" as const,
    },
    {
      ...git,
      name: "Security audit",
      description: "Review dependency permissions and configuration.",
      path: "/project/.agents/skills/audit/SKILL.md",
      manageable: false,
      source: "project" as const,
    },
    {
      ...git,
      name: "Debug shell",
      description: "Diagnose terminal failures.",
      path: null,
      manageable: false,
      source: "host",
    },
    {
      ...git,
      name: "UI Design",
      description: "Review interface layouts.",
      path: null,
      manageable: false,
      source: "host",
    },
  ];
  let attempts = 0;
  let failedImport = "";
  let failDownload: (() => void) | undefined;
  let polls = 0;
  let pageAttempts = 0;
  const many = signal(false);
  keymap.bind("mod+shift+1", () => many.set(true));
  let failSystem = false;
  keymap.bind("mod+shift+2", () => {
    failSystem = true;
  });
  const list = () => {
    if (many())
      return ["user", "host"].flatMap((source) =>
        Array.from({ length: 10 }, (_, i) => ({
          ...git,
          source,
          manageable: source === "user",
          name: source + "-tool-" + i,
        })),
      );
    return remote()
      ? [{ ...git, name: "Peer skill", source: "host", manageable: false }]
      : installed;
  };
  const market = [
    {
      id: "notes",
      name: "Changelog Writer",
      description: "Drafts release notes from commit ranges and pull requests.",
      source: "openbitfun/skills",
      sourceId: "main",
      marketName: "Registry",
      installs: 1420,
      url: "https://skills.sh/",
    },
  ];
  let sources: SkillSource[] = [
    {
      id: "main",
      name: "Registry",
      provider: "skills-sh",
      url: "https://skills.sh",
      enabled: true,
    },
  ];
  const settings = () => ({ lang: "en" });
  const management = createManagement({
    snapshot: { settings: settings() },
    requestAsync: async (method: string) =>
      method === "plugins/bundles"
        ? [{ name: "example", installed: true, enabled: true, rows: [] }]
        : [],
    callAsync: async () => [],
  } as unknown as Parameters<typeof createManagement>[0]);
  const store = {
    management,
    engineReady: () => true,
    settings,
    runtime: () => ({ connected: true, dshPid: 123 }),
    deviceScope: () => (remote() ? '["remote","peer","default"]' : '["local","","default"]'),
    activeSessionId: () => "demo-session",
    transcript: () => ({ cwd: "/packages", backend: "dsh" }),
    workspaces: () => [],
    readCatalog: () => {},
    requestAsync: async (
      action: string,
      args: {
        id: string;
        name: string;
        names: string[];
        requestId: string;
        path?: string;
        url: string;
        enabled: boolean;
        query: string;
        cursor?: string;
        sourceId?: string;
        sources: SkillSource[];
      },
    ) => {
      switch (action) {
        case "skills/list":
          return list();
        case "skills/inventory": {
          const items = list();
          if (!failSystem) return { items };
          failSystem = false;
          return {
            items: items.filter((item) => item.source !== "host"),
            systemError: "skills/system-unavailable",
          };
        }
        case "skills/detail":
          return {
            content:
              "\ufeff---\r\nname: git-review\r\ndescription: >\r\n  Frontmatter only.\r\n  Review pull requests.\r\n---\r\n# Review guide\r\n\r\nCheck the changed files.",
          };
        case "skills/marketDetail":
          if (!attempts++) throw new Error("Offline");
          return {
            content:
              "---\nname: changelog-writer\ndescription: >\n  Frontmatter only.\n  Write a changelog.\n...\n# Changelog Writer\n\nReview commits before publishing.",
          };
        case "skills/importProgress": {
          if (args.requestId !== failedImport) return { stage: "pending", completed: 0 };
          ++polls;
          if (polls <= 2) return { stage: "downloading", completed: 2048 };
          if (polls <= 4) return { stage: "downloading", completed: 4096, total: 8192 };
          failDownload?.();
          return { stage: "failed", completed: 4096, total: 8192 };
        }
        case "skills/importRepository": {
          if (args.url.endsWith("/retry")) {
            if (failedImport && polls < 5) throw new Error("Concurrent repository import");
            if (!args.requestId || args.requestId === failedImport)
              throw new Error("Missing or reused import request id");
            if (!failedImport) {
              failedImport = args.requestId;
              return new Promise((_, reject) => {
                failDownload = () => reject(new Error("Download interrupted"));
              });
            }
          }
          const result = {
            ...git,
            name: "from-repository",
            repository: args.url,
            path: "/home/me/skills/from-repository/SKILL.md",
          };
          const hidden = {
            ...result,
            repository: args.url.includes("/tree/")
              ? "https://github.com/backnotprop/pstack/tree/main/inactive"
              : args.url,
            name: "inactive-member",
            enabled: false,
            path: "/home/me/skills/inactive-member/SKILL.md",
          };
          installed = [...installed, result, hidden];
          return [result, hidden];
        }
        case "skills/removeRepository": {
          const names = installed
            .filter((item) => item.repository?.toLowerCase().split("/tree/")[0] === args.url)
            .map((item) => item.name);
          if (
            !names.length ||
            names.length !== args.names.length ||
            !names.every((name) => args.names.includes(name))
          )
            throw Error("Incorrect repository members");
          installed = installed.filter((item) => !names.includes(item.name));
          return { ok: true };
        }
        case "skills/toggle": {
          if (
            args.name === "Document review" &&
            args.path !== "/project/.agents/skills/doc/SKILL.md"
          )
            throw Error("Missing path");
          const item = {
            ...installed.find((item) => item.name === args.name)!,
            enabled: args.enabled,
          };
          installed = installed.map((skill) => (skill.name === args.name ? item : skill));
          return item;
        }
        case "skills/marketPage": {
          if (!many())
            return {
              items: market.filter((item) =>
                item.name.toLowerCase().includes(args.query.toLowerCase()),
              ),
              next: {},
            };
          if (args.sourceId === "extra")
            return {
              items: [
                { ...market[0], id: "extra-tool", sourceId: "extra", marketName: "Secondary" },
              ],
              next: {},
            };
          if (args.cursor && args.sourceId !== "main") throw Error("Missing market source");
          if (args.cursor === "after-8" && !pageAttempts++) {
            await new Promise((resolve) => setTimeout(resolve, 300));
            throw Error("Page interrupted");
          }
          const offset = args.cursor === "after-8" ? 8 : args.cursor === "after-16" ? 16 : 0;
          const rows = Array.from({ length: 17 }, (_, i) => ({
            ...market[0],
            id: "addon-" + i,
            name: "market-tool-" + i,
          })).filter((item) => item.name.includes(args.query));
          return {
            items: rows.slice(offset, offset + 8),
            next: rows.length > offset + 8 ? { main: "after-" + (offset + 8) } : {},
            errors:
              !args.sourceId && !args.query
                ? { extra: { marketName: "Secondary", error: "Source unavailable" } }
                : {},
          };
        }
        case "skills/install": {
          const item = market.find((item) => item.id === args.id)!;
          const result = {
            ...git,
            name: "changelog-writer",
            description: item.description,
            path: "/skills/notes/SKILL.md",
          };
          installed = [...installed, result];
          return result;
        }
        case "skills/sources":
          return sources;
        case "skills/saveSources":
          sources = args.sources;
          return sources;
        case "skills/remove":
          installed = installed.filter((skill) => skill.name !== args.name);
          return { ok: true };
        default:
          throw new Error(action);
      }
    },
  } as unknown as DshStore;
  dynamicApp.add(
    {
      meta: {
        id: "example",
        packageName: "example",
        title: { zh: "示例扩展", en: "Example tab" },
        description: { zh: "", en: "" },
        icon: "link",
      },
      mountPoints: ["app.library"],
      library: { page: "example", tab: {}, section: () => null },
    },
    store,
  );
  return (
    <Plugins store={store} compact={compactWindow()} navigate={() => {}} startChat={() => {}} />
  );
});
