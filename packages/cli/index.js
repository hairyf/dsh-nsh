#!/usr/bin/env bun
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const usage = [
  "dsh-nsh-plugin create <directory> --id <reverse.domain.id> [--name <npm-name>] [--local <repo>]",
  "dsh-nsh-plugin init-keys [--keys <directory>]",
  "dsh-nsh-plugin build | dev | verify [--keys <directory>] [--cert <file> --root <file>]",
  "dsh-nsh-plugin request --repository <https-url> --proof <https-url> [--keys <directory>]",
].join("\n");
const read = (path) => readFileSync(path, "utf8").trim();
const json = (path) => JSON.parse(read(path));
const write = (path, obj) => writeFileSync(path, JSON.stringify(obj, null, 2) + "\n");
const entry = "client/index.nsh.js";
const output = "client/index.nshpkg";
function nsh(...args) {
  const result = Bun.spawnSync(["nsh", ...args], { stdout: "inherit", stderr: "inherit" });
  if (!result.success) throw Error("nsh " + args[0] + " failed");
}
function validate(name, id) {
  if (
    !name ||
    !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) ||
    name.length > 214
  )
    throw Error("Invalid npm package name");
  if (
    !id ||
    !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(id) ||
    id.length > 200 ||
    id.startsWith("dev.dshnsh.")
  )
    throw Error("Supply a unique --id such as org.example.greeting");
}
function create(dir, options) {
  if (!dir) throw Error(usage);
  const name = options.name ?? basename(resolve(dir));
  const id = options.id;
  validate(name, id);
  const version = json(join(import.meta.dir, "package.json")).version;
  const devDependencies = {};
  for (const tool of ["cli", "sdk", "ui"]) {
    const pkg = "@dsh-nsh/" + tool;
    const path = options.local && resolve(options.local, "packages", tool);
    if (path && json(join(path, "package.json")).name !== pkg) throw Error("Missing " + pkg);
    devDependencies[pkg] = path ? "file:" + path.replaceAll("\\", "/") : version;
  }
  mkdirSync(dir);
  mkdirSync(join(dir, "client"));
  write(join(dir, "package.json"), {
    name,
    version: "1.0.0",
    type: "module",
    main: "./index.js",
    exports: {
      ".": "./index.js",
      "./package.json": "./package.json",
      "./cordis.patch.yml": "./cordis.patch.yml",
    },
    keywords: ["deepseek-harness", "dsh-plugin"],
    files: ["index.js", "cordis.patch.yml", output],
    dsh: { bundle: { patch: "./cordis.patch.yml" } },
    dshNsh: { id, extension: "./" + output },
    scripts: {
      dev: "dsh-nsh-plugin dev",
      build: "dsh-nsh-plugin build",
      verify: "dsh-nsh-plugin verify",
      prepack: "bun run verify",
    },
    devDependencies,
    ...(options.local ? { overrides: { "@dsh-nsh/ui": devDependencies["@dsh-nsh/ui"] } } : {}),
  });
  write(join(dir, "client/nsh.json"), {
    id,
    name,
    version: "1.0.0",
    build: 1,
    entry: "index.nsh.js",
  });
  write(join(dir, "client/tsconfig.json"), {
    extends: "./.nsh/tsconfig.json",
    compilerOptions: { allowJs: true, checkJs: true },
    include: ["*.js", "*.tsx"],
  });
  writeFileSync(
    join(dir, "index.js"),
    'export const name = "' +
      name +
      '";\nexport function apply(ctx) {\n  ctx.logger?.(name)?.info?.("Plugin enabled");\n}\n',
  );
  writeFileSync(
    join(dir, "cordis.patch.yml"),
    "- insert:\n    - id: " + id.replaceAll(".", "-") + '\n      name: "' + name + '"\n',
  );
  const template = join(import.meta.dir, "template");
  writeFileSync(
    join(dir, entry),
    read(join(template, "entry.js")).replaceAll("__ID__", id).replaceAll("__NAME__", name) + "\n",
  );
  writeFileSync(join(dir, "client/Greeting.tsx"), read(join(template, "Greeting.tsx")) + "\n");
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n.nsh/\n*.secret\n*.nshpkg\n");
  console.log(
    "Created",
    dir,
    "\nRun bun install, bun run build and bun run verify in the new directory.",
  );
}
function initKeys(keys, id) {
  mkdirSync(keys, { recursive: true, mode: 0o700 });
  const root = join(keys, "root");
  const release = join(keys, "release");
  for (const key of [root, release]) {
    if (!existsSync(key + ".secret") && !existsSync(key + ".pub")) nsh("keygen", key);
    if (!existsSync(key + ".secret") || !existsSync(key + ".pub"))
      throw Error("Incomplete key pair: " + key);
  }
  if (!existsSync(release + ".cert"))
    nsh(
      "certify",
      "--root",
      root + ".secret",
      "--key",
      release + ".pub",
      "--apps",
      id,
      "-o",
      release + ".cert",
    );
}
function run() {
  const {
    positionals: [command, dir],
    values,
  } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      ...Object.fromEntries(
        ["name", "id", "local", "keys", "cert", "root", "repository", "proof"].map((key) => [
          key,
          { type: "string" },
        ]),
      ),
    },
  });
  if (values.help || !command || command === "help") return console.log(usage);
  if (command === "create") return create(dir, values);
  if (!["build", "dev", "init-keys", "request", "verify"].includes(command)) throw Error(usage);
  const { name, dshNsh } = json("package.json");
  const id = dshNsh?.id;
  validate(name, id);
  if (dshNsh.extension !== "./" + output) throw Error("Expected ./" + output);
  const keys = resolve(
    values.keys ?? process.env.DSH_NSH_KEYS ?? join(homedir(), ".nsh", "publishers", id),
  );
  const release = join(keys, "release");
  if (command === "init-keys") return initKeys(keys, id);
  if (command === "request") {
    for (const url of [values.repository, values.proof])
      if (new URL(url).protocol !== "https:") throw Error("Use HTTPS URLs");
    const path = join("developers", id);
    mkdirSync(path, { recursive: true });
    write(join(path, "developer.json"), {
      id,
      package: name,
      repository: values.repository,
      proof: values.proof,
    });
    writeFileSync(join(path, "release.pub"), read(release + ".pub") + "\n");
    return console.log("Submit", path, "under plugins/developers/ in a DSH NSH pull request.");
  }
  const cert = values.cert ?? process.env.DSH_NSH_CERT ?? release + ".cert";
  const root = values.root ?? process.env.DSH_NSH_ROOT ?? join(keys, "root.pub");
  function verify(file, version, build) {
    if (statSync(file).size > 8 * 1024 * 1024) throw Error("Extension exceeds 8 MiB");
    const result = Bun.spawnSync(["nsh", "verify", file, "--root", root], {
      env: { ...process.env, NO_COLOR: "1" },
    });
    const output = result.stdout.toString() + result.stderr.toString();
    if (!result.success) throw Error(output.trim() || "Signature verification failed");
    const expected = `valid: ${id} (an extension of dev.dshnsh.app, API 1.0) ${version} (build ${build}), release key `;
    if (!output.includes(expected))
      throw Error("Signed extension identity, host, API, version or build mismatch");
    console.log(output.trim());
  }
  if (command === "verify") {
    if (read(root) !== dshNsh.root) throw Error("Root does not match dshNsh.root");
    const config = json("client/nsh.json");
    if (config.id !== id) throw Error("Extension ID mismatch");
    return verify(output, json("package.json").version, config.build);
  }
  function build() {
    const pkg = json("package.json");
    const config = json("client/nsh.json");
    if (
      pkg.name !== name ||
      pkg.dshNsh.id !== id ||
      config.id !== id ||
      !Number.isSafeInteger(config.build) ||
      config.build < 1
    )
      throw Error("Check package identity and positive integer client/nsh.json build");
    if (!pkg.dshNsh.root && cert === release + ".cert" && !existsSync(cert)) initKeys(keys, id);
    const staging = mkdtempSync(join("client", ".build-"));
    try {
      const file = join(staging, "index.nshpkg");
      nsh(
        "publish",
        entry,
        "--extension",
        "--host",
        "dev.dshnsh.app",
        "--api",
        "1.0",
        "--id",
        id,
        "--app-version",
        pkg.version,
        "--build",
        String(config.build),
        "--key",
        release + ".secret",
        "--cert",
        cert,
        "-o",
        file,
      );
      verify(file, pkg.version, config.build);
      renameSync(file, output);
      if (pkg.dshNsh.root !== read(root)) {
        pkg.dshNsh.root = read(root);
        write("package.json", pkg);
      }
      console.log("Built", output);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  build();
  if (command === "dev") {
    let timer;
    watch("client", { recursive: true }, (_, file) => {
      if (!file || file.startsWith(".") || file.endsWith(".nshpkg")) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          build();
        } catch (error) {
          console.error(error.message);
        }
      }, 200);
    });
  }
}
try {
  run();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
