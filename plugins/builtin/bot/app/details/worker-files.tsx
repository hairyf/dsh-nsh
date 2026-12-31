import { cleanup, computed, Scroll, signal, Text, View, windowSize } from "nsh";
import { Editor } from "nsh/base";
import { FileActions } from "../../../../../client/app/features/files/file-actions";
import { PreviewContent } from "../../../../../client/app/features/files/preview-content";
import { projectTurns } from "../../../../../client/app/features/workspace/session-data";
import { Actions, Note } from "../../../../../client/app/pages/layout";
import {
  backdrop,
  Button,
  dialogCard,
  dialogTitle,
} from "../../../../../client/components/gallery-ui";
import { Markdown } from "../../../../../client/components/longbridge/gallery-markdown";
import { Dialog } from "../../../../../client/components/native/dialog";
import { modalEscape } from "../../../../../client/components/native/modal-escape";
import type { FilePreview } from "../../../../../client/shared/contracts/rpc";
import { previewError, previewPath } from "../../../../../client/shared/file-preview";
import { reportFiles, type Worker } from "../../shared/worker";
import type { ChatProps } from "../contracts";

type Artifact = { name: string; request: { cwd: string; path: string; sessionId?: string } };

export function WorkerFiles(p: { chat: ChatProps; worker: Worker }) {
  const selected = signal<Artifact>();
  const files = computed(() => {
    const w = p.worker;
    const cwd = w.workDir || p.chat.team.bots.find((bot) => bot.id === w.botId)?.workDir;
    const sessionId = w.resultSessionId ?? w.parentSessionId ?? p.chat.target.sessionId;
    const items: Artifact[] = [];
    if (!cwd) return items;
    for (const file of reportFiles(w.report?.artifacts)) {
      const path = previewPath(cwd, file);
      if (!path) return [];
      items.push({ name: path.split("/").at(-1)!, request: { cwd, path, sessionId } });
    }
    return items;
  });
  return (
    <>
      <If when={files().length > 0} else={<Note text={p.worker.report?.artifacts ?? ""} />}>
        <Actions>
          <Each of={files()} key={(file) => file.request.path}>
            {(file, index) => (
              <Button
                variant="secondary"
                size="small"
                icon="file"
                label={file().name}
                testID={"bot-worker-file-" + p.worker.id + "-" + index()}
                onPress={() => selected.set(file())}
              />
            )}
          </Each>
        </Actions>
      </If>
      <If when={!!selected()}>
        <Preview chat={p.chat} target={selected()!} close={() => selected.set(undefined)} />
      </If>
    </>
  );
}

function Preview(p: { chat: ChatProps; target: Artifact; close: () => void }) {
  const { store, t } = p.chat;
  const target = p.target;
  const model = { store, t, now: Date.now, data: () => projectTurns(store.transcript()) };
  const file = signal<FilePreview>(),
    error = signal("");
  const scope = store.deviceScope();
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  modalEscape(() => true, p.close);
  async function load() {
    error.set("");
    try {
      const result = await store.requestAsync<FilePreview>("files/preview", target.request);
      if (!closed && store.deviceScope() === scope) file.set(result);
    } catch (reason) {
      if (!closed && store.deviceScope() === scope) error.set(previewError(reason, t));
    }
  }
  void load();
  // Worker previews have no classic session draft for code review comments.
  function content(item: FilePreview) {
    if (item.kind === "text")
      return (
        <Editor
          value={item.content}
          language={item.name}
          highlighting
          readOnly
          lineNumbers
          style={{ flex: 1 }}
        />
      );
    if (item.kind === "markdown" || item.kind === "document")
      return (
        <Scroll style={{ flex: 1 }}>
          <Markdown md={item.content} id={item.name} />
        </Scroll>
      );
    return (
      <PreviewContent
        model={model}
        path={target.request.path}
        file={item}
        active
        onQuote={() => {}}
      />
    );
  }
  return (
    <Dialog
      open
      animation="fade"
      accessibilityLabel={target.name}
      backdropStyle={backdrop()}
      style={{ width: 780, maxWidth: "96%", margin: "auto" }}
      onOpenChange={(e) => {
        if (!e.open) p.close();
      }}
    >
      <View
        testID="bot-worker-preview"
        style={{ ...dialogCard(), height: Math.min(740, windowSize().height * 0.8) }}
      >
        <Actions>
          <Text style={{ ...dialogTitle(), flex: 1, numberOfLines: 1 }}>{target.name}</Text>
          <FileActions model={model} target={target} />
          <Button
            testID="bot-worker-preview-close"
            accessibilityLabel={t("关闭", "Close")}
            icon="close"
            label=""
            variant="ghost"
            size="small"
            onPress={p.close}
          />
        </Actions>
        <If when={!file() && !error()}>
          <Note text={t("加载中…", "Loading…")} />
        </If>
        <If when={!!error()}>
          <Note text={error()} error />
          <Button testID="bot-worker-preview-retry" label={t("重试", "Retry")} onPress={load} />
        </If>
        <If when={!!file()}>{content(file()!)}</If>
        <If when={!!file()?.truncated}>
          <Note text={t("仅预览部分内容", "Partial preview")} />
        </If>
      </View>
    </Dialog>
  );
}
