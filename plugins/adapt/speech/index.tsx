import { Settings } from "./settings";
export { Settings };
import { speech } from "./speech-state";
import { readAloudMeta, voiceInputMeta } from "./meta";
import type { AppPluginAdapter } from "../types";
export const readAloudAdapter: AppPluginAdapter = {
  meta: readAloudMeta,
  mountPoints: ["app.configuration"],
  configuration: {
    bundled: true,
    configured(store) {
      const s = speech(store).status();
      if (s?.state === "sign-in-required") return false;
      return s?.synthesis?.voices.includes(s.synthesis.voice);
    },
    render: (p) => <Settings {...p} read={true} />,
  },
};
export const voiceInputAdapter: AppPluginAdapter = {
  meta: voiceInputMeta,
  mountPoints: ["app.configuration"],
  configuration: {
    bundled: true,
    configured(store) {
      const a = speech(store);
      return a.catalog()
        ? !!a.provider() &&
            !["unavailable", "unprepared", "cancelled", "failed"].includes(
              a.provider()!.preparation.phase,
            )
        : undefined;
    },
    render: (p) => <Settings {...p} read={false} />,
  },
};
