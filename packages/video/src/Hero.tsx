import { AbsoluteFill, Img, staticFile, useVideoConfig } from "remotion";
import { Particles } from "./Particles";

export const Hero = () => {
  const { width, height } = useVideoConfig();
  const unit = Math.min(width / 1440, height / 400);
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <Particles flowing />
      <AbsoluteFill
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 13 * unit,
        }}
      >
        <Img src={staticFile("icon.svg")} width={90 * unit} height={90 * unit} />
        <span
          style={{
            fontFamily: "Arial, sans-serif",
            fontSize: 72 * unit,
            letterSpacing: "-0.045em",
            fontWeight: 700,
            lineHeight: 1,
            color: "#fff",
          }}
        >
          DSH NSH
        </span>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
