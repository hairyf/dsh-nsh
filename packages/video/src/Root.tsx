import { Composition } from "remotion";
import { Film } from "./Film";
import { durationInFrames, fps } from "./timeline";
import { Hero } from "./Hero";
import { Workspace } from "./Workspace";

export const Root = () => (
  <>
    <Composition
      id="Film"
      component={Film}
      width={1920}
      height={1080}
      fps={fps}
      durationInFrames={durationInFrames}
    />
    <Composition
      id="Hero"
      component={Hero}
      width={1440}
      height={400}
      fps={20}
      durationInFrames={200}
    />
    <Composition
      id="Workspace"
      component={Workspace}
      width={1280}
      height={800}
      fps={18}
      durationInFrames={144}
    />
  </>
);
