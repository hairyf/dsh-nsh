import { Image } from "nsh";
import { Button } from "nsh/base";
import {
  alpha,
  colors,
  dialogText,
  sectionSurface,
} from "../../../../../client/components/gallery-ui";
import type { botApi, Team } from "../../shared/api";
import type { Translate } from "../contracts";
import { icons } from "./create-assets";

export type CreationContext = {
  api: ReturnType<typeof botApi>;
  team: Team;
  t: Translate;
  refresh: () => void;
  disabled: boolean;
};
export const row = { flexDirection: "row", alignItems: "center" } as const;
export const section = () => ({
  ...sectionSurface(),
  gap: 14,
  padding: 16,
  borderRadius: 12,
});
export const label = dialogText;
export const errorStyle = () => ({ fontSize: 12, color: colors.danger });
export const reason = (failure: unknown) =>
  failure instanceof Error ? failure.message : String(failure);
export const svg = (asset: string, ink: string) =>
  "data:image/svg+xml," + encodeURIComponent(asset.replaceAll("COLOR", ink));
type Icon = { icon: keyof typeof icons; size?: number; color?: string };
export function CreateIcon(p: Icon) {
  return (
    <Image
      src={svg(icons[p.icon], p.color ?? colors.muted)}
      style={{ width: p.size ?? 16, height: p.size ?? 16 }}
    />
  );
}
export function IconButton(
  p: Icon & { id?: string; label: string; side?: number; onPress: () => void; disabled?: boolean },
) {
  return (
    <Button
      testID={p.id}
      accessibilityLabel={p.label}
      disabled={p.disabled}
      hitSlop={4}
      onPress={p.onPress}
      style={{
        width: p.side ?? 28,
        height: p.side ?? 28,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 6,
      }}
      hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}
    >
      <CreateIcon icon={p.icon} size={p.size} color={p.color} />
    </Button>
  );
}
export type CreationProps = Omit<CreationContext, "disabled"> & {
  kind: "bot" | "room";
  initialName?: string;
  sectionId?: string;
  brief?: string;
  cancel: () => void;
  back?: () => void;
  created: (id: string) => void;
  report: (e: unknown) => void;
};
