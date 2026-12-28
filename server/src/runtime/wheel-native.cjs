// NODE_OPTIONS also reaches tools launched by DSH. Remove only our leading option.
const option = '--require="' + __filename.replaceAll("\\", "/") + '"';
const options = process.env.NODE_OPTIONS;
if (options === option || options?.startsWith(option + " ")) {
  const previous = options.slice(option.length + 1);
  if (previous) process.env.NODE_OPTIONS = previous;
  else delete process.env.NODE_OPTIONS;
}

// The wheel mounts its snapshot after --require. Native extraction and the ACL runner
// both require the boot drive. Resolve their JS wrappers there too so modules stay singletons.
process.nextTick(() => {
  if (process.argv[1] !== "C:\\snapshot\\node\\runtime-bootstrap.mjs") return;
  const { createRequire, registerHooks } = require("node:module");
  const bundled = createRequire(process.argv[1]);
  try {
    if (bundled("./node_modules/@deepseek-ai/dsh/package.json").version !== "0.3.0-rc.2") return;
  } catch {
    return; // A different bundle layout needs its own compatibility check.
  }

  const snapshot = /^file:\/\/\/[a-z]:\/snapshot\/node\/node_modules\//i;
  registerHooks({
    resolve(specifier, context, next) {
      const entry = next(specifier, context);
      if (entry.url.startsWith("file:///C:") || !snapshot.test(entry.url)) return entry;
      return { ...entry, url: entry.url.replace(snapshot, "file:///C:/snapshot/node/node_modules/") };
    },
  });
});
