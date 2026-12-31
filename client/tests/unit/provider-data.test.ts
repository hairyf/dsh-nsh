import { expect, test } from "bun:test";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const script = "scripts/check-provider-data.ts";
const config = "config/providers.ts";
const catalog = "client/shared/provider-presets.data.ts";
const brands = "client/app/features/providers/brand-assets.ts";

test("provider data checks run offline in a minimal checkout and reject unsafe or broken data", () => {
  const sandbox = mkdtempSync(join(tmpdir(), "dsh-provider-data-"));
  const repo = join(sandbox, "checkout");
  const check = (generate = false) =>
    Bun.spawnSync(
      [
        process.execPath,
        "--no-install",
        "--no-env-file",
        join(repo, script),
        ...(generate ? [] : ["--check"]),
      ],
      {
        cwd: sandbox,
        env: { HOME: sandbox, USERPROFILE: sandbox },
      },
    );
  try {
    for (const file of [script, config, "scripts/provider-catalog.ts", catalog, brands]) {
      const target = join(repo, file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(resolve(import.meta.dir, "../../..", file), target);
    }
    symlinkSync(
      resolve(import.meta.dir, "../../../node_modules"),
      join(repo, "node_modules"),
      "junction",
    );
    const patches = readFileSync(join(repo, config), "utf8");
    const presets = readFileSync(join(repo, catalog), "utf8");
    const icons = readFileSync(join(repo, brands), "utf8");
    const result = check();
    expect(result.stderr.toString()).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain("91 brand mappings, 105 model rules, 147 assets");
    expect(readFileSync(join(repo, catalog), "utf8") === presets).toBe(true);
    expect(readFileSync(join(repo, brands), "utf8") === icons).toBe(true);

    writeFileSync(join(repo, catalog), presets.replace('"id":', '"apiKey":"not-for-output","id":'));
    const stale = check();
    expect(stale.exitCode).toBe(1);
    expect(stale.stderr.toString()).toContain("Provider catalog is stale");
    expect(stale.stderr.toString()).not.toContain("not-for-output");
    expect(check(true).exitCode).toBe(0);
    expect(check().exitCode).toBe(0);

    writeFileSync(
      join(repo, config),
      patches.replace("neartoken: {", 'neartoken: { apiKey: "not-for-output",'),
    );
    const unsafe = check();
    expect(unsafe.exitCode).toBe(1);
    expect(unsafe.stderr.toString()).toContain("Unexpected credential field");
    expect(unsafe.stderr.toString()).not.toContain("not-for-output");

    writeFileSync(join(repo, config), patches);
    writeFileSync(join(repo, brands), icons.replace('"DeepSeekColor":', '"Missing":'));
    const broken = check();
    expect(broken.exitCode).toBe(1);
    expect(broken.stderr.toString()).toContain("Missing brand asset: DeepSeekColor");
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
