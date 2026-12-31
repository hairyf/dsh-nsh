import type { DshStore as NativeDshStore } from "../shared/app-store";
import type { Bundle as NativeBundle } from "../shared/contracts/management";
import type {
  SessionSummary as NativeSessionSummary,
  TranscriptItem as NativeTranscriptItem,
  QueuedMessage as NativeQueuedMessage,
} from "../shared/contracts/models";
import type { DetailData } from "../app/features/workspace/parts";
import type { SidePanel as NativeSidePanel } from "../tui/side-panel/controller";

// Resolve the SDK's open model contracts against this version of the host.
// Registration methods, callbacks and lifetimes stay in the published SDK.
declare module "@dsh-nsh/extensions" {
  interface HostData {
    store: NativeDshStore;
    session: NativeSessionSummary;
    item: NativeTranscriptItem;
    queued: NativeQueuedMessage;
    bundle: NativeBundle;
    workspace: ReturnType<DetailData["data"]>;
    panel: NativeSidePanel;
  }
}
