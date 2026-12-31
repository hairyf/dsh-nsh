import { existsSync, readdirSync } from "node:fs";
import { posix } from "node:path";
import { format } from "oxfmt";
import ts from "typescript";

const root = "plugins/builtin";
const ids = new Set<string>();
const packages = new Set<string>();
const modules = [];
for (const entry of readdirSync(root, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const dir = entry.name;
  const base = root + "/" + dir;
  if (!existsSync(base + "/apply.ts")) throw Error("Missing apply.ts in " + base);
  const { metadata } = await import("../" + base + "/meta.ts");
  if (!/^[a-z][a-z0-9-]*$/.test(dir) || ids.has(metadata.id))
    throw Error("Invalid built-in " + dir);
  ids.add(metadata.id);
  for (const meta of metadata.packages) {
    if (packages.has(meta.packageName)) throw Error("Duplicate package " + meta.packageName);
    packages.add(meta.packageName);
  }
  modules.push({
    dir,
    name: dir.replace(/-([a-z])/g, (_, c) => c.toUpperCase()),
    order: metadata.order,
  });
}
modules.sort((a, b) => a.order - b.order || a.dir.localeCompare(b.dir));

async function output(name: string, source: string) {
  const file = "client/registry/" + name + ".generated.ts";
  const { code, errors } = await format(file, source);
  if (errors.length) throw Error(JSON.stringify(errors));
  if (process.argv.includes("--check")) {
    if ((await Bun.file(file).text()).replaceAll("\r\n", "\n") !== code)
      throw Error("Regenerate " + file + " with bun scripts/builtins.ts");
  } else await Bun.write(file, code);
}
await output(
  "manifests",
  [
    ...modules.map(
      ({ dir, name }) => `import {metadata as ${name}} from "../../plugins/builtin/${dir}/meta";`,
    ),
    `export const manifests = [${modules.map((m) => m.name).join(",")}] as const;`,
  ].join("\n"),
);
const runtimes = modules.filter((m) => existsSync(root + "/" + m.dir + "/shared/runtime.ts"));
await output(
  "runtime",
  [
    ...runtimes.map(
      ({ dir, name }) =>
        `import {createRuntime as ${name}} from "../../plugins/builtin/${dir}/shared/runtime";`,
    ),
    `export const runtimes = [${runtimes.map((m) => m.name).join(",")}] as const;`,
  ].join("\n"),
);
function appRegistration(statement: ts.ExpressionStatement) {
  const call = statement.expression;
  if (!ts.isCallExpression(call)) return;
  const method = call.expression;
  if (!ts.isPropertyAccessExpression(method) || method.name.text !== "register") return;
  const registry = method.expression;
  if (!ts.isPropertyAccessExpression(registry) || !ts.isIdentifier(registry.expression)) return;
  const slot = registry.name.text === "slots";
  if (!slot && registry.name.text !== "app" && registry.name.text !== "actions") return;
  if (call.arguments.length !== (slot ? 2 : 1)) return;
  const item = call.arguments[slot ? 1 : 0];
  if (ts.isIdentifier(item)) return item.text;
}

// NSH follows every static import. Inline just the entry module for TUI, leaving
// shared and terminal implementations as normal imports in the NSH module graph.
async function tuiEntry(dir: string, name: string, imports: Set<string>) {
  const base = root + "/" + dir;
  const file = base + "/apply.ts";
  const source = ts.createSourceFile(
    file,
    await Bun.file(file).text(),
    ts.ScriptTarget.Latest,
    true,
  );
  const app = new Set<string>();
  const registered = new Set<string>();
  function unsupported(node: ts.Node): never {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart());
    throw Error(file + ":" + (line + 1) + " unsupported TUI binding: " + node.getText());
  }
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const { moduleSpecifier, importClause } = statement;
    if (!ts.isStringLiteral(moduleSpecifier) || !importClause) unsupported(statement);
    const path = moduleSpecifier.text;
    const resolved = path.startsWith(".") ? posix.join(base, path) : path;
    if (resolved === base + "/app" || resolved.startsWith(base + "/app/")) {
      const bindings = importClause.namedBindings;
      if (importClause.name || !bindings || !ts.isNamedImports(bindings)) unsupported(statement);
      for (const binding of bindings.elements) app.add(binding.name.text);
    } else {
      const target = path.startsWith(".") ? posix.relative("client/registry", resolved) : path;
      imports.add(`import ${importClause.getText()} from ${JSON.stringify(target)};`);
    }
  }

  // Only stand-alone registrations of a named App import can be dropped.
  // Reject other uses instead of emitting a dangling reference or losing work.
  const body = ts.transform(source, [
    (context) => {
      const prune: ts.Visitor = (node) => {
        if (ts.isImportDeclaration(node)) return undefined;
        if (ts.isExpressionStatement(node) && ts.isBlock(node.parent)) {
          const binding = appRegistration(node);
          if (binding && app.has(binding)) {
            registered.add(binding);
            return undefined;
          }
        }
        if (ts.isIdentifier(node) && app.has(node.text)) unsupported(node);
        return ts.visitEachChild(node, prune, context);
      };
      return (file) => ts.visitEachChild(file, prune, context);
    },
  ]);
  const code = ts.createPrinter().printFile(body.transformed[0]);
  body.dispose();
  for (const binding of app)
    if (!registered.has(binding)) throw Error(file + " unused App import: " + binding);
  return `namespace ${name}Builtin { ${code} }`;
}

for (const target of ["app", "tui"]) {
  const imports = new Set<string>();
  const bodies = [];
  const entries = [];
  for (const { dir, name } of modules) {
    if (!existsSync(root + "/" + dir + "/" + target)) continue;
    const meta = name + (target === "tui" ? "Metadata" : "Meta");
    imports.add(`import {metadata as ${meta}} from "../../plugins/builtin/${dir}/meta";`);
    if (target === "tui") bodies.push(await tuiEntry(dir, name, imports));
    else imports.add(`import * as ${name} from "../../plugins/builtin/${dir}/apply";`);
    entries.push(`{metadata: ${meta}, ...${name}${target === "tui" ? "Builtin" : ""}}`);
  }
  await output(
    target,
    [...imports, ...bodies, `export const entries = [${entries.join(",")}] as const;`].join("\n"),
  );
}
