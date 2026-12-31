import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { includeFile, node, pnpm, pnpmDigest, targets } from "../../../scripts/android-runtime";

test("Android runtime pins match the server's offline verification inputs", () => {
  const source = (file: string) =>
    readFileSync(join(import.meta.dir, "../../../server/src", file), "utf8");
  const installer = source("install.rs");
  const toolchain = source("toolchain.rs");
  const manager = source("managed_pnpm.rs");
  expect(toolchain).toContain('VERSION: &str = "' + node + '"');
  expect(manager).toContain('VERSION: &str = "' + pnpm + '"');
  expect(manager).toContain(pnpmDigest);
  for (const target of Object.values(targets)) {
    expect(toolchain.replaceAll(/\s/g, "")).toContain(
      '"linux-' + target.cpu + '","' + target.node + '"',
    );
    expect(installer.replaceAll(/\s/g, "")).toContain(
      'filename:"' + target.ubuntu + '",sha256:"' + target.sha256 + '"',
    );
  }
});

test("Android keeps the selected Linux glibc addons and omits launchers and foreign binaries", () => {
  for (const { cpu } of Object.values(targets)) {
    const other = cpu === "x64" ? "arm64" : "x64";
    const keep = (path: string) => includeFile("node_modules/" + path, cpu);
    expect(keep("@deepseek-ai/dsh/lib/bin.js")).toBe(true);
    expect(keep("@deepseek-ai/libreoffice-kit/lib/cli.js")).toBe(true);
    expect(keep("@deepseek-ai/node-addon-system-linux-" + cpu + "/bin/glibc/system.node")).toBe(
      true,
    );
    expect(keep("node-pty/prebuilds/linux-" + cpu + "/pty.node")).toBe(true);
    expect(keep("node-pty/prebuilds/linux-" + other + "/pty.node")).toBe(false);
    expect(keep("@deepseek-ai/node-addon-system-linux-" + cpu + "/bin/musl/system.node")).toBe(
      false,
    );
    expect(keep("@deepseek-ai/libreoffice-kit-linux-" + cpu + "-glibc/lib/foo.so")).toBe(false);
    expect(keep("@img/sharp-libvips-linuxmusl-" + cpu + "/lib/libvips.so")).toBe(false);
    expect(keep("@koromix/koffi-linux-" + cpu + "/musl_" + cpu + "/koffi.node")).toBe(false);
    expect(keep("node-addon-require-builtin-linux-" + cpu + "-musl/prebuilt/addon.node")).toBe(
      false,
    );
    expect(keep("package/node_modules/.bin/dsh")).toBe(false);
    expect(keep("node-pty/third_party/conpty/winpty.dll")).toBe(false);
  }
});
