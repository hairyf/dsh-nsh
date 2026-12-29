import { bundle } from "./bundle";

type Payload = {
  tags: { tag: string; count: number }[];
  theme: {
    colorText: string;
    colorInfo: string;
    colorPrimary: string;
    colorBgContainer: string;
    colorBgLayout: string;
  };
  paused?: boolean;
};

export function roleCloudHtml(payload: Payload) {
  const data = JSON.stringify(payload).replaceAll("<", "\\u003c");
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'">
<style>html,body,main{margin:0;width:100%;height:100%;overflow:hidden}main{position:relative}#user{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);pointer-events:none}</style>
</head><body><main></main><script>
window.payload=${data};
document.body.style.backgroundColor=window.payload.theme.colorBgContainer;
const failed=()=>window.nsh?.postMessage('failed');
window.addEventListener('error',failed);
window.addEventListener('unhandledrejection',failed);
window.addEventListener('message',({data})=>{
  if(data!=='pause' && data!=='resume')return;
  window.payload.paused=data==='pause';
  window.dispatchEvent(new Event('pausechange'));
});
(async()=>{
  const raw=Uint8Array.from(atob("${bundle}"),c=>c.charCodeAt(0));
  const stream=new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
  const js=new Blob([await new Response(stream).blob()],{type:'text/javascript'});
  const script=document.createElement('script');
  script.src=URL.createObjectURL(js);
  script.onload=()=>URL.revokeObjectURL(script.src);
  script.onerror=failed;
  document.head.appendChild(script);
})().catch(failed);
</script></body></html>`;
}
