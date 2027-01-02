import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

await prepare(
  "nsh-engine",
  "0.11.1",
  "f9154cf6b78569057173bb8b08c7d66e9a798b7e344ef4ba2e9128c2cf7e5dc1",
);
await prepare(
  "noq-proto",
  "1.7.0",
  "554fa94a7dd9ef63d7b2dbf7d851466945d4ee6a0f76f512dba1f3a406d2a872",
);

async function prepare(crate: string, version: string, sha: string) {
  const name = crate + "-" + version;
  const output = resolve(".audit", crate);
  const patch = (await Bun.file("patches/" + name + ".patch").text()).replaceAll("\r\n", "\n");
  const stamp = new Bun.CryptoHasher("sha256").update(sha).update(patch).digest("hex");
  const existing = Bun.file(join(output, ".patched"));
  if ((await existing.exists()) && (await existing.text()) === stamp) return;

  mkdirSync(".audit", { recursive: true });
  const stage = mkdtempSync(resolve(".audit/engine-"));
  const cargo = process.env.CARGO_HOME ?? join(homedir(), ".cargo");
  const cache = Bun.file(
    join(cargo, "registry/cache/index.crates.io-1949cf8c6b5b557f", name + ".crate"),
  );
  try {
    const bytes = (await cache.exists())
      ? await cache.bytes()
      : await (
          await fetch("https://static.crates.io/crates/" + crate + "/" + name + ".crate")
        ).bytes();
    if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== sha)
      throw Error("Unexpected crate digest for " + name);
    const archive = join(stage, name + ".crate");
    await Bun.write(archive, bytes);
    const unpack = Bun.spawnSync(["tar", "-xzf", name + ".crate"], { cwd: stage });
    if (!unpack.success) throw Error(unpack.stderr.toString());
    const work = join(stage, name);
    const apply = Bun.spawnSync(
      [
        "git",
        "apply",
        "--directory=" + work.slice(process.cwd().length + 1).replaceAll("\\", "/"),
        "-",
      ],
      { stdin: Buffer.from(patch) },
    );
    if (!apply.success) throw Error(apply.stderr.toString());
    await Bun.write(join(work, ".patched"), stamp);
    const previous = join(stage, "previous");
    const replacing = await Bun.file(join(output, "Cargo.toml")).exists();
    if (replacing) renameSync(output, previous);
    try {
      renameSync(work, output);
    } catch (error) {
      if (replacing) renameSync(previous, output);
      throw error;
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
