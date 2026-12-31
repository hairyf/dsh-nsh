// Adapted from DS Bot a6b1ddc panel-tabs.js (Apache-2.0).
export const workerKey = (id: string) => (id ? "@worker:" + id : "@workers");
export const workerId = (key: string) =>
  key === "@workers" ? "" : key.startsWith("@worker:") ? key.slice(8) : undefined;

export function arrangeTabs<T extends { key: string }>(tabs: T[], order: string[]) {
  const index = new Map(order.map((key, i) => [key, i]));
  return [...tabs].sort(
    (a, b) => (index.get(a.key) ?? order.length) - (index.get(b.key) ?? order.length),
  );
}

export function moveTab(keys: string[], key: string, target: string) {
  const from = keys.indexOf(key),
    to = keys.indexOf(target);
  if (from < 0 || to < 0 || from === to) return keys;
  const next = [...keys];
  next.splice(from, 1);
  next.splice(to, 0, key);
  return next;
}

export function afterClose(keys: string[], trail: string[], key: string) {
  const index = keys.indexOf(key);
  return (
    trail.findLast((id) => id !== key && keys.includes(id)) ??
    keys[index + 1] ??
    keys[index - 1] ??
    ""
  );
}
