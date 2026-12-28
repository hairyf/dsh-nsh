import { useCurrentFrame } from "remotion";
import { move, sans, settle } from "./motion";
import { desktopStart } from "./timeline";

export function OpeningTagline() {
  const frame = useCurrentFrame();
  const enter = settle(frame, 1, 10);
  const tagline = settle(frame, 4, 13);
  const exit = move(frame, desktopStart - 13, desktopStart - 4);

  return (
    <div
      style={{
        position: "absolute",
        top: 672,
        left: 0,
        right: 0,
        textAlign: "center",
        fontFamily: sans,
        whiteSpace: "nowrap",
        opacity: 1 - exit,
        filter: enter < 1 ? `blur(${2 * (1 - enter)}px)` : "none",
      }}
    >
      <div
        style={{
          fontSize: 54,
          fontWeight: 600,
          lineHeight: "72px",
          color: "#fafafa",
          opacity: enter,
        }}
      >
        专为办公与编程打造的 AI Agent
      </div>
      <div
        style={{
          opacity: tagline,
          marginTop: 14,
          fontSize: 44,
          fontWeight: 400,
          lineHeight: "64px",
          letterSpacing: "0.1em",
          paddingLeft: "0.1em",
          color: "#ccc",
        }}
      >
        轻装启动，流畅每一步
      </div>
    </div>
  );
}
