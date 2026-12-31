import { join } from "node:path";
import { homedir } from "node:os";

// The published engine's unit tests use this sibling module from the NSH workspace.
const cargo = process.env.CARGO_HOME ?? join(homedir(), ".cargo");
const source = join(cargo, "registry/src");
const helper = "src/geometry/unit_scan.rs";
const glob = new Bun.Glob("*/nsh-core-0.11.1/" + helper);
const [found] = [...glob.scanSync(source)];
if (!found) throw Error("Run cargo fetch --locked first");
await Bun.write(join(".audit/nsh-core", helper), Bun.file(join(source, found)));
const run = Bun.spawn(
  ["cargo", "test", "--manifest-path", ".audit/nsh-engine/Cargo.toml", "--lib", "updates::tests"],
  {
    stdout: "inherit",
    stderr: "inherit",
  },
);
process.exit(await run.exited);
