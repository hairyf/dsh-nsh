import { Image, signal, Text, View, type JSX } from "nsh";
import { colors } from "../../../components/gallery-ui/index";
import { assets, models, providers } from "./brand-assets";

function modelIcon(model: string) {
  const id = model.toLowerCase();
  return models.find(([patterns]) => patterns.some(pattern => pattern.test(id)))?.[1];
}

export function ProviderIcon(p: { id: string; name: string; size?: number; logo?: string; model?: string; fallback?: (size: number) => JSX.Element }) {
  const failed = signal("");
  const size = () => p.size ?? (p.model ? 20 : 24);
  const custom = () => p.logo?.trim() || "";
  const key = () => (p.model && modelIcon(p.model)) || (Object.hasOwn(providers, p.id) ? providers[p.id] : "");
  const src = () => {
    if (custom() && custom() !== failed()) return custom();
    const asset = assets[key()];
    if (!asset) return "";
    return asset.startsWith("<svg")
      ? "data:image/svg+xml," + encodeURIComponent(asset.replaceAll("currentColor", colors.text))
      : asset;
  };
  return (
    <View
      style={{
        width: size(),
        height: size(),
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {src() ? (
        <Image
          src={src()}
          onError={() => failed.set(custom())}
          style={{
            width: size(),
            height: size(),
            objectFit: src().startsWith("data:image/svg+xml") ? "contain" : "cover",
            borderRadius: src().startsWith("data:image/svg+xml") ? 0 : 6,
          }}
        />
      ) : p.fallback ? (
        p.fallback(size())
      ) : (
        <View
          style={{
            width: size(),
            height: size(),
            borderRadius: 6,
            backgroundColor: colors.inset,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: "600", color: colors.muted }}>
            {(p.id || p.name).slice(0, 2).toUpperCase()}
          </Text>
        </View>
      )}
    </View>
  );
}
