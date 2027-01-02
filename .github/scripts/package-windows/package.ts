import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative } from "node:path";
import { assertPE, copyRuntime } from "./runtime.ts";
import { windowsVersions } from "./version.ts";

const { version, installerVersion } = windowsVersions(process.env.APP_VERSION);
const { APP_ARCH: arch, APP_FLAVOR: flavor, RUNNER_TEMP, SystemRoot } = process.env;
assert(
  process.platform === "win32" && (arch === "x64" || arch === "arm64") && arch === process.arch,
  `Expected native Windows ${arch}`,
);
assert(
  flavor === "standard" || (flavor === "offline" && arch === "x64"),
  "Expected standard or offline (x64 only)",
);
assert(RUNNER_TEMP && SystemRoot, "Missing RUNNER_TEMP or SystemRoot");

const templates = join(import.meta.dirname, "../../actions/package-windows");
const temp = mkdtempSync(join(RUNNER_TEMP, "dsh-"));
const out = join(temp, "out");
const app = join(out, "dsh-nsh");
const msi = join(temp, `DSH.NSH_${version}.${arch}.msi`);
const exe = join(temp, `DSH.NSH_${version}.${flavor === "offline" ? "Offline" : arch}.exe`);
const wixTools = {
  wix: "f30ef0c74e2a986126539c5780be93ac24e8136eaf723b1937b26272703ae173",
  "wixtoolset.bal.wixext": "22422b50a925477e33c2b5f78d2965a9a09c6622d17ba5aa5365b20ec662b7c8",
  "wixtoolset.ui.wixext": "5ef2c707614b9f70b6bbadd2d4abcb4124efee215e9b16bfbc80113079a604c7",
  "wixtoolset.util.wixext": "dda1cc1b4d3b2305b1246f167c6af6fcded5000be84b3bbff3dda4f442bf4740",
};

async function sha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function wix(...args: string[]) {
  const cli = join(temp, "wix/tools/net6.0/any/wix.dll");
  execFileSync("dotnet", ["--roll-forward", "Major", cli, ...args], { stdio: "inherit" });
}

function files(root: string): string[] {
  return readdirSync(root, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

type Contents = {
  platform: string;
  version: string;
  bundleVersion: string;
  files: { id: string; parts: string[] }[];
};

// Windows Installer exposes the target platform via COM summary property 7.
// Use the OS XML reader to project WiX's directory tree, not a regex parser.
function readContents(xml: string): Contents {
  const query = `
    $ErrorActionPreference = 'Stop'
    $db = (New-Object -ComObject WindowsInstaller.Installer).OpenDatabase($env:MSI_PATH, 0)
    $doc = [xml](Get-Content -LiteralPath $env:WXS_PATH -Raw)
    $manifest = [xml](Get-Content -LiteralPath (Join-Path $env:BA_PATH 'manifest.xml') -Raw)
    $theme = [xml](Get-Content -LiteralPath (Join-Path $env:BA_PATH 'thm.xml') -Raw)
    if (!$manifest.SelectSingleNode('//*[local-name()="MsiProperty" and @Id="INSTALLFOLDER" and @Value="[InstallFolder]"]')) { throw 'Burn does not forward the selected path to MSI' }
    if (!$theme.SelectSingleNode('//*[local-name()="BrowseDirectoryAction" and @VariableName="InstallFolder"]')) { throw 'Missing EXE folder picker' }
    if (!$doc.SelectSingleNode('//*[local-name()="Property" and @Id="WIXUI_INSTALLDIR" and @Value="INSTALLFOLDER"]')) { throw 'Missing MSI folder picker' }
    $files = @($doc.GetElementsByTagName('File') | ForEach-Object {
      @{id=$_.Id; parts=@($_.SelectNodes('ancestor::*[local-name()="Directory"]/@Name').Value) + $_.Name}
    })
    $bundle = (Get-Item -LiteralPath $env:BUNDLE_PATH).VersionInfo.ProductVersion
    @{platform=$db.SummaryInformation(0).Property(7); version=$doc.Wix.Package.Version; bundleVersion=$bundle; files=$files} | ConvertTo-Json -Depth 5 -Compress`;
  return JSON.parse(
    execFileSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", query], {
      env: {
        ...process.env,
        MSI_PATH: msi,
        WXS_PATH: xml,
        BUNDLE_PATH: exe,
        BA_PATH: join(temp, "ba"),
      },
      encoding: "utf8",
      maxBuffer: 16 << 20,
    }),
  );
}

async function verifyInstallers(target: string) {
  // Check Burn's attached MSI and its embedded cabinets without running setup.
  assertPE(target, exe);
  const chain = join(temp, "chain");
  wix("burn", "extract", exe, "-o", chain, "-oba", join(temp, "ba"));
  const attached = files(chain);
  assert.equal(attached.length, 1, "Expected one embedded MSI");
  assert.equal(await sha256(attached[0]), await sha256(msi), "Incorrect embedded MSI");

  const xml = join(temp, "contents.wxs");
  const unpacked = join(temp, "unpacked");
  wix("msi", "decompile", msi, "-x", unpacked, "-o", xml);
  const contents = readContents(xml);
  assert.equal(contents.platform.split(";")[0].toLowerCase(), target, "Incorrect MSI platform");
  assert.equal(contents.version, installerVersion, "Incorrect MSI version");
  assert.equal(contents.bundleVersion, installerVersion, "Incorrect Burn bundle version");
  const expected = new Set(files(app).map((path) => relative(app, path)));
  for (const {
    id,
    parts: [root, ...parts],
  } of contents.files) {
    assert.equal(root, "DSH NSH", "Incorrect installation directory");
    const path = join(...parts);
    assert(expected.delete(path), `Unexpected MSI path: ${path}`);
    assert.equal(
      await sha256(join(unpacked, "File", id)),
      await sha256(join(app, path)),
      `Incorrect MSI payload: ${path}`,
    );
  }
  assert.equal(expected.size, 0, "Missing files in MSI payload");
}

try {
  // NSH builds the native Rust runner, including resources supplied by the offline action.
  execFileSync(
    "nsh",
    [
      "package",
      ".",
      "--target",
      "windows",
      "--app-version",
      version,
      "--icon",
      "assets/icon.png",
      "--out",
      out,
    ],
    { stdio: "inherit" },
  );
  copyRuntime(arch, join(app, "dsh-nsh.exe"));
  const info = JSON.parse(readFileSync(join(app, "nsh/app.json"), "utf8"));
  assert.equal(info.id, "dev.dshnsh.app");
  assert.equal(info.version, version);
  assert(statSync(join(app, "nsh/bundle.nshc")).size, "Empty NSH bundle");

  for (const [id, digest] of Object.entries(wixTools)) {
    const url = `https://api.nuget.org/v3-flatcontainer/${id}/5.0.2/${id}.5.0.2.nupkg`;
    const archive = join(temp, `${id}.zip`);
    execFileSync("curl.exe", ["-fsSL", "--retry", "3", "-o", archive, url], { stdio: "inherit" });
    assert.equal(await sha256(archive), digest, `Wrong SHA256 for ${id}`);
    const dir = join(temp, id);
    mkdirSync(dir);
    execFileSync(join(SystemRoot, "System32/tar.exe"), ["-xf", archive, "-C", dir], {
      stdio: "inherit",
    });
  }
  const bal = join(
    temp,
    "wixtoolset.bal.wixext/wixext5/WixToolset.BootstrapperApplications.wixext.dll",
  );
  const options = [
    "-arch",
    arch,
    "-d",
    `Version=${installerVersion}`,
    "-d",
    `App=${app}`,
    "-pdbtype",
    "none",
  ];
  const ui = join(temp, "wixtoolset.ui.wixext/wixext5/WixToolset.UI.wixext.dll");
  const util = join(temp, "wixtoolset.util.wixext/wixext5/WixToolset.Util.wixext.dll");
  const license = join(temp, "license.rtf");
  const text = readFileSync("LICENSE", "utf8")
    .replace(/[\\{}]/g, "\\$&")
    .replace(/\r?\n/g, "\\par\n");
  writeFileSync(license, `{\\rtf1\\ansi ${text}}`);
  wix(
    "build",
    join(templates, "app.wxs"),
    ...options,
    "-ext",
    ui,
    "-d",
    `License=${license}`,
    "-o",
    msi,
  );
  wix(
    "build",
    join(templates, "setup.wxs"),
    ...options,
    "-ext",
    bal,
    "-ext",
    util,
    "-d",
    `Msi=${msi}`,
    "-o",
    exe,
  );
  await verifyInstallers(arch);

  const release = "dist/release";
  mkdirSync(release, { recursive: true });
  assert.equal(readdirSync(release).length, 0, "Expected an empty dist/release directory");
  copyFileSync(exe, join(release, basename(exe)));
  if (flavor === "standard") {
    copyFileSync(msi, join(release, basename(msi)));
    // Archive after copying the app-local VC++ runtime, with NSH's single root directory.
    mkdirSync("dist/updates", { recursive: true });
    const archive = `dsh-nsh-${version}-windows-${arch === "arm64" ? "aarch64" : "x86_64"}.zip`;
    execFileSync(
      join(SystemRoot, "System32/tar.exe"),
      ["-acf", join("dist/updates", archive), "-C", out, basename(app)],
      { stdio: "inherit" },
    );
  }
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}
