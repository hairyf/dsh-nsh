type DetailArea = {
  width: number; height: number; inner: number;
  sidebar: number; railWidth: number; desktop: boolean; open: boolean;
};

const ideal = (width: number) => Math.min(420, Math.max(360, width));
const rounded = (width: number) => ideal(Math.round(width * .3 / 4) * 4);

// As in AdaptiveScaffold, size is the full content width even when folded.
// Only the extent taken from the chat goes to zero during a collapse.
export function detailGeometry({ width, height, inner, sidebar, railWidth, desktop, open }: DetailArea) {
  if (width < 600 || height < 480) return { mode: "page", size: 0, rail: false } as const;
  const sheet = { mode: "sheet", size: 0, rail: false } as const;
  if (width < 840) return sheet;

  // DesktopFrame owns the workspace outside the chat columns. Its width
  // (including a user-folded rail) is never a consequence of the detail key.
  if (desktop) {
    const area = inner - sidebar;
    const size = Math.min(rounded(area), area - 480);
    return size < 320 ? sheet : { mode: "panel", size, rail: false } as const;
  }

  const available = Math.min(rounded(width), inner - railWidth - 400);
  if (available < 320) return sheet;
  const room = inner - sidebar - 600;
  const rail = room < ideal(width * .3 - 2);
  const size = rail ? available : Math.min(available, Math.floor(room / 4) * 4);
  return { mode: "panel", size, rail: open && rail } as const;
}
