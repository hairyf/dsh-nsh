import type { DshStore } from "../shared/app-store";

type Options = Record<string, unknown>;

function httpOptions(path: string, args: Options) {
  const { method, headers, query, body, ...fields } = args;
  const hasFields = Object.keys(fields).length > 0;
  const verb = String(method ?? (body !== undefined || hasFields ? "POST" : "GET")).toUpperCase();
  const read = verb === "GET" || verb === "HEAD";
  const params = read ? { ...fields, ...(query as Options) } : query;
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(params ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item != null)
        pairs.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(item)));
    }
  }
  if (pairs.length) path += (path.includes("?") ? "&" : "?") + pairs.join("&");
  return {
    method: verb,
    path,
    headers,
    body: body === undefined && !read && hasFields ? fields : body,
  };
}

export async function extensionRequest<T>(
  store: Pick<DshStore, "requestAsync">,
  live: () => boolean,
  action: string,
  args?: Options,
): Promise<T> {
  if (!live()) throw Error("Extension disposed");
  const http = action.startsWith("/") || action.startsWith("api/");
  const path = action.startsWith("/") ? action : "/" + action;
  const request = http
    ? store.requestAsync<{ status: number; body: T }>(
        "extensions/http",
        httpOptions(path, args ?? {}),
      )
    : store.requestAsync<T>(action, args);
  const result = await request.catch((error) => {
    if (!live()) throw Error("Extension disposed");
    throw error;
  });
  if (!live()) throw Error("Extension disposed");
  if (!http) return result as T;
  const { status, body } = result as { status: number; body: T };
  if (status < 200 || status >= 300) {
    const reason = body as { message?: unknown; error?: unknown; code?: unknown } | null;
    const message = [reason?.message, reason?.error, body].find(
      (value) => typeof value === "string" && value,
    );
    throw Object.assign(Error(String(message || "HTTP " + status)), {
      status,
      body,
      code: reason?.code,
    });
  }
  return body;
}
