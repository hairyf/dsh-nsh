import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { copyRuntimeFiles } from "./runtime.ts";

const arm64 = 0xaa64;
const x64 = 0x8664;
const core = "vcruntime140.dll";
const fh4 = "vcruntime140_1.dll";

function dll(machine: number) {
  const pe = Buffer.alloc(128);
  pe.write("MZ");
  pe.writeUInt32LE(64, 0x3c);
  pe.write("PE", 64);
  pe.writeUInt16LE(machine, 68);
  pe.writeUInt16LE(0x2000, 86);
  pe.writeUInt16LE(0x20b, 88);
  return pe;
}

function fixture(t: TestContext) {
  const source = mkdtempSync(join(tmpdir(), "vc145-"));
  t.after(() => rmSync(source, { recursive: true, force: true }));
  const output = join(source, "app");
  mkdirSync(output);
  return { source, output };
}

test("ARM64 skips only the x64 FH4 helper in the redistributable", (t) => {
  const { source, output } = fixture(t);
  writeFileSync(join(source, core), dll(arm64));
  writeFileSync(join(source, fh4), dll(x64));
  copyRuntimeFiles("arm64", source, output);
  assert.deepEqual(readdirSync(output), [core]);
  writeFileSync(join(output, fh4), dll(x64));
  assert.throws(() => copyRuntimeFiles("arm64", source, output), /Expected a arm64 PE/);
});

for (const [arch, machine] of [
  ["x64", x64],
  ["arm64", arm64],
] as const) {
  test(`${arch} retains a matching FH4 helper`, (t) => {
    const { source, output } = fixture(t);
    for (const file of [core, fh4]) writeFileSync(join(source, file), dll(machine));
    copyRuntimeFiles(arch, source, output);
    assert.deepEqual(readdirSync(output).sort(), [core, fh4]);
  });
}

test("ARM64 rejects a missing or incompatible CRT, invalid FH4 and other mismatches", (t) => {
  const { source, output } = fixture(t);
  const copy = () => copyRuntimeFiles("arm64", source, output);
  assert.throws(copy, /Missing vcruntime140/);
  writeFileSync(join(source, core), dll(x64));
  assert.throws(copy, /Expected a arm64 PE/);
  writeFileSync(join(source, core), dll(arm64));
  writeFileSync(join(source, fh4), "invalid");
  assert.throws(copy, /PE32/);
  writeFileSync(join(source, fh4), dll(x64));
  writeFileSync(join(source, "msvcp140.dll"), dll(x64));
  assert.throws(copy, /Expected a arm64 PE/);
  assert.deepEqual(readdirSync(output), []);
});
