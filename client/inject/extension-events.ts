import type { ExtensionEvents, OutgoingMessage } from "@dsh-nsh/extensions";
import type { DshStore } from "../shared/app-store";
import type { ExtensionScope } from "./cordis";

type Registration = {
  [K in keyof ExtensionEvents]: [K, ExtensionEvents[K]];
}[keyof ExtensionEvents];
type ModelChange = Parameters<ExtensionEvents["model/changed"]>[0];
const hosts = new WeakMap<object, ReturnType<typeof createEvents>>();

export function extensionEvents(host: object) {
  let events = hosts.get(host);
  if (!events) hosts.set(host, (events = createEvents()));
  return events;
}

function channel<Input, Output = void>() {
  const listeners = new Set<(value: Input) => Output | void>();
  return {
    listeners,
    subscribe(scope: ExtensionScope, callback: (value: Input) => Output, failed: () => void) {
      const run = (value: Input) => {
        if (!scope.live() || !listeners.has(run)) return;
        try {
          const result = callback(value);
          if (result instanceof Promise) void result.catch(failed);
          return result;
        } catch (error) {
          failed();
          throw error;
        }
      };
      listeners.add(run);
      return scope.track(() => listeners.delete(run));
    },
    emit(value: Input) {
      // A callback can subscribe or tear down another owner during delivery.
      const recipients = Array.from(listeners);
      for (const listener of recipients) {
        try {
          listener(value);
        } catch {
          /* The owner reported the failure. Continue delivery. */
        }
      }
    },
  };
}

function createEvents() {
  const before = channel<OutgoingMessage, ReturnType<ExtensionEvents["message/before-send"]>>();
  const sent = channel<OutgoingMessage & { sessionId: string; requestId: string }>();
  const model = channel<ModelChange>();
  const session = channel<string | null>();
  let preparing = false;
  function beforeSend(message: OutgoingMessage) {
    if (preparing) return null;
    preparing = true;
    try {
      const hooks = Array.from(before.listeners);
      for (const hook of hooks) {
        const patch = hook(Object.freeze(message));
        if (patch === false) return null;
        if (patch === undefined) continue;
        if (typeof patch !== "object" || patch === null || "then" in patch)
          throw Error("Invalid message hook");
        const { text = message.text, mode = message.mode } = patch;
        if (typeof text !== "string" || !["steer", "queue", "interrupt"].includes(mode))
          throw Error("Invalid message hook");
        message = { ...message, text, mode };
      }
      return message;
    } finally {
      preparing = false;
    }
  }
  function subscriptions(store: DshStore, scope: ExtensionScope, owner: string) {
    function on<K extends keyof ExtensionEvents>(name: K, listener: ExtensionEvents[K]): () => void;
    function on(...[name, listener]: Registration) {
      if (!scope.live()) throw Error("Extension disposed");
      if (typeof listener !== "function") throw Error("Invalid extension listener");
      const failed = () => store.showNotice(owner, "Extension event failed: " + name, "error");
      switch (name) {
        case "message/before-send":
          return before.subscribe(scope, listener, failed);
        case "message/sent":
          return sent.subscribe(scope, listener, failed);
        case "session/changed":
          return session.subscribe(scope, listener, failed);
        case "model/changed":
          return model.subscribe(scope, listener, failed);
        case "dispose": {
          let subscribed = true;
          scope.track(() => {
            if (subscribed) listener();
          });
          return () => {
            subscribed = false;
          };
        }
        default:
          throw Error("Invalid extension event");
      }
    }
    return on;
  }
  return {
    preparing: () => preparing,
    hasHooks: () => before.listeners.size > 0,
    beforeSend,
    subscriptions,
    sent: (message: OutgoingMessage & { sessionId: string; requestId: string }) =>
      sent.emit(Object.freeze(message)),
    modelChanged: (value: ModelChange) => model.emit(Object.freeze(value)),
    sessionChanged: session.emit,
  };
}
