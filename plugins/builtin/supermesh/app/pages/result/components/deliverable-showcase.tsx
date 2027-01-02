/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/result/components/deliverable-showcase.tsx */
import { Clipboard, openUrl, Scroll, signal, Text, View } from "nsh";
import { Editor, Slider } from "nsh/base";
import { sliderLook } from "../../../../../../../client/components/gallery-ui/index";
import type { GetApiSupermeshTicketidResultResponse } from "../../../apis/index.type";
import { MaximizeIcon } from "../../../components/icons";
import {
  Button,
  colors,
  Icon,
  Modal,
  Press,
  smColor,
  SmMarkdown,
  SupermeshImage,
} from '../../../components/primitives'
import { useTranslation } from '../../../hooks/use-translation'
import { Section } from '../../ticket/detail/components/section'

type ResultDeliverables = NonNullable<GetApiSupermeshTicketidResultResponse['deliverables']>
type DeliveryVisual = ResultDeliverables['visuals'][number]
type DeliveryArtifact = ResultDeliverables['artifacts'][number]
type CompareVisual = Extract<DeliveryVisual, { kind: 'compare' }>
type ImageVisual = Extract<DeliveryVisual, { kind: 'image' }>
type MermaidVisual = Extract<DeliveryVisual, { kind: 'mermaid' }>
type CompareMode = 'slider' | 'side'

type LightboxState
  = | {
    kind: 'image'
    title: string
    caption?: string
    url: string
    fileName?: string
  }
  | {
    kind: 'compare'
    title: string
    caption?: string
    beforeLabel: string
    afterLabel: string
    beforeUrl: string
    afterUrl: string
    beforeFileName: string
    afterFileName: string
    mode: CompareMode
    split: number
    onSplitChange: (next: number) => void
  }

const ARTIFACT_LABELS = {
  pdf: 'resultPageArtifactKindPdf',
  report: 'resultPageArtifactKindReport',
  html: 'resultPageArtifactKindHtml',
  video: 'resultPageArtifactKindVideo',
  file: null,
  url: null,
} as const

const VIDEO_FILE_RE = /\.(?:mp4|webm|mov|m4v)(?:[?#].*)?$/i

const CODE_FILE_RE =
  /\.(?:diff|patch|json|yaml|yml|ts|tsx|js|jsx|mjs|cjs|py|go|rs|sql|sh|bash|zsh|css|scss|less|html|htm|xml|svg|csv|tsv|toml|ini|env|conf|cfg|log|mmd|c|cc|cpp|h|hpp|java|kt|rb|php|swift|vue|svelte|graphql|gql|prisma)$/i;
const DOT_ENV_FILE_RE = /(?:^|[/\\])\.env(?:\.[^/?#\\]+)?$/i;
const CODE_MIME_TYPES = new Set([
  "text/csv",
  "text/tab-separated-values",
  "text/css",
  "text/html",
  "text/xml",
  "text/javascript",
  "text/typescript",
  "text/yaml",
  "text/x-yaml",
  "text/x-diff",
  "text/x-patch",
  "text/x-python",
  "text/x-shellscript",
  "text/x-sh",
  "text/x-sql",
  "application/json",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/javascript",
  "application/typescript",
  "application/sql",
  "application/x-sh",
]);

export function isCodePreviewArtifact(
  artifact: Pick<DeliveryArtifact, "kind" | "mimeType" | "fileName">,
): boolean {
  if (String(artifact.kind) === "code" || artifact.kind === "html") return true;
  const fileName = (artifact.fileName ?? "").trim().replace(/[?#].*$/, "");
  if (fileName && (CODE_FILE_RE.test(fileName) || DOT_ENV_FILE_RE.test(fileName))) return true;
  const mimeType = artifact.mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (!mimeType || mimeType === "text/markdown" || mimeType === "text/x-markdown") return false;
  return CODE_MIME_TYPES.has(mimeType) || mimeType.endsWith("+json") || mimeType.endsWith("+xml");
}

export function isVideoArtifact(artifact: Pick<DeliveryArtifact, 'kind' | 'mimeType' | 'fileName' | 'url'>): boolean {
  if (artifact.kind === 'video') return true
  if (artifact.mimeType?.toLowerCase().startsWith('video/')) return true
  return VIDEO_FILE_RE.test(artifact.fileName || artifact.url || '')
}

function safeDeliverableUrl(url: string | undefined | null): string | null {
  if (!url) return null
  const trimmed = url.trim()
  if (trimmed.startsWith('/api/supermesh/') || /^https?:\/\//i.test(trimmed)) return trimmed
  return null
}

function openExternal(url: string) {
  if (/^https?:\/\//i.test(url)) void openUrl(url).catch(() => undefined)
}

type ImagePreview = Extract<LightboxState, { kind: 'image' }>

function ImageActions(props: { showZoomLabel?: boolean; image: ImagePreview; onZoom?: (image: ImagePreview) => void }) {
  const { t } = useTranslation()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 }}>
      <If when={!!props.onZoom}>
        <Press
          accessibilityLabel={`${t('resultPageZoomImage')} · ${props.image.title}`}
          onPress={() => props.onZoom?.(props.image)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 28, paddingHorizontal: 8, borderRadius: 8 }}
        >
          <MaximizeIcon size={13} tintColor={colors.muted} />
          <If when={props.showZoomLabel}><Text style={{ fontSize: 12, color: colors.muted }}>{t('resultPageZoomImage')}</Text></If>
        </Press>
      </If>
      <If when={/^https?:\/\//i.test(props.image.url)}>
        <Press
          accessibilityLabel={`${t('resultPageDownloadOriginal')} · ${props.image.title}`}
          onPress={() => openExternal(props.image.url)}
          style={{ width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="download" size={13} tint={colors.muted} />
        </Press>
      </If>
    </View>
  )
}

function CompareStage(props: {
  visual: Pick<CompareVisual, 'beforeLabel' | 'afterLabel' | 'beforeUrl' | 'afterUrl' | 'beforeFileName' | 'afterFileName'>
  split: number
  onSplitChange: (next: number) => void
  mode: CompareMode
  onZoom?: (image: ImagePreview) => void
}) {
  const { t } = useTranslation()
  const sides = (): ImagePreview[] => [
    { kind: 'image', url: props.visual.beforeUrl, title: props.visual.beforeLabel, fileName: props.visual.beforeFileName },
    { kind: 'image', url: props.visual.afterUrl, title: props.visual.afterLabel, fileName: props.visual.afterFileName },
  ]
  const stageHeight = () => (props.onZoom ? 320 : 420)

  const sideHeader = (side: ImagePreview) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, minWidth: 0 }}>
      <Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 1, flexShrink: 1 }}>{side.title}</Text>
      <ImageActions image={side} onZoom={props.onZoom} />
    </View>
  )

  return (
    <If
      when={props.mode === 'side'}
      else={
        <View style={{ gap: 10, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Each of={sides()} key={(s, i) => `${i}:${s.title}`}>
              {side => <View style={{ flex: 1, minWidth: 0 }}>{sideHeader(side())}</View>}
            </Each>
          </View>
          <View
            style={{
              position: "relative",
              height: stageHeight(),
              width: "100%",
              borderRadius: 10,
              overflow: "hidden",
              backgroundColor: colors.raised,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <SupermeshImage
              url={props.visual.afterUrl}
              caption={props.visual.afterLabel}
              height={stageHeight()}
              style={{ width: '100%', borderWidth: 0, borderRadius: 0 }}
            />
            <View style={{
              position: 'absolute',
              top: 0,
              left: 0,
              bottom: 0,
              width: `${Math.max(0, Math.min(100, props.split))}%`,
              overflow: 'hidden',
              borderRightWidth: 1.5,
              borderRightColor: colors.text,
            }}>
              <SupermeshImage
                url={props.visual.beforeUrl}
                caption={props.visual.beforeLabel}
                height={stageHeight()}
                style={{ width: '100%', borderWidth: 0, borderRadius: 0 }}
              />
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ['tabular-nums'] }}>
              {`${props.visual.beforeLabel} ${props.split}%`}
            </Text>
            <View style={{ flex: 1, minWidth: 120 }}>
              <Slider
                {...sliderLook()}
                min={0}
                max={100}
                step={1}
                value={props.split}
                accessibilityLabel={t('resultPageCompareSliderAria', { before: props.visual.beforeLabel, after: props.visual.afterLabel })}
                onChange={({ value }) => props.onSplitChange(Math.round(Array.isArray(value) ? value[0] : value))}
              />
            </View>
            <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ['tabular-nums'] }}>
              {`${props.visual.afterLabel} ${100 - props.split}%`}
            </Text>
          </View>
        </View>
      }
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Each of={sides()} key={(s, i) => `${i}:${s.title}`}>
          {side => (
            <View style={{ flex: 1, minWidth: 240, gap: 6 }}>
              {sideHeader(side())}
              <SupermeshImage url={side().url} caption={side().title} height={stageHeight()} />
            </View>
          )}
        </Each>
      </View>
    </If>
  )
}

function ImageVisualCard(props: { showZoomLabel: boolean; visual: ImageVisual; onZoom: (item: LightboxState) => void }) {
  const url = () => safeDeliverableUrl(props.visual.url)
  const image = (): ImagePreview => ({
    kind: 'image',
    title: props.visual.title,
    caption: props.visual.caption,
    url: url() ?? '',
    fileName: props.visual.fileName,
  })

  return (
    <If when={!!url()}>
      <View style={{ minWidth: 0, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 4 }}>
          <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
            {props.visual.title}
          </Text>
          <ImageActions showZoomLabel={props.showZoomLabel} image={image()} onZoom={props.onZoom} />
        </View>
        <SupermeshImage
          url={url()!}
          caption={props.visual.caption || props.visual.title}
          height={280}
        />
        <If when={!!props.visual.caption}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{props.visual.caption!}</Text>
        </If>
      </View>
    </If>
  )
}

function CompareVisualCard(props: { visual: CompareVisual; onZoom: (item: LightboxState) => void }) {
  const { t } = useTranslation()
  const split = signal(50)
  const mode = signal<CompareMode>('side')
  const beforeUrl = () => safeDeliverableUrl(props.visual.beforeUrl)
  const afterUrl = () => safeDeliverableUrl(props.visual.afterUrl)

  const openCompareLightbox = () => {
    const b = beforeUrl()
    const a = afterUrl()
    if (!b || !a) return
    props.onZoom({
      kind: 'compare',
      title: props.visual.title,
      caption: props.visual.caption,
      beforeLabel: props.visual.beforeLabel,
      afterLabel: props.visual.afterLabel,
      beforeUrl: b,
      afterUrl: a,
      beforeFileName: props.visual.beforeFileName,
      afterFileName: props.visual.afterFileName,
      mode: mode(),
      split: split(),
      onSplitChange: next => split.set(next),
    })
  }

  return (
    <If when={!!beforeUrl() && !!afterUrl()}>
      <View style={{ width: '100%', gap: 8 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 220, gap: 4 }}>
            <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>{props.visual.title}</Text>
            <If when={!!props.visual.caption}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{props.visual.caption!}</Text>
            </If>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <Button
              size="small"
              variant="secondary"
              label={t(mode() === 'side' ? 'resultPageCompareModeSlider' : 'resultPageCompareModeSide')}
              onPress={() => mode.update(m => (m === 'side' ? 'slider' : 'side'))}
            />
            <Button
              size="small"
              variant="secondary"
              label={t('resultPageZoomImage')}
              accessibilityLabel={`${t('resultPageZoomImage')} · ${props.visual.title}`}
              onPress={openCompareLightbox}
            />
          </View>
        </View>
        <CompareStage
          visual={{ ...props.visual, beforeUrl: beforeUrl()!, afterUrl: afterUrl()! }}
          mode={mode()}
          onZoom={props.onZoom}
          split={split()}
          onSplitChange={next => split.set(next)}
        />
      </View>
    </If>
  )
}

function MermaidVisualCard(props: { visual: MermaidVisual; onZoom: (item: LightboxState) => void }) {
  const { t } = useTranslation()
  const renderedUrl = () => safeDeliverableUrl(props.visual.renderedUrl)
  const showSource = signal(!safeDeliverableUrl(props.visual.renderedUrl))
  const copied = signal(false)

  const handleCopy = async () => {
    try {
      await Clipboard.writeText(props.visual.diagram)
      copied.set(true)
      setTimeout(() => copied.set(false), 1800)
    } catch {
      copied.set(false)
    }
  }

  return (
    <View style={{ width: '100%', gap: 6 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0, flexShrink: 1 }}>
          <Text style={{ fontSize: 12, color: colors.muted }}>Mermaid</Text>
          <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
            {props.visual.title}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <If when={!!renderedUrl()}>
            <Press
              onPress={() => showSource.update(v => !v)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 28, paddingHorizontal: 8, borderRadius: 8 }}
            >
              <Icon name={showSource() ? 'eye' : 'code'} size={13} tint={colors.muted} />
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {t(showSource() ? 'resultPageMermaidShowDiagram' : 'resultPageMermaidShowSource')}
              </Text>
            </Press>
          </If>
          <If when={!!renderedUrl() && !showSource()}>
            <Press
              onPress={() => props.onZoom({
                kind: 'image',
                title: props.visual.title,
                caption: props.visual.caption,
                url: renderedUrl()!,
                fileName: props.visual.renderedFileName,
              })}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 28, paddingHorizontal: 8, borderRadius: 8 }}
            >
              <MaximizeIcon size={13} tintColor={colors.muted} />
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('resultPageZoomImage')}</Text>
            </Press>
            <If when={/^https?:\/\//i.test(renderedUrl()!)}>
              <Press
                accessibilityLabel={t('resultPageDownloadOriginal')}
                onPress={() => openExternal(renderedUrl()!)}
                style={{ width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="download" size={13} tint={colors.muted} />
              </Press>
            </If>
          </If>
          <If when={!renderedUrl() || showSource()}>
            <Press
              onPress={() => void handleCopy()}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 28, paddingHorizontal: 8, borderRadius: 8 }}
            >
              <Icon name={copied() ? 'check' : 'copy'} size={13} tint={colors.muted} />
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {t(copied() ? 'resultPageMermaidCopied' : 'resultPageMermaidCopy')}
              </Text>
            </Press>
          </If>
        </View>
      </View>

      <If
        when={!!renderedUrl() && !showSource()}
        else={<CodePreview code={props.visual.diagram} path="diagram.mmd" maxHeight={384} />}
      >
        <SupermeshImage
          url={renderedUrl()!}
          caption={props.visual.caption || props.visual.title}
          height={360}
        />
      </If>

      <If when={!!props.visual.caption}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{props.visual.caption!}</Text>
      </If>
    </View>
  )
}

function CodePreview(props: { code: string; path?: string; maxHeight: number }) {
  const height = () => Math.min(props.maxHeight, 24 + props.code.split("\n").length * 20);
  return (
    <Editor
      readOnly
      highlighting
      softWrap
      lineNumbers
      value={props.code}
      language={props.path}
      accessibilityLabel={props.path}
      fontSize={12}
      lineHeight={20}
      style={{ height: height() }}
    />
  );
}

function ArtifactCard(props: { artifact: DeliveryArtifact }) {
  const { t } = useTranslation()
  const expanded = signal(false)
  const href = () => safeDeliverableUrl(props.artifact.url)
  const isVideo = () => isVideoArtifact(props.artifact)
  const kindLabel = () => ARTIFACT_LABELS[isVideo() ? 'video' : props.artifact.kind]
  const previewText = () => props.artifact.previewText?.trim() ?? ''
  const isHttpHref = () => Boolean(href() && /^https?:\/\//i.test(href()!))
  const canOpenTab = () => Boolean(isHttpHref() && (props.artifact.kind === 'url' || props.artifact.kind === 'pdf' || props.artifact.kind === 'html' || isVideo()))
  const canDownload = () => Boolean(isHttpHref() && props.artifact.kind !== 'url')

  return (
    <View style={{ gap: 10, paddingVertical: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, flex: 1, minWidth: 160 }}>
          <If when={!!kindLabel()}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{t(kindLabel()!)}</Text>
          </If>
          <If
            when={canOpenTab()}
            else={
              <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
                {props.artifact.title || props.artifact.fileName}
              </Text>
            }
          >
            <Press group hoverStyle={{}} onPress={() => { const u = href(); if (u) openExternal(u) }}>
              <Text class="group-hover:underline" style={{ fontSize: 13, fontWeight: '500', color: smColor('blue'), numberOfLines: 1, flexShrink: 1 }}>
                {props.artifact.title || props.artifact.fileName || href()!}
              </Text>
            </Press>
          </If>
          <If when={Boolean(props.artifact.fileName && props.artifact.fileName !== props.artifact.title)}>
            <Text style={{ fontSize: 11, color: colors.faint, numberOfLines: 1 }}>
              {props.artifact.fileName!}
            </Text>
          </If>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
          <If when={!!previewText()}>
            <Button
              size="small"
              variant="secondary"
              label={t(expanded() ? 'resultPageArtifactHideInline' : 'resultPageArtifactReadInline')}
              onPress={() => expanded.update(v => !v)}
            />
          </If>
          <If when={canDownload()}>
            <Press
              onPress={() => { const u = href(); if (u) openExternal(u) }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                height: 28,
                paddingHorizontal: 10,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
              }}
            >
              <Icon name="download" size={12} tint={colors.text} />
              <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text }}>{t('resultPageArtifactDownload')}</Text>
            </Press>
          </If>
        </View>
      </View>

      <If when={isVideo() && !!href()}>
        <View style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.well,
          paddingHorizontal: 12,
          paddingVertical: 10,
        }}>
          <Text style={{ fontSize: 12, color: colors.muted, flex: 1, numberOfLines: 1 }}>
            {props.artifact.title || props.artifact.fileName || href()!}
          </Text>
          <If when={isHttpHref()}>
            <Button size="small" variant="secondary" label={t('resultPageArtifactOpenNewTab')} onPress={() => openExternal(href()!)} />
          </If>
        </View>
      </If>

      <If when={expanded() && !!previewText()}>
        <If
          when={isCodePreviewArtifact(props.artifact)}
          else={
            <Scroll
              style={{
                maxHeight: 480,
                borderRadius: 10,
                backgroundColor: colors.well,
                padding: 12,
              }}
            >
              <SmMarkdown text={previewText()} />
            </Scroll>
          }
        >
          <CodePreview code={previewText()} path={props.artifact.fileName} maxHeight={480} />
        </If>
      </If>
    </View>
  )
}

export function getAttachments(data: Pick<GetApiSupermeshTicketidResultResponse, 'deliverables' | 'media'> | null) {
  const deliverables = data?.deliverables
  const visuals = (deliverables?.visuals ?? []).filter((visual) => {
    if (visual.kind === 'image') return Boolean(safeDeliverableUrl(visual.url))
    if (visual.kind === 'compare') return Boolean(safeDeliverableUrl(visual.beforeUrl) && safeDeliverableUrl(visual.afterUrl))
    return Boolean(visual.diagram.trim())
  })
  const artifacts = [...(deliverables?.artifacts ?? [])]
  const pdf = deliverables?.exportedPdf
  if (pdf && !artifacts.some(item => item.url === pdf.url))
    artifacts.push({ ...pdf, id: pdf.url, title: pdf.fileName, kind: 'pdf' })
  for (const item of data?.media ?? []) {
    if (item.role !== 'output' || !item.url.startsWith('/api/supermesh/')) continue
    if (item.kind === 'image') {
      const matches = (url?: string, name?: string) => url === item.url || name === item.name
      const covered = visuals.some((visual) => {
        if (visual.kind === 'compare')
          return matches(visual.beforeUrl, visual.beforeFileName) || matches(visual.afterUrl, visual.afterFileName)
        if (visual.kind === 'mermaid')
          return Boolean(safeDeliverableUrl(visual.renderedUrl)) && matches(visual.renderedUrl, visual.renderedFileName)
        return matches(visual.url, visual.fileName)
      })
      if (!covered)
        visuals.push({ id: item.id, kind: 'image', title: item.name, fileName: item.name, mimeType: item.mimeType ?? '', caption: item.caption ?? undefined, url: item.url })
    }
    else if (!artifacts.some(artifact => artifact.url === item.url || artifact.fileName === item.name)) {
      artifacts.push({ id: item.id, kind: 'file', title: item.caption || item.name, fileName: item.name, mimeType: item.mimeType ?? undefined, url: item.url })
    }
  }
  return { visuals, artifacts }
}

export function ExportActions(props: {
  deliverables: ResultDeliverables | null
  exporting: boolean
  onExport: () => void
}) {
  const { t } = useTranslation()
  const exportedImageUrl = () => safeDeliverableUrl(props.deliverables?.exportedImage?.url)
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <If when={!!exportedImageUrl() && /^https?:\/\//i.test(exportedImageUrl()!)}>
        <Press
          onPress={() => openExternal(exportedImageUrl()!)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            height: 28,
            paddingHorizontal: 10,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.well,
          }}
        >
          <Icon name="download" size={13} tint={colors.text} />
          <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text }}>{t('resultPageDownloadImage')}</Text>
        </Press>
      </If>
      <Button
        size="small"
        variant="ghost"
        disabled={props.exporting}
        busy={props.exporting}
        label={t(props.exporting ? 'resultPageExporting' : (exportedImageUrl() ? 'resultPageReExportButton' : 'resultPageExportButton'))}
        onPress={props.onExport}
      />
    </View>
  )
}

export function ArtifactList(props: { artifacts: DeliveryArtifact[] }) {
  const { t } = useTranslation()
  return (
    <Section title={t('resultPageArtifactsTitle')}>
      <View>
        <Each of={props.artifacts} key={a => a.id}>
          {(artifact, idx) => (
            <View style={{ borderTopWidth: idx() === 0 ? 0 : 1, borderTopColor: colors.line }}>
              <ArtifactCard artifact={artifact()} />
            </View>
          )}
        </Each>
      </View>
    </Section>
  )
}

export function DeliverableShowcase(props: { visuals: DeliveryVisual[] }) {
  const { t } = useTranslation()
  const width = signal(0)
  const lightbox = signal<LightboxState | null>(null)
  const lightboxCompareMode = signal<CompareMode>('slider')

  const openLightbox = (item: LightboxState) => {
    lightboxCompareMode.set(item.kind === 'compare' ? item.mode : 'slider')
    lightbox.set(item)
  }

  return (
    <View onLayout={({ bounds }) => width.set(bounds.size.width)} style={{ minWidth: 0, gap: 20 }}>
      <If when={props.visuals.length > 0}>
        <View
          accessibilityLabel={t('resultPageVisualsTitle')}
          style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 20 }}
        >
          <Each of={props.visuals} key={v => v.id}>
            {visual => (
              <View style={{ minWidth: 0, width: visual().kind === 'image' && props.visuals.length > 1 && width() >= 720 ? (width() - 20) / 2 : '100%' }}>
                <If when={visual().kind === 'image'}>
                  <ImageVisualCard visual={visual() as ImageVisual} showZoomLabel={width() >= 560} onZoom={openLightbox} />
                </If>
                <If when={visual().kind === 'compare'}>
                  <CompareVisualCard visual={visual() as CompareVisual} onZoom={openLightbox} />
                </If>
                <If when={visual().kind === 'mermaid'}>
                  <MermaidVisualCard visual={visual() as MermaidVisual} onZoom={openLightbox} />
                </If>
              </View>
            )}
          </Each>
        </View>
      </If>

      <Modal
        open={Boolean(lightbox())}
        onClose={() => lightbox.set(null)}
        title={lightbox()?.title ?? ''}
        description={lightbox()?.caption}
        closeLabel={t('resultPageCloseLightbox')}
        width={1024}
        footer={
          <If when={!!lightbox()}>
            <View style={{ width: '100%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <If when={lightbox()!.kind === 'image' && /^https?:\/\//i.test((lightbox() as ImagePreview).url)}>
                  <Press
                    onPress={() => openExternal((lightbox() as ImagePreview).url)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      height: 32,
                      paddingHorizontal: 12,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                    }}
                  >
                    <Icon name="download" size={13} tint={colors.text} />
                    <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text }}>{t('resultPageDownloadOriginal')}</Text>
                  </Press>
                </If>
                <If when={lightbox()!.kind === 'compare'}>
                  <Press
                    onPress={() => lightboxCompareMode.update(m => (m === 'slider' ? 'side' : 'slider'))}
                    style={{ paddingHorizontal: 6, paddingVertical: 4 }}
                  >
                    <Text style={{ fontSize: 12, color: colors.text }}>
                      {t(lightboxCompareMode() === 'slider' ? 'resultPageCompareModeSide' : 'resultPageCompareModeSlider')}
                    </Text>
                  </Press>
                </If>
              </View>
              <Button size="small" variant="secondary" label={t('resultPageCloseLightbox')} onPress={() => lightbox.set(null)} />
            </View>
          </If>
        }
      >
        <If when={lightbox()?.kind === 'image'}>
          <SupermeshImage
            url={(lightbox() as ImagePreview).url}
            caption={lightbox()!.title}
            height={480}
            style={{ width: '100%' }}
          />
        </If>
        <If when={lightbox()?.kind === 'compare'}>
          <CompareStage
            visual={lightbox() as Extract<LightboxState, { kind: 'compare' }>}
            mode={lightboxCompareMode()}
            split={(lightbox() as Extract<LightboxState, { kind: 'compare' }>).split}
            onSplitChange={(split) => {
              const cur = lightbox()
              if (cur && cur.kind === 'compare') {
                cur.onSplitChange(split)
                lightbox.set({ ...cur, split })
              }
            }}
          />
        </If>
      </Modal>
    </View>
  )
}
