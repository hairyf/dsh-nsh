import { Glob, spawnSync } from "bun";

const suites = {
  plugins: ["bun", "test", "--isolate", "--timeout", "30000"],
  app: ["nsh", "test"],
  tui: ["nsh", "test", "--target", "tui"],
  windows: ["nsh", "test", "--target", "windows", "--headless"],
};
const target = process.argv[2] as keyof typeof suites;
const options = process.argv.slice(3);
if (options.length) {
  const [flag, jobs] = options;
  if (
    target !== "app" ||
    options.length !== 2 ||
    flag !== "--jobs" ||
    !/^[1-9]\d*$/.test(jobs) ||
    !Number.isSafeInteger(Number(jobs))
  ) {
    throw new Error("Only app accepts --jobs <positive integer>");
  }
  suites.app.push(flag, jobs);
}
const glob = new Glob("**/*.test.{ts,mjs}");
const files = [
  "client/app",
  "client/tui",
  "client/inject",
  "client/registry",
  "plugins/builtin",
  "runtime",
]
  .flatMap((dir) => [...glob.scanSync(dir)].map((file) => `./${dir}/${file.replaceAll("\\", "/")}`))
  .filter((file) => {
    if (file.includes("/tests/unit/") || file.endsWith(".mjs")) return target === "plugins";
    if (file.endsWith(".windows.test.ts")) return target === "windows";
    // The platform jobs run this file on the real hosts. The headless suite already
    // checks zoom and draft restoration in zoom.test.ts and device-restore.test.ts.
    if (file === "./client/app/tests/native-smoke.test.ts") return false;
    return target === (file.includes("/tui/") ? "tui" : "app");
  })
  .sort();
if (!files.length) throw new Error(`No tests found for ${target}`);
const result = spawnSync([...suites[target], ...files], { stdout: "inherit", stderr: "inherit" });
process.exit(result.exitCode ?? 1);
