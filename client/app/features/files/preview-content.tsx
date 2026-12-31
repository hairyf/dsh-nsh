import { Slot } from "../../../inject/slots";
import { Image, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton, DataTable, type TextViewImage } from "nsh/base";
import { Button, dataTableClasses } from "../../../components/gallery-ui";
import { Markdown } from "../../../components/longbridge/gallery-markdown";
import { ImageViewer } from "../../../components/longbridge/image-viewer";
import type { FilePreview } from "../../../shared/contracts/rpc";
import { Empty, type DetailData, note } from "../workspace/parts";
import { CodePreview } from "./code-preview";
import { MediaPreview } from "./media-preview";

function Spreadsheet(p: { rows: string[][] }) {
  const width = p.rows.reduce((max, row) => Math.max(max, row.length), 0);
  const columns = Array.from({ length: width }, (_, i) => ({
    key: String(i), title: String(i + 1), width: 154,
  }));
  const data = p.rows.map(row => Object.fromEntries(row.entries()));
  return <DataTable testID="file-preview-table" classes={dataTableClasses} columns={columns}
    data={data} rowHeight={30} fontSize={13} stripe style={{ flex: 1 }} />;
}

function Picture(p: { file: FilePreview; onError: () => void }) {
  const viewing = signal<TextViewImage | null>(null);
  return <>
    <BaseButton testID="file-preview-image" accessibilityLabel={p.file.name}
      style={{ flex: 1, cursor: "pointer" }}
      onPress={() => viewing.set({ src: p.file.content, alt: p.file.name })}>
      <Image src={p.file.content} onError={p.onError} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
    </BaseButton>
    <ImageViewer image={viewing()} onClose={() => viewing.set(null)} />
  </>;
}

type PreviewProps = {
  line?: number;
  model: DetailData;
  path: string;
  file: FilePreview;
  active: boolean;
  onQuote: (text: string) => void;
};
export function PreviewContent(p: PreviewProps) {
  const file = p.file;
  return (
    <>
      <Slot
        name="sidebar.right.tab.document.actions"
        store={p.model.store}
        owner={{ file, path: p.path, active: p.active }}
      />
      <Slot
        name="sidebar.right.tab.document.action"
        store={p.model.store}
        entryKey={file.kind}
        owner={{ file, path: p.path, active: p.active }}
      />
      <Slot
        name="sidebar.right.tab.document"
        store={p.model.store}
        entryKey={file.kind}
        owner={{ file, path: p.path, active: p.active }}
      >
        <Content {...p} />
      </Slot>
    </>
  );
}
function Content(p: PreviewProps) {
  const { t } = p.model;
  const file = p.file;
  const source = signal(!!p.line);
  const failed = signal(false);
  const unsupported = () => (
    <Slot
      name="sidebar.right.tab.document.unpreviewable"
      store={p.model.store}
      owner={{ file, path: p.path, active: p.active }}
    >
      <Empty icon="file" title={t("暂不支持预览此文件", "No preview available")} hint={file.name} />
    </Slot>
  );
  const empty = () => <Empty icon="file" title={t("文件内容为空", "Empty file")} />;
  const code = () => (
    <CodePreview
      model={p.model}
      path={p.path}
      active={p.active}
      line={p.line}
      content={file.content}
      onQuote={p.onQuote}
    />
  );
  switch (file.kind) {
    case "text":
      return code();
    case "document":
    case "markdown":
      if (!file.content) return empty();
      return (
        <>
          <If when={file.kind === "markdown"}>
            <View class="items-end px-2 pt-2">
              <Button
                size="small"
                variant="secondary"
                label={source() ? t("预览", "Preview") : t("源码", "Source")}
                onPress={() => source.set(!source())}
              />
            </View>
          </If>
          <If when={!source()} else={code()}>
            <Slot
              name="sidebar.right.tab.document.office.native.action"
              store={p.model.store}
              owner={{ file, path: p.path, active: p.active }}
            />
            <Slot
              name="sidebar.right.tab.document.office.native"
              store={p.model.store}
              owner={{ file, path: p.path, active: p.active }}
            >
              <Scroll
                testID={"file-preview-" + file.kind}
                style={{ flex: 1 }}
                contentStyle={{ padding: 16 }}
              >
                <Markdown md={file.content} id={file.name} />
              </Scroll>
            </Slot>
          </If>
        </>
      );
    case "table": {
      const sheets = file.sheets ?? [{ rows: file.rows ?? [], name: file.name }];
      const sheet = signal(0);
      return (
        <>
          <If when={sheets.length > 1}>
            <Scroll
              horizontal
              style={{ flexGrow: 0, flexShrink: 0 }}
              contentStyle={{ gap: 6, padding: 8 }}
            >
              <Each of={sheets} key="index">
                {(entry, index) => (
                  <Button
                    testID={"file-sheet-" + index()}
                    size="small"
                    variant={sheet() === index() ? "secondary" : "ghost"}
                    label={entry().name || t("工作表 ", "Sheet ") + (index() + 1)}
                    onPress={() => sheet.set(index())}
                  />
                )}
              </Each>
            </Scroll>
          </If>
          <Each of={[sheet()]} key={(i) => i}>
            {(i) =>
              sheets[i()]?.rows.length ? (
                <Slot
                  name="sidebar.right.tab.document.office.spreadsheet"
                  store={p.model.store}
                  entryKey={file.kind}
                  owner={{ file, sheet: sheets[i()] }}
                >
                  <Spreadsheet rows={sheets[i()].rows} />
                </Slot>
              ) : (
                empty()
              )
            }
          </Each>
        </>
      );
    }
    case "archive":
      return file.archiveEntries?.length ? (
        <Scroll
          testID="file-preview-archive"
          style={{ flex: 1 }}
          contentStyle={{ padding: 16, gap: 8 }}
        >
          <Each of={file.archiveEntries} key="index">
            {(name) => <Text style={{ ...note(), userSelect: "text" }}>{name()}</Text>}
          </Each>
        </Scroll>
      ) : (
        empty()
      );
    case "image":
      return (
        <If when={!failed()} else={unsupported()}>
          <Picture file={file} onError={() => failed.set(true)} />
        </If>
      );
    case "pdf":
    case "video":
    case "audio": {
      const kind = file.kind;
      return (
        <If when={!failed()} else={unsupported()}>
          <If when={p.active}>
            <If
              when={kind === "pdf"}
              else={
                <MediaPreview kind={kind} src={file.content} onError={() => failed.set(true)} />
              }
            >
              <Slot
                name="sidebar.right.tab.document.office.pdf.action"
                store={p.model.store}
                entryKey={file.kind}
                owner={{ file, path: p.path, active: p.active }}
              />
              <Slot
                name="sidebar.right.tab.document.office.pdf"
                store={p.model.store}
                entryKey={file.kind}
                owner={{ file, path: p.path, active: p.active }}
              >
                <MediaPreview kind={kind} src={file.content} onError={() => failed.set(true)} />
              </Slot>
            </If>
          </If>
        </If>
      );
    }
    default:
      return unsupported();
  }
}
