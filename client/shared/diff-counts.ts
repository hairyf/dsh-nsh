export function hasLineChanges(added: number, removed: number) {
  return added > 0 || removed > 0;
}

export function diffCounts(added: number, removed: number, gap = "  ") {
  return hasLineChanges(added, removed) ? `+${added}${gap}−${removed}` : "";
}
