import { defineConfig } from "bumpp";

export default defineConfig({
  release: "prompt",
  files: ["packages/dsh-nsh/package.json", "packages/dsh-nsh-link/package.json"],
  commit: "chore: release v{version}",
  tag: false,
  install: false,
  confirm: false,
  ignoreScripts: true,
  pr: { base: "main", branch: "release/v{version}" },
});
