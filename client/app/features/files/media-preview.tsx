import { platform, signal, Video, WebView, type WebViewRef } from "nsh";

// OpenBitFun FileMediaPlayer: desktop players require a Blob, and WebView2
// caps inline HTML. Acknowledge one aligned base64 chunk before sending more.
// WebView2 loads an embedded PDF in a nested frame, so both object-src and
// frame-src must permit the locally created Blob.
const player = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src blob:; object-src blob:; media-src blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>html,body{height:100%;margin:0;color-scheme:light dark}body{display:grid;place-items:center}video,audio,embed{width:100%;max-height:100%}video,embed{height:100%;object-fit:contain}</style>
<script>
const chunks = [];
window.addEventListener('message', event => {
  try {
    const {chunk, mime, kind} = JSON.parse(event.data);
    if (chunk) {
      chunks.push(Uint8Array.from(atob(chunk), c => c.charCodeAt(0)));
      window.nsh.postMessage('next');
      return;
    }
    if (kind === 'pdf' && navigator.pdfViewerEnabled === false) throw Error();
    const element = document.createElement(kind === 'pdf' ? 'embed' : kind === 'audio' ? 'audio' : 'video');
    element.onerror = () => window.nsh.postMessage('failed');
    element.controls = element.playsInline = true;
    element.type = mime;
    element.src = URL.createObjectURL(new Blob(chunks, {type: mime}));
    chunks.length = 0;
    document.body.appendChild(element);
  } catch { window.nsh.postMessage('failed'); }
});
</script>`;

export function MediaPreview(p: { kind: "pdf" | "audio" | "video"; src: string; onError: () => void }) {
  const embedded = signal(p.kind === "pdf" || platform.desktop || platform.os === "ios");
  const mime = p.src.slice(5, p.src.indexOf(";"));
  let frame: WebViewRef | undefined;
  let offset = 0;
  function sendNext() {
    const chunk = p.src.slice(offset, offset + 128 * 1024);
    offset += chunk.length;
    frame?.postMessage(JSON.stringify(chunk ? { chunk } : { kind: p.kind, mime }));
  }
  return <If when={embedded()} else={
    <Video src={p.src} controls paused onError={() => embedded.set(true)} style={{ flex: 1 }} />
  }>
    <WebView testID={"file-preview-" + p.kind} ref={ref => { frame = ref; }}
      html={player} javaScriptEnabled incognito style={{ flex: 1, minHeight: 0 }}
      onLoad={() => {
        const valid = p.kind === "pdf" ? mime === "application/pdf" : mime.startsWith(p.kind + "/");
        if (!valid || !p.src.startsWith("data:" + mime + ";base64,")) return p.onError();
        offset = p.src.indexOf(",") + 1;
        sendNext();
      }}
      onMessage={event => {
        if (event.data === "next") sendNext();
        if (event.data === "failed") p.onError();
      }} onError={p.onError} />
  </If>;
}
