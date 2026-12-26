export function lanEndpoint(address: string, port: number) {
  const host = address.toLowerCase();
  return `${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${port}`;
}

export function parseDirectAddress(raw: string) {
  const text = raw.trim();
  const match = /^(?:(https?):\/\/)?(\[[\da-f:]+\]|[a-z\d.-]+)(?::(\d{1,5}))?\/?$/i.exec(text);
  if (!match || (!match[1] && text.endsWith("/"))) return null;
  const port = match[3] ? Number(match[3]) : match[1]?.toLowerCase() === "https" ? 443 : 4820;
  if (port < 1 || port > 65535) return null;
  const name = match[2].toLowerCase();
  if (!name.startsWith("[") && (name.length > 253 || name.split(".").some(label => !/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label)))) return null;
  try {
    const normalized = new URL(`http://${name}`).hostname;
    if (!name.startsWith("[") && normalized !== name) return null;
    return { host: normalized.replace(/^\[|\]$/g, ""), port };
  } catch {
    return null;
  }
}

export function matchesEndpoint(address: string, endpoint: string) {
  const parsed = parseDirectAddress(address);
  return !!parsed && lanEndpoint(parsed.host, parsed.port) === endpoint;
}
