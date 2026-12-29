/**
 * Adapted from LobeHub RoleTagCloud / TagCloudCanvas and retainActiveConnections
 * at f2310f2d, Copyright (c) 2024/06/17 - current LobeHub LLC.
 * LobeHub Community License, see LICENSE. Uses spring-driven Bézier links, local typefaces, an outline user
 * icon, pausable rendering and disposal of the transient Three.js resources.
 */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Billboard } from "@react-three/drei/core/Billboard.js";
import { OrbitControls } from "@react-three/drei/core/OrbitControls.js";
import { Canvas, useFrame } from "@react-three/fiber";
import { User } from "lucide-react";
import * as THREE from "three";

const { tags } = window.payload;
// Native tokens may be #rrggbbaa or modern CSS colors. Let the browser
// resolve them before passing opaque sRGB values to Three's color parser.
const swatch = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
function srgb(css) {
  swatch.clearRect(0, 0, 1, 1);
  swatch.fillStyle = css;
  swatch.fillRect(0, 0, 1, 1);
  const [r, g, b] = swatch.getImageData(0, 0, 1, 1).data;
  return "#" + [r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("");
}
const theme = Object.fromEntries(
  Object.entries(window.payload.theme).map(([name, css]) => [name, srgb(css)]),
);
const textColor = new THREE.Color(theme.colorText);
const infoColor = new THREE.Color(theme.colorInfo);

// Drei Text's default Unicode fallback requests fonts from the network.
// Rasterize each label once with the device's own fonts, including CJK.
function labelTexture(text) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const font = "600 64px system-ui, sans-serif";
  ctx.font = font;
  ctx.letterSpacing = "-3.2px";
  canvas.width = Math.min(4096, Math.ceil(ctx.measureText(text).width) + 8);
  canvas.height = 80;
  ctx.font = font;
  ctx.letterSpacing = "-3.2px";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = new THREE.Color(1, 1, 1).getStyle();
  ctx.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width - 8);
  return new THREE.CanvasTexture(canvas);
}
const Word = memo(function Word({ position, text, size }) {
  const texture = useMemo(() => labelTexture(text), [text]);
  useEffect(() => () => texture.dispose(), [texture]);
  const material = useRef();
  const hover = useRef(false);
  useFrame(() => {
    if (material.current) material.current.color.lerp(hover.current ? infoColor : textColor, 0.1);
  });
  const scale = (size * 0.6) / 64;
  const label = useRef();
  useFrame(() => label.current.position.copy(position));
  return (
    <Billboard ref={label}>
      <mesh>
        <circleGeometry args={[0.32, 24]} />
        <meshBasicMaterial color={textColor} transparent opacity={0.8} toneMapped={false} />
      </mesh>
      <mesh
        position={[0, (texture.image.height * scale) / 2 + 0.48, 0]}
        onPointerOver={(event) => {
          event.stopPropagation();
          hover.current = true;
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          hover.current = false;
          document.body.style.cursor = "auto";
        }}
      >
        <planeGeometry args={[texture.image.width * scale, texture.image.height * scale]} />
        <meshBasicMaterial
          ref={material}
          map={texture}
          color={textColor}
          transparent
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
    </Billboard>
  );
});

const Connection = memo(function Connection({ edge }) {
  const { start, end, birth, duration } = edge;
  const particles = useRef([]);
  const phase = useMemo(() => Math.random() * Math.PI * 2, []);
  const offsets = useMemo(() => Array.from({ length: 3 }, () => Math.random() * Math.PI * 2), []);
  const { line, curve, velocity, target } = useMemo(() => {
    const curve = new THREE.CubicBezierCurve3(
      start,
      start.clone().lerp(end, 0.32),
      start.clone().lerp(end, 0.68),
      end,
    );
    const geometry = new THREE.BufferGeometry().setFromPoints(curve.getPoints(24));
    const line = new THREE.Line(
      geometry,
      new THREE.LineBasicMaterial({ color: textColor, transparent: true, depthWrite: false }),
    );
    line.frustumCulled = false;
    return {
      line,
      curve,
      velocity: [new THREE.Vector3(), new THREE.Vector3()],
      target: new THREE.Vector3(),
    };
  }, [start, end]);
  useEffect(
    () => () => {
      line.geometry.dispose();
      line.material.dispose();
    },
    [line],
  );
  useFrame(({ clock }) => {
    const time = clock.getElapsedTime();
    const life = THREE.MathUtils.clamp((time - birth) / duration, 0, 1);
    const fade = Math.min(1, life / 0.15, (1 - life) / 0.15);
    line.material.opacity = (Math.sin(time * 1.5 + phase) * 0.035 + 0.17) * fade;
    // Two damped springs move the control points independently of the ends.
    const slack = Math.min(3.75, start.distanceTo(end) * 0.165);
    for (let i = 0; i < 2; i++) {
      const point = i ? curve.v2 : curve.v1;
      const wave = 0.75 * Math.sin(time * 1.25 + phase - i * 0.85);
      target.lerpVectors(start, end, i ? 0.68 : 0.32);
      target.y -= slack * (0.68 + wave * 0.36);
      target.x += slack * (Math.sin(phase) * 0.55 + wave * 0.42);
      target.z += slack * Math.cos(time + phase - i * 0.85) * 0.45;
      velocity[i].multiplyScalar(0.84).addScaledVector(target.sub(point), 0.042);
      point.add(velocity[i]);
    }
    const positions = line.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      curve.getPoint(i / (positions.count - 1), target);
      positions.setXYZ(i, target.x, target.y, target.z);
    }
    positions.needsUpdate = true;
    particles.current.forEach((mesh, i) => {
      if (!mesh) return;
      const progress = ((time * (0.5 + i * 0.1) + offsets[i]) % (Math.PI * 2)) / (Math.PI * 2);
      curve.getPoint(progress, mesh.position);
      mesh.scale.setScalar((Math.sin(time * 3 + offsets[i]) * 0.5 + 1) * 0.3);
      mesh.material.opacity = Math.sin(progress * Math.PI) * 0.58 * fade;
    });
  });
  return (
    <group>
      <primitive object={line} />
      {offsets.map((offset, i) => (
        <mesh
          key={offset}
          ref={(mesh) => {
            particles.current[i] = mesh;
          }}
        >
          <sphereGeometry args={[0.15, 8, 8]} />
          <meshBasicMaterial transparent color={infoColor} opacity={0.8} />
        </mesh>
      ))}
    </group>
  );
});

function roleWords() {
  const counts = tags.map((tag) => tag.count);
  const min = Math.min(...counts);
  const range = Math.max(...counts) - min || 1;
  const spherical = new THREE.Spherical();
  return tags.map(({ tag, count }, i) => {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / tags.length);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const position = new THREE.Vector3().setFromSpherical(spherical.set(20, phi, theta));
    return {
      position,
      anchor: position.clone(),
      size: 1.5 + ((count - min) / range) * 2.5,
      text: tag,
    };
  });
}
const words = roleWords();
const connectionCount = Math.min(Math.floor(words.length * 0.8), 40);
// Nearby pairs on the sphere create short arcs. An undirected pair can only
// appear once, and endpoints with fewer links are used first.
const nearby = words.flatMap(({ anchor }, a) =>
  words
    .map(({ anchor: other }, b) => ({ a, b, distance: anchor.distanceToSquared(other) }))
    .filter((pair) => pair.a !== pair.b)
    .sort((p, q) => p.distance - q.distance)
    .slice(0, 3)
    .filter((pair) => pair.a < pair.b),
);
function connect(active, birth) {
  const degree = Array(words.length).fill(0);
  const used = new Set();
  for (const { pair } of active) {
    degree[pair.a]++;
    degree[pair.b]++;
    used.add(pair);
  }
  let best,
    score = Infinity;
  for (const pair of nearby) {
    if (used.has(pair)) continue;
    const value = degree[pair.a] + degree[pair.b] + Math.random();
    if (value < score) {
      best = pair;
      score = value;
    }
  }
  if (!best) return active;
  return [
    ...active,
    {
      id: best.a + "-" + best.b,
      pair: best,
      start: words[best.a].position,
      end: words[best.b].position,
      birth,
      duration: 2 + Math.random() * 6,
    },
  ];
}
function Cloud() {
  const group = useRef();
  const [connections, setConnections] = useState(() => {
    let active = [];
    for (let i = 0; i < connectionCount; i++) active = connect(active, -Math.random() * 2);
    return active;
  });
  const lastCheck = useRef(0);
  useFrame(({ clock }) => {
    if (window.payload.paused) return;
    const time = clock.getElapsedTime();
    if (time - lastCheck.current > 0.1) {
      lastCheck.current = time;
      setConnections((previous) => {
        const active = previous.filter((edge) => time - edge.birth < edge.duration);
        if (active.length < connectionCount && Math.random() < 0.3) return connect(active, time);
        return active.length === previous.length ? previous : active;
      });
    }
    words.forEach(({ position, anchor }, index) => {
      const phase = index * 2.4;
      position.x = anchor.x + Math.sin(time * 0.9 + phase) * 0.58;
      position.y = anchor.y + Math.cos(time * 0.8 + phase) * 0.64;
      position.z = anchor.z + Math.sin(time * 0.55 - phase) * 0.48;
    });
    group.current.rotation.y += 0.001;
    group.current.rotation.x += 0.0005;
  });
  return (
    <group ref={group} rotation={[0.3, 0.5, 0.1]}>
      {connections.map((edge) => (
        <Connection key={edge.id} edge={edge} />
      ))}
      {words.map((word, index) => (
        <Word key={index} {...word} />
      ))}
    </group>
  );
}
function Scene() {
  const [paused, setPaused] = useState(!!window.payload.paused);
  useEffect(() => {
    const update = () => setPaused(window.payload.paused);
    window.addEventListener("pausechange", update);
    update();
    return () => window.removeEventListener("pausechange", update);
  }, []);
  return (
    <>
      <Canvas
        camera={{ fov: 75, position: [0, 0, 39] }}
        dpr={[1, 2]}
        frameloop={paused ? "demand" : "always"}
        onCreated={() => window.nsh?.postMessage("ready")}
      >
        <color args={[theme.colorBgContainer]} attach="background" />
        <fog args={[theme.colorBgLayout, 0, 80]} attach="fog" />
        <ambientLight intensity={0.5} />
        <pointLight intensity={1} position={[10, 10, 10]} />
        <Cloud />
        <OrbitControls
          enableDamping
          autoRotate={false}
          dampingFactor={0.05}
          enablePan={false}
          maxDistance={50}
          minDistance={20}
          rotateSpeed={0.5}
        />
      </Canvas>
      <User id="user" size={40} color={theme.colorText} />
    </>
  );
}
createRoot(document.querySelector("main")).render(<Scene />);
