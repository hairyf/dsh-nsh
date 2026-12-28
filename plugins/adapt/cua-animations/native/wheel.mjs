import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const name = "nsh-cua-windows";

export function apply(ctx) {
  if (process.argv[1] !== "C:\\snapshot\\node\\runtime-bootstrap.mjs") return;
  const provider = "C:/snapshot/node/node_modules/@deepseek-ai/dsh-cua-windows";
  const executable = "/native/bin/win-x64/dsh-cua-windows.exe";
  if (existsSync(provider + executable) || !existsSync(provider + "/package.json")) return;
  if (JSON.parse(readFileSync(provider + "/package.json", "utf8")).version !== "0.3.0-rc.2") return;
  const helperPath = fileURLToPath(new URL("." + executable, import.meta.url));

  // Supplying an entire loader config would replace the user's application grants.
  // Set only the missing field at validation time. DSH still owns activation and authorization.
  ctx.on(
    "internal/config",
    (fiber, next) => {
      const config = next();
      const row = fiber.entry?.options;
      if (
        fiber.runtime?.name === "cua-windows" &&
        row?.id === "cua-windows" &&
        row.name === "@deepseek-ai/dsh-cua-windows" &&
        config?.helperPath === undefined
      ) {
        return { ...config, helperPath };
      }
      return config;
    },
    { global: true },
  );
}
