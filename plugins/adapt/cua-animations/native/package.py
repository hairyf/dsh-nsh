"""Refresh the Windows fallback from a local installation of the official package.

Install @deepseek-ai/dsh-cua-animations@0.4.0-rc.1 in a scratch project, then run
node native/build.mjs --arch x64 in the installed package with the .NET SDK.
Run py package.py <package-directory> <NuGet-packages-directory> from here.
The two inputs must come from the same build.

For the pinned Windows wheel, use npm pack @deepseek-ai/dsh-cua-windows@0.3.0-rc.2
and run py package.py wheel <tgz> <NuGet-packages-directory>. Restore the matching
cua-windows/native/entry/packages.lock.json to obtain the third-party notices.
"""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def package(root: Path, nuget: Path) -> None:
    meta = json.loads((root / "package.json").read_text())
    if (meta["name"], meta["version"]) != ("@deepseek-ai/dsh-cua-animations", "0.4.0-rc.1"):
        raise ValueError("Expected @deepseek-ai/dsh-cua-animations 0.4.0-rc.1")
    folder = "native/bin/win32-x64"
    native = root / folder
    exe = "dsh-cua-animator.exe"
    manifest = json.loads((native / "dsh-cua-animator.json").read_text())
    if manifest != {"platform": "win32-x64", "sha256": hashlib.sha256((native / exe).read_bytes()).hexdigest()}:
        raise ValueError("Mismatched animator build")

    # Keep symbols, temporary paths and build intermediates out of the distribution.
    files = {f"{folder}/{path.name}": path.read_bytes() for path in native.glob("*.dll")}
    for name in [exe, exe + ".config", "dsh-cua-animator.json"]:
        files[f"{folder}/{name}"] = (native / name).read_bytes()
    with tempfile.TemporaryDirectory() as tmp:
        output = Path(tmp) / "animator.mjs"
        subprocess.run(["bun", "build", "lib/index.js", "--target=node", "--format=esm", "--outfile", output],
                       check=True, cwd=root)
        files["lib/animator.mjs"] = output.read_bytes()

    # These projects share the MIT terms. Include both distinct notices shipped by .NET.
    license_text = (root / "LICENSE").read_text(encoding="utf-8")
    credits = """@deepseek-ai/dsh-cua-animations 0.4.0-rc.1, dsh-util-values and dsh-error
https://github.com/deepseek-ai/deepseek-harness/tree/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/computer-use/cua-animations
Copyright (c) 2026 DeepSeek

@deepseek-ai/schemastery and @deepseek-ai/cosmokit
Copyright (c) 2021-present Shigma

zod
Copyright (c) 2025 Colin McDonnell

Microsoft.Bcl and System libraries
Copyright (c) Microsoft Corporation. All rights reserved.
Copyright (c) .NET Foundation and Contributors. All rights reserved.

Vortice.Windows and Vortice.Mathematics
Copyright (c) Amer Koleci and Contributors

SharpGen.Runtime and SharpGen.Runtime.COM
Copyright (c) 2010-2017 Alexandre Mutel, 2017-2018 Jeremy Koritzinsky

PolySharp
Copyright (c) 2023 Sergio Pedri

Polyfill
Copyright (c) Simon Cropp and contributors"""
    files["LICENSE.txt"] = license_text.replace("Copyright (c) 2026 DeepSeek", credits).encode()
    for package_dir in ["system.text.json/11.0.0", "microsoft.bcl.hashcode/1.1.1"]:
        notices = nuget / package_dir / "THIRD-PARTY-NOTICES.TXT"
        files["licenses/" + notices.parent.parent.name + ".txt"] = notices.read_bytes()

    write_archive("win32-x64.zip", files)


def wheel(tgz: Path, nuget: Path) -> None:
    # Pin the official npm archive as well as checking all files against its native build manifest.
    if hashlib.sha256(tgz.read_bytes()).hexdigest() != "0c4e1d3676b1525791ae664994c01075ef81a27215df8cbba37a381c3ef415f1":
        raise ValueError("Expected @deepseek-ai/dsh-cua-windows 0.3.0-rc.2")
    folder = "native/bin/win-x64/"
    with tarfile.open(tgz) as source:
        manifest = source.extractfile("package/" + folder + "cua-helper.json").read()
        files = {folder + "cua-helper.json": manifest}
        for name, digest in json.loads(manifest)["files"].items():
            data = source.extractfile("package/" + folder + name).read()
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(f"Mismatched Windows helper file: {name}")
            files[folder + name] = data
        license_text = source.extractfile("package/LICENSE").read().decode()

    credits = """@deepseek-ai/dsh-cua-windows 0.3.0-rc.2 and CuaProtocol
https://github.com/deepseek-ai/deepseek-harness/tree/7196f87a0274d73be3e5317f856286ca0487a298/packages/computer-use/cua-windows
Copyright (c) 2026 DeepSeek

Microsoft.Bcl and System libraries
Copyright (c) Microsoft Corporation. All rights reserved.

Humanizer.Core
Copyright (c) 2012 - 2026 .NET Foundation and Contributors

Json.More.Net, JsonPointer.Net and JsonSchema.Net
Copyright (c) .NET Foundation and Contributors

PolySharp
Copyright (c) 2023 Sergio Pedri

Polyfill
Copyright (c) Simon Cropp and contributors"""
    files["LICENSE.txt"] = license_text.replace("Copyright (c) 2026 DeepSeek", credits).encode()
    files["licenses/windowsapicodepack.md"] = (nuget / "windowsapicodepack/8.0.15.2/License.md").read_bytes()
    files["licenses/json-everything.txt"] = (nuget / "jsonschema.net/9.4.0/OSMFEULA.txt").read_bytes()
    for package_dir in ["system.text.json/11.0.0", "system.collections.immutable/10.0.5", "system.componentmodel.annotations/5.0.0"]:
        notices = nuget / package_dir / "THIRD-PARTY-NOTICES.TXT"
        files["licenses/" + notices.parent.parent.name + ".txt"] = notices.read_bytes()
    write_archive("win-x64-0.3.0-rc.2.zip", files)


def write_archive(output: str, files: dict[str, bytes]) -> None:
    with ZipFile(Path(__file__).with_name(output), "w") as archive:
        for name, data in sorted(files.items()):
            archive.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED, compresslevel=9)


if __name__ == "__main__":
    if sys.argv[1] == "wheel":
        wheel(Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve())
    else:
        package(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
