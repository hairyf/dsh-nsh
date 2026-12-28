// bun scripts/verify.ts
import { resolve } from "node:path";

const cwd = resolve(import.meta.dir, "..");
const env = { ...process.env };
delete env.RUSTFLAGS;
const rustEnv = { ...env, RUSTFLAGS: "-D warnings" };

function run(command: string[], environment = env) {
  const result = Bun.spawnSync(command, {
    cwd,
    env: environment,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  if (!result.success) process.exit(result.exitCode || 1);
}

console.log("==> 1/5 Rust workspace strict check & tests");
run(["cargo", "check", "--workspace", "--all-targets", "--offline"], rustEnv);
run(["cargo", "test", "--workspace", "--offline"], rustEnv);

console.log("==> 2/5 NSH TypeScript check (single root nsh.json)");
run(["nsh", "check", ".", "--offline"]);

console.log("==> 3/5 Bun and NSH tests (headless + TUI target)");
run([process.execPath, "run", "test"]);

console.log("==> 4/5 NSH production bytecode builds");
run(["nsh", "build", "client/app/app.tsx", "-o", "dist/app"]);
run(["nsh", "build", "client/tui/app.tsx", "-o", "dist/tui"]);

console.log("==> 5/5 Oxlint static check");
run([process.execPath, "run", "lint"]);

console.log("ALL CHECKS PASSED.");
