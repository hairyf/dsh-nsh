import { cleanup, computed, Scroll, signal, Text, View, windowSize } from "nsh";
import { dockSurface } from "../../../../../client/app/ui/conversation-trigger";
import {
  Button,
  buttonLabel,
  colors,
  dialogText,
  Icon,
  menuItemGlyph,
  menuItemNote,
  Spinner,
} from "../../../../../client/components/gallery-ui";
import type { WorktreeText } from "./locale";
import { branchLabel, type Attempt, type Worktree, type WorktreeRequest } from "./model";
import { NameDialog } from "./name-dialog";
import type { WorktreeSource } from "./source";

const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;
const note = () => ({ ...dialogText(), marginLeft: 22 });
const card = () => ({
  ...dockSurface(12),
  paddingTop: 10,
  paddingRight: 8,
  paddingBottom: 6,
  paddingLeft: 12,
  gap: 6,
});
const detail = () => ({ ...menuItemNote(), flexShrink: 1, numberOfLines: 1 });

function Header(props: { title: string; branch?: string | null; warning?: boolean }) {
  return (
    <View style={row}>
      <Icon
        name={props.warning ? "diagnostics" : "merge"}
        {...menuItemGlyph({ danger: props.warning })}
      />
      <Text style={{ ...buttonLabel(), flexShrink: 1 }}>{props.title}</Text>
      <If when={!!props.branch}>
        <Text style={detail()}>{props.branch}</Text>
      </If>
    </View>
  );
}

function Steps(props: {
  attempt?: Attempt | null;
  restore?: Worktree["restoration"];
  failed?: boolean;
  t: WorktreeText;
}) {
  const { t } = props;
  const steps = computed(() => {
    const result: { phase: Attempt["phase"]; label: string }[] = [];
    const attempt = props.attempt;
    if (attempt?.fetch && attempt.from)
      result.push({
        phase: "fetch",
        label: t("creation.fetch", { branch: branchLabel(attempt.from) }),
      });
    result.push(
      { phase: "prepare", label: t(attempt ? "creation.prepare" : "restoration.prepare") },
      { phase: "checkout", label: t("creation.checkout") },
    );
    return result;
  });
  const active = () =>
    steps().findIndex(
      (step) => step.phase === (props.attempt?.phase ?? props.restore?.phase ?? "prepare"),
    );
  return (
    <View style={{ gap: 2, marginLeft: 22 }}>
      <Each of={steps()} key={(step) => step.phase}>
        {(step, index) => (
          <View style={{ ...row, minHeight: 24 }}>
            <If
              when={index() === active()}
              else={<Icon name={index() < active() ? "check" : "radio"} size={menuItemGlyph().size}
                tint={index() < active() ? colors.up : colors.muted} />}
            >
              <If when={props.failed} else={<Spinner {...menuItemGlyph()} />}>
                <Icon name="close" {...menuItemGlyph({ danger: true })} />
              </If>
            </If>
            <Text
              style={{
                ...(index() === active()
                  ? buttonLabel(props.failed ? "danger" : "ghost")
                  : dialogText()),
                flexShrink: 1,
              }}
            >
              {step().label}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

export function WorktreeProgress(props: { source: WorktreeSource }) {
  const { source } = props;
  const { store, t } = source;
  const worktree = () => source.state()?.worktree;
  const creation = () => worktree()?.creation;
  const failure = () => (creation() ? null : worktree()?.failure);
  const attempt = () => creation() ?? failure();
  const from = () => attempt()?.from ?? worktree()?.request?.from;
  const renamable = () =>
    failure()?.phase !== "fetch" && !!failure()?.exists && !!worktree()?.request?.name;
  const missing = () => worktree()?.missing;
  const branch = () => worktree()?.created?.branch ?? "";
  const open = signal(false);
  const naming = signal(false);
  const busy = signal("");
  const disabled = () => source.stale() || !!busy();
  const error = signal("");
  const restoring = () => busy() === "restoreWorktree" || !!worktree()?.restoration;
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  async function run(method: string, args: Record<string, unknown> = {}) {
    const sessionId = source.session();
    if (!sessionId || disabled() || disposed) return;
    busy.set(method);
    error.set("");
    try {
      await store.requestAsync("dsh/rpc", {
        method: "worktreeUi/" + method,
        args: { sessionId, ...args },
      });
      if (!disposed && method === "restoreWorktree")
        store.showNotice("DSH", t("toast.restored"), "success");
    } catch (reason) {
      if (disposed) return;
      if (method === "restoreWorktree")
        error.set(reason instanceof Error ? reason.message : String(reason));
      else
        store.showNotice(
          "DSH",
          t(method === "continueInProject" ? "toast.leaveFailed" : "toast.worktreeFailed"),
          "error",
        );
    } finally {
      busy.set("");
    }
  }
  const retry = (fetch: boolean) => void run("retryWorktree", { fetch });
  async function rename(request: WorktreeRequest) {
    const result = await source.change(request);
    if (result === "accepted") retry(true);
    return result;
  }
  return (
    <If
      when={!!creation() || worktree()?.waiting === "creation"}
      else={
        <If when={!!missing() && !!worktree()?.created}>
          <View style={card()}>
            <Header
              title={t(restoring() ? "restoration.title" : "missing.title")}
              branch={branch()}
              warning={!restoring()}
            />
            <If
              when={restoring()}
              else={
                <>
                  <Text style={note()}>
                    {t(
                      missing()?.branchExists === null
                        ? "missing.unknown"
                        : missing()?.branchExists
                          ? "missing.kept"
                          : "missing.recreated",
                      { branch: branch() },
                    )}
                  </Text>
                  <If when={worktree()?.waiting === "restoration"}>
                    <Text style={note()}>{t("missing.waiting")}</Text>
                  </If>
                  <If when={!!error()}>
                    <Scroll style={{ maxHeight: 100 }}>
                      <Text
                        role="alert"
                        style={{ ...buttonLabel("danger"), marginLeft: 22, userSelect: "text" }}
                      >
                        {error()}
                      </Text>
                    </Scroll>
                  </If>
                  <View style={{ ...row, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    <Button
                      size="small"
                      label={t("missing.restore")}
                      disabled={disabled()}
                      onPress={() => void run("restoreWorktree")}
                    />
                    <Button
                      size="small"
                      variant="ghost"
                      label={t("missing.leave")}
                      disabled={disabled()}
                      onPress={() => void run("continueInProject")}
                    />
                  </View>
                </>
              }
            >
              <Steps restore={worktree()?.restoration} t={t} />
            </If>
          </View>
        </If>
      }
    >
      <View style={card()}>
        <Header
          title={t(
            creation() ? "creation.title" : failure() ? "creation.failed" : "creation.stopped",
          )}
          branch={attempt()?.branch}
        />
        <If when={!!attempt()}>
          <Steps attempt={attempt()} failed={!!failure()} t={t} />
        </If>
        <If when={open() || !!failure()}>
          <View style={{ gap: 2, marginLeft: 22 }}>
            <If when={!!attempt()?.branch}>
              <View style={row}>
                <Text style={dialogText()}>{t("creation.branch")}</Text>
                <Text style={detail()}>{attempt()?.branch}</Text>
              </View>
            </If>
            <View style={row}>
              <Text style={dialogText()}>{t("creation.base")}</Text>
              <Text style={detail()}>{from() ? branchLabel(from()!) : t("creation.head")}</Text>
            </View>
            <If when={!!failure()}>
              <View style={{ ...row, alignItems: "flex-start" }}>
                <Text style={dialogText()}>{t("creation.error")}</Text>
                <Scroll style={{ flex: 1, maxHeight: Math.min(120, windowSize().height * 0.14) }}>
                  <Text style={{ ...dialogText(), userSelect: "text" }}>{failure()?.message}</Text>
                </Scroll>
              </View>
            </If>
          </View>
        </If>
        <If when={!creation()}>
          <Text style={note()}>{t("creation.waiting")}</Text>
        </If>
        <View style={{ ...row, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <If
            when={!!creation()}
            else={
              <>
                <If when={renamable()}>
                  <Button
                    size="small"
                    label={t("creation.rename")}
                    disabled={disabled()}
                    onPress={() => naming.set(true)}
                  />
                </If>
                <Button
                  size="small"
                  variant={renamable() ? "ghost" : "primary"}
                  label={t("creation.retry")}
                  disabled={disabled()}
                  onPress={() => retry(true)}
                />
                <If when={failure()?.phase === "fetch"}>
                  <Button
                    size="small"
                    variant="ghost"
                    label={t("creation.useFetched")}
                    disabled={disabled()}
                    onPress={() => retry(false)}
                  />
                </If>
                <Button
                  size="small"
                  variant="ghost"
                  label={t("creation.skip")}
                  disabled={disabled()}
                  onPress={() => void source.change(null)}
                />
              </>
            }
          >
            <Button
              size="small"
              variant="ghost"
              icon={open() ? "chevron-down" : "chevron"}
              label={t("creation.details")}
              onPress={() => open.set(!open())}
            />
            <View style={{ flex: 1 }} />
            <If when={creation()?.held}>
              <Button
                size="small"
                variant="ghost"
                icon="close"
                label={t("creation.cancel")}
                disabled={disabled()}
                onPress={() => void run("stopCreation")}
              />
            </If>
          </If>
        </View>
        <If when={renamable() && naming()}>
          <NameDialog
            request={worktree()!.request!}
            prefix={worktree()!.namePrefix}
            retry
            t={t}
            submit={rename}
            close={() => naming.set(false)}
          />
        </If>
      </View>
    </If>
  );
}
