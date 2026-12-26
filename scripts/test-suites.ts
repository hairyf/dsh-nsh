import { Glob, spawnSync } from "bun";

const suites = {
  plugins: ["bun", "test"],
  app: ["nsh", "test"],
  tui: ["nsh", "test", "--target", "tui"],
  windows: ["nsh", "test", "--target", "windows", "--headless"],
};
const target = process.argv[2] as keyof typeof suites;
const glob = new Glob("**/*.test.{ts,mjs}");
const files = ["client/app", "client/tui", "plugins/adapt"]
  .flatMap((dir) => [...glob.scanSync(dir)].map((file) => `./${dir}/${file.replaceAll("\\", "/")}`))
  .filter((file) => {
    if (file.includes("/tests/unit/") || file.endsWith(".mjs")) return target === "plugins";
    if (file.endsWith(".windows.test.ts")) return target === "windows";
    return target === (file.includes("/tui/") ? "tui" : "app");
  })
  .sort();
if (!files.length) throw new Error(`No tests found for ${target}`);
const result = spawnSync([...suites[target], ...files], { stdout: "inherit", stderr: "inherit" });
process.exit(result.exitCode ?? 1);
