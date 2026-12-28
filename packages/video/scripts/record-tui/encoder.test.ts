// Run with Bun 1.5. The independent Node worker owns both child streams;
// no synthetic frame can reach a real terminal or become published footage.
import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const worker = join(import.meta.dir, "encoder.ts");
const encoder = process.env.TUI_FFMPEG;
const capture = `process.stderr.write('READY\\n');const buf=Buffer.alloc(1024*512);function write(){if(process.stdout.write(buf)) setImmediate(write);else process.stdout.once('drain',write)}write()`;
const stub = `require('node:fs').writeFileSync('partial.mp4','incomplete');process.stderr.write('Encoder stopped\\n');process.exit(23)`;
function check(code: string) {
  const dir = mkdtempSync(join(tmpdir(), "recording-test-"));
  try {
    const source = `import {encode,preflight} from ${JSON.stringify(pathToFileURL(worker).href)};
  import {appendFileSync} from 'node:fs';
  try{${code}}catch(error){appendFileSync('capture.log',String(error));process.exitCode=1}`;
    const result = spawnSync("node", ["--input-type=module", "-e", source], {
      cwd: dir,
      windowsHide: true,
      timeout: 8000,
      encoding: "utf8",
    });
    expect(result.error).toBeUndefined();
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
    expect(existsSync(join(dir, "partial.mp4"))).toBe(false);
    return {
      code: result.status,
      log: existsSync(join(dir, "capture.log"))
        ? readFileSync(join(dir, "capture.log"), "utf8")
        : "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("early encoder exit cancels capture, joins both children and discards the partial file", () => {
  const result = check(
    `await encode(process.cwd(),[process.execPath,'-e',${JSON.stringify(capture)}],[process.execPath,'-e',${JSON.stringify(stub)}],()=>{});`,
  );
  expect(result.code).toBe(1);
  expect(result.log).toContain("WGC closed");
  expect(result.log).toContain("ffmpeg closed 23");
  expect(result.log).toContain("Encoder stopped");
});

test("missing capture executable shuts down the waiting encoder", () => {
  const result = check(
    `await encode(process.cwd(),['./unavailable-capture.exe'],[process.execPath,'-e','process.stdin.resume()'],()=>{});`,
  );
  expect(result.code).toBe(1);
  expect(result.log).toContain("ENOENT");
  expect(result.log).toContain("ffmpeg closed");
});

test.skipIf(!encoder)(
  "actual one-frame filter preflight rejects unavailable filters before recording",
  () => {
    const ok = check(`preflight(${JSON.stringify(encoder)},process.cwd())`);
    expect(ok.code).toBe(0);
    const bad = check(
      `preflight(${JSON.stringify(encoder)},process.cwd(),'crop=1616:909:8:65,scale=1600:900:flags=lanczos,invalid_filter=1')`,
    );
    expect(bad.code).toBe(1);
    expect(bad.log).toContain("Encoder preflight failed");
  },
);
