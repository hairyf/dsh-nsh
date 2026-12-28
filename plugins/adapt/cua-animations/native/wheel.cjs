// This preload belongs only to the host. Preserve the caller's Node options for its subprocesses.
const { registerHooks } = require("node:module");
const option = '--require="' + __filename.replaceAll("\\", "/") + '"';
if (process.env.NODE_OPTIONS?.endsWith(option)) {
  const previous = process.env.NODE_OPTIONS.slice(0, -option.length - 1);
  if (previous) process.env.NODE_OPTIONS = previous;
  else delete process.env.NODE_OPTIONS;
}

// The wheel installs its virtual filesystem and its own resolver after --require.
process.nextTick(() => {
  if (process.argv[1] !== "C:\\snapshot\\node\\runtime-bootstrap.mjs") return;
  if (/^c:/i.test(process.cwd())) return;

  // 0.3.0-rc.2 resolves bundled plugins against the working drive, but booted on C:.
  // Both imports need the same root Include WeakMap for official settings reloads.
  const boot = /^file:\/\/\/[a-z]:\/snapshot\/node\/node_modules\/@deepseek-ai\/dsh-app-boot\//i;
  registerHooks({
    resolve(specifier, context, next) {
      const entry = next(specifier, context);
      if (!boot.test(entry.url)) return entry;
      return { ...entry, url: entry.url.replace(/^file:\/\/\/[a-z]:/i, "file:///C:") };
    },
  });
});
