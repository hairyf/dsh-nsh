// Keep the WebView document under WebView2's 2 MB inline navigation limit.
const build = await Bun.build({
  entrypoints: ["./scene.jsx"],
  target: "browser",
  format: "iife",
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
if (!build.success) throw new AggregateError(build.logs, "Role cloud build failed");
const modules = [
  "@babel/runtime",
  "@react-three/drei",
  "@react-three/fiber",
  "react",
  "react-dom",
  "three",
  "three-stdlib",
  "lucide-react",
  "scheduler",
  "react-use-measure",
  "suspend-react",
  "its-fine",
  "zustand",
  "use-sync-external-store",
];
const licenses = await Promise.all(
  modules.map(
    async (name) =>
      name +
      "\n" +
      (await Bun.file(
        name === "@react-three/fiber" ? "LICENSE-fiber" : "node_modules/" + name + "/LICENSE",
      ).text()),
  ),
);
const source = (await build.outputs[0].text()) + "\n/*!\n" + licenses.join("\n") + "\n*/";
const bundle = Buffer.from(Bun.gzipSync(Buffer.from(source), { level: 9 })).toString("base64");
await Bun.write(
  "bundle.ts",
  '// Generated from scene.jsx with bun run build. Includes dependency licenses.\nexport const bundle =\n  "' +
    bundle +
    '";\n',
);
console.log(bundle.length, "base64 characters");
