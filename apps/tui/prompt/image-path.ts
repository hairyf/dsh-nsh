// A terminal usually reports an OS drop as a single bracketed paste. Never
// scan prose, typed commands, restored drafts or transcript text for files.
export function droppedImagePath(input: string): string | null {
  if (input.length > 4096 || /\p{Cc}/u.test(input)) return null;
  let path = input.trim();
  const quote = path[0];
  const quoted = quote === '"' || quote === "'";
  if (quoted) {
    if (!path.endsWith(quote) || path.length < 3) return null;
    path = path.slice(1, -1);
    if (path.includes(quote)) return null;
  }
  if (/^file:\/\//i.test(path)) {
    if (!/^file:\/\/\/(?![\\/])/i.test(path) || /[?#\\]/.test(path) || /%2f|%5c/i.test(path)) return null;
    try { path = decodeURIComponent(path.slice(7)).replace(/^\/([a-z]:\/)/i, "$1"); }
    catch { return null; }
  } else if (!quoted) {
    if (/^[a-z]:[\\/]/i.test(path)) {
      if (/\s|["']/.test(path)) return null;
    } else {
      if (/\s|["'`$;&|<>]/.test(path.replace(/\\[ ()'"&$]/g, ""))) return null;
      path = path.replace(/\\([ ()'"&$])/g, "$1");
    }
  }
  if (!/^(?:[a-z]:[\\/]|~?\/)(?![\\/])/i.test(path) || /\p{Cc}/u.test(path)) return null;
  return /\.(png|jpe?g|gif|webp)$/i.test(path) ? path : null;
}
