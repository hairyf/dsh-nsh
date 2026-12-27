import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

// Use the same target directory twice: a stale offline build must not survive
// removal of the build-time variable. Run the executables independently of Cargo.
const { DSH_NSH_OFFLINE_DIR: dir, ...standard } = process.env;
function build(env) {
  const output = execFileSync(
    "cargo",
    [
      "test",
      "--locked",
      "--offline",
      "-p",
      "dsh-nsh-server",
      "--lib",
      "--no-run",
      "--message-format=json-render-diagnostics",
    ],
    { env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 16 << 20 },
  );
  const messages = output
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  return messages.find((m) => m.executable && m.target.name === "dsh_nsh_server").executable;
}
const executable = build(process.env);
const size = statSync(executable).size;
const payloadSize = ["node.archive", "pnpm.tgz", "dsh.whl"].reduce(
  (sum, name) => sum + statSync(join(dir, name)).size,
  0,
);
const root = mkdtempSync(join(process.env.RUNNER_TEMP, "cold start-"));
const blocked = "http://127.0.0.1:1";
const env = {
  PATH: "",
  HOME: root,
  USERPROFILE: root,
  APPDATA: root,
  LOCALAPPDATA: root,
  DSH_HOME: root,
  TMPDIR: root,
  TEMP: root,
  TMP: root,
  SystemRoot: process.env.SystemRoot,
  ComSpec: process.env.ComSpec,
  HTTPS_PROXY: blocked,
  HTTP_PROXY: blocked,
  ALL_PROXY: blocked,
  NO_PROXY: "127.0.0.1,localhost",
  npm_config_offline: "true",
  COREPACK_ENABLE_NETWORK: "0",
  EXPECTED_PLATFORM: `${process.platform}-${process.arch}`,
};
function check(bin, test, ...args) {
  const result = execFileSync(bin, ["--exact", test, "--nocapture", ...args], {
    cwd: root,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 180_000,
  });
  if (!result.includes("1 passed")) throw new Error(`Missing smoke test ${test}`);
  console.log(result);
}
try {
  renameSync(dir, `${dir}.hidden`);
  try {
    check(executable, "tools::tests::clean_desktop_boot", "--ignored");
  } finally {
    renameSync(`${dir}.hidden`, dir);
  }
  const normal = build(standard);
  check(normal, "offline::standard_has_no_payload");
  const delta = size - statSync(normal).size;
  console.log(`Offline binary payload delta: ${delta} bytes`);
  if (delta < payloadSize * 0.99) throw new Error("Unexpected offline payload size");
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
