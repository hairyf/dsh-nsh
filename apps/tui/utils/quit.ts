import { platform } from "nsh";
import { Application } from "nsh/desktop";
import { exit } from "process";

/**
 * Exits the app cleanly across platforms. `Application.quit()` is desktop-only
 * and a silent no-op on `--target tui`, so terminal hosts use `process.exit()`.
 */
export function quitTui(code = 0) {
  if (platform.idiom === "terminal") {
    try {
      exit(code);
      return;
    } catch {
      // Fall back to Application.quit() if the host does not support process.exit.
    }
  }
  Application.quit();
}
