import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Capture, mix, move, settle } from "./motion";

// Normalized coordinates of Review in the desktop workspace launcher.
const reviewX = 0.638;
const reviewY = 0.212;
export const Review = ({
  open,
  detail,
  click,
  pointer = 0,
  aim = 1,
  expand = 0,
}: {
  open: number;
  detail: number;
  click: number;
  pointer?: number;
  aim?: number;
  expand?: number;
}) => {
  const x = mix(reviewX, 0.951, expand);
  const y = mix(reviewY, 0.081, expand);
  return (
    <>
      {open < 1 && <Capture name="chat" />}
      {open > 0 && detail < 1 && (
        <Capture name="desktop" style={{ clipPath: `inset(0 0 0 ${100 * (1 - open)}%)` }} />
      )}
      {detail > 0 && (
        <Capture name="review" style={{ clipPath: `inset(0 0 0 ${100 * (1 - detail)}%)` }} />
      )}
      {click > 0 && click < 1 && (
        <div
          style={{
            position: "absolute",
            left: `${100 * x}%`,
            top: `${100 * y}%`,
            width: "6%",
            aspectRatio: 1,
            border: "2px solid white",
            opacity: 1 - click,
            borderRadius: "50%",
            transform: `translate(-50%,-50%) scale(${click})`,
          }}
        />
      )}
      {pointer > 0 && (
        <svg
          viewBox="0 0 32 36"
          width="1.9%"
          style={{
            position: "absolute",
            left: `${100 * mix(0.41, x, aim)}%`,
            top: `${100 * mix(0.68, y, aim)}%`,
            opacity: pointer,
          }}
        >
          <path
            d="M2 2L28 19 17 21 23 32 17 35 11 23 2 31Z"
            fill="white"
            stroke="#090909"
            strokeWidth="2"
          />
        </svg>
      )}
    </>
  );
};

// Keep the UI at native aspect throughout, without moving the shared sidebar.
export const Workspace = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      <Review
        open={move(f, 29, 40) - move(f, 123, 134)}
        detail={move(f, 72, 84) - move(f, 109, 120)}
        click={f < 50 ? settle(f, 28, 40) : settle(f, 71, 83)}
        pointer={settle(f, 3, 13) - move(f, 72, 80)}
        aim={move(f, 3, 26)}
        expand={move(f, 43, 67)}
      />
    </AbsoluteFill>
  );
};
