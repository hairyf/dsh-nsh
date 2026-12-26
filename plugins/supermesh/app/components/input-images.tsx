/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/components/input-images.tsx */
import { Text, View } from "nsh";
import type { GetApiSupermeshTicketidResponse } from "../apis/index.type";
import { colors, SupermeshImage } from "./primitives";

export function InputImages(props: { images: GetApiSupermeshTicketidResponse["media"] }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
      <Each of={props.images} key={m => m.id}>
        {media => (
          <View style={{ width: 148, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: "hidden" }}>
            <SupermeshImage url={media().url} caption={media().caption || media().name} height={96} style={{ borderWidth: 0, borderRadius: 0 }} />
            <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 8, paddingVertical: 4 }}>
              <Text style={{ fontSize: 11, color: colors.muted, numberOfLines: 1 }}>{media().caption || media().name}</Text>
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}
