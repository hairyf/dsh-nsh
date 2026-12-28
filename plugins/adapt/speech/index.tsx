import { Settings } from "./settings";
export { Settings };
import { speech } from "./speech-state";
import { recognitionConfigured } from "./guidance";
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
      return recognitionConfigured(speech(store).catalog());
    },
    render: (p) => <Settings {...p} read={false} />,
  },
};
