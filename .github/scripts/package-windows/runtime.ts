import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, copyFileSync, openSync, readSync, readdirSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

// Only read the DOS header and PE signature, COFF header and optional-header
// magic. Offline hosts contain hundreds of MB of embedded resources.
function peMachine(file: string): number {
  const fd = openSync(file, "r");
  try {
    const dos = Buffer.alloc(64);
    const pe = Buffer.alloc(26);
    const expected = `Expected a PE32+ image: ${file}`;
    assert.equal(readSync(fd, dos, 0, dos.length, 0), dos.length, expected);
    assert.equal(dos.readUInt16LE(), 0x5a4d, expected); // MZ
    assert.equal(readSync(fd, pe, 0, pe.length, dos.readUInt32LE(0x3c)), pe.length, expected);
    assert.equal(pe.readUInt32LE(), 0x4550, expected); // PE\0\0
    assert.equal(pe.readUInt16LE(24), 0x20b, expected); // PE32+
    assert.equal(
      Boolean(pe.readUInt16LE(22) & 0x2000),
      extname(file).toLowerCase() === ".dll",
      expected,
    );
    return pe.readUInt16LE(4);
  } finally {
    closeSync(fd);
  }
}

export function assertPE(arch: string, file: string): void {
  assert(arch === "x64" || arch === "arm64", `Unsupported Windows architecture: ${arch}`);
  assert.equal(
    peMachine(file),
    arch === "x64" ? 0x8664 : 0xaa64,
    `Expected a ${arch} PE image: ${file}`,
  );
}

function dlls(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".dll"))
    .map((entry) => join(dir, entry.name));
}

// The GUI and TUI both use the MSVC toolchain's app-local redistributable.
export function copyRuntime(arch: string, executable: string): void {
  assert.equal(
    extname(executable).toLowerCase(),
    ".exe",
    `Expected Windows executable: ${executable}`,
  );
  assertPE(arch, executable);
  const programs = process.env["ProgramFiles(x86)"];
  assert(programs, "Missing ProgramFiles(x86)");
  const vswhere = join(programs, "Microsoft Visual Studio", "Installer", "vswhere.exe");
  const pattern = `VC\\Redist\\MSVC\\14.*\\${arch}\\Microsoft.VC*.CRT\\vcruntime140.dll`;
  const candidates = execFileSync(vswhere, ["-utf8", "-products", "*", "-find", pattern], {
    encoding: "utf8",
  })
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  // Compare MSVC version directories numerically, regardless of VS edition.
  const version = (file: string) => basename(dirname(dirname(dirname(file))));
  candidates.sort((a, b) => version(b).localeCompare(version(a), "en", { numeric: true }));
  assert(candidates.length, `Missing app-local Visual C++ runtime for ${arch}`);
  copyRuntimeFiles(arch, dirname(candidates[0]), dirname(executable));
}

export function copyRuntimeFiles(arch: string, source: string, output: string): void {
  // VC145's ARM64 redist also carries an x64-ABI FH4 helper (ARM64X).
  // Native ARM64 doesn't use it. Never exempt files already in the app.
  const runtime = dlls(source).filter(
    (file) =>
      !(
        arch === "arm64" &&
        basename(file).toLowerCase() === "vcruntime140_1.dll" &&
        peMachine(file) === 0x8664
      ),
  );
  assert(
    runtime.some((file) => basename(file).toLowerCase() === "vcruntime140.dll"),
    "Missing vcruntime140.dll",
  );
  for (const file of runtime) assertPE(arch, file);
  for (const file of runtime) copyFileSync(file, join(output, basename(file)));
  for (const file of dlls(output)) assertPE(arch, file);
}
