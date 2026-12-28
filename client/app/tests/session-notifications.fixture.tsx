import { cleanup, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { listenForSessionNotifications, showNotification } from "../utils/session-notifications";

// Real NSH signals and routing, no system prompts or deliveries.
mount(() => {
  const owner = signal("A");
  const enabled = signal(true);
  const archived = signal(false);
  const state = signal("running");
  const modeReady = signal<boolean | undefined>(undefined);
  const approval = signal("");
  const question = signal("");
  const log = signal("-");
  const append = (text: string) => log.update((old) => `${old}/${text}`);
  const row = () => ({
    id: "chat",
    state: state(),
    title: "Session",
    updatedAt: 42,
    archived: archived(),
  });
  let finish!: (session: ReturnType<typeof row>) => void;
  const requests = (id: string) =>
    id ? [{ sessionId: "chat", eventId: id, reason: "private" }] : [];
  const store = {
    settings: () => ({ notificationsEnabled: enabled(), lang: "en" }),
    sessions: () => [row()],
    transcript: () => ({
      sessionId: "chat",
      approvals: requests(approval()),
      questions: requests(question()),
    }),
    engineReady: () => true,
    onSessionDone(fn: typeof finish) {
      finish = fn;
      return () => {};
    },
  } as unknown as DshStore;
  let check = () => false;
  const listener = listenForSessionNotifications(
    store,
    (id) => append(`${owner()}:${id}`),
    () => false,
    owner,
    (host) => append(`connect:${host}`),
    (target) => append(`${target.owner}:${target.path.join(":")}`),
    {
      accepts: (target) => target.mode === "sample" && target.path.length === 2,
      modeReady,
      publish: (event, eligible) => {
        check = eligible;
        return showNotification(event, eligible, (notice) => {
          append(notice.body);
          return true;
        });
      },
    },
  );
  cleanup(listener);
  const controls: Record<string, () => void> = {
    classic: () => listener.route({ owner: "A", mode: "classic", path: ["chat"] }),
    sample: () => listener.route({ owner: "B", mode: "sample", path: ["group", "chat"] }),
    discover: () => modeReady.set(true),
    A: () => owner.set("A"),
    B: () => owner.set("B"),
    C: () => owner.set("C"),
    archive: () => archived.update((value) => !value),
    waiting: () => state.set("waiting-approval"),
    running: () => state.set("running"),
    toggle: () => enabled.update((value) => !value),
    finish: () => finish(row()),
    check: () => append(check() ? "valid" : "stale"),
    first: () => approval.set("one"),
    second: () => approval.set("two"),
    question: () => question.set("one"),
    resolve: () => {
      approval.set("");
      question.set("");
    },
  };
  return (
    <View style={{ flex: 1 }}>
      <Text testID="log">{log()}</Text>
      <Each of={Object.keys(controls)}>
        {(id) => (
          <Button testID={id()} onPress={() => controls[id()]()}>
            <Text>{id()}</Text>
          </Button>
        )}
      </Each>
    </View>
  );
});
