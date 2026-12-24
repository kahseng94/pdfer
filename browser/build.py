"""Build the static pdfer frontend and the isolated, demand-paged browser document engine."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.request import urlopen

from ramdisk import prepare

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / "browser"
PIN = "b7c549b5e6f4c376f76483a03e983214421434ad"
UPSTREAM = f"https://raw.githubusercontent.com/ktock/qemu-wasm-demo-images/{PIN}/alpine-x86_64"
HASHES = {
    "load-initramfs.data": "84fd4d99c66dc78302428ea381c14252aad2c604fc16021d19c7dd12679fc09c",
    "load-kernel.data": "dd239e40daf62dfb34e1bedb281ee66a98ae9664935d0471c026726629a52c25",
    "load-rom.data": "15de099e1363ceb13a31b9d11836337bab974f9460836449330b20c0534d06c9",
    "out.js": "dab94140dc2ea847181ba47ae4cbd759728e551d8fd9ba9de409711ed25eddcc",
    "qemu-system-x86_64.wasm": "f53107a35029d676aa551cd00d042f4f65af39a89bf72464494321fafdf54191",
    "qemu-system-x86_64.worker.js": "8efab02a9cb5ee63ced22e9853bce74cbb895d15a5fb3d5139fef855c50f62ea",
}
CHUNK = 2 * 1024 * 1024


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def assets(cache, engine):
    cache.mkdir(parents=True, exist_ok=True)
    for name, expected in HASHES.items():
        file = cache / name
        if not file.exists() or digest(file) != expected:
            with tempfile.NamedTemporaryFile(dir=cache, delete=False) as download:
                partial = Path(download.name)
                try:
                    with urlopen(f"{UPSTREAM}/{name}", timeout=120) as response:
                        shutil.copyfileobj(response, download)
                    download.flush()
                    if digest(partial) != expected:
                        raise ValueError(f"Checksum mismatch for {name} at upstream commit {PIN}.")
                    partial.replace(file)
                finally:
                    partial.unlink(missing_ok=True)
        if name == "load-initramfs.data":
            prepare(file, engine / name)
        else:
            shutil.copyfile(file, engine / name)


def guest_disk(work):
    guest = "pdfer-browser-guest:local"
    helper = "pdfer-browser-disk-tools:local"
    subprocess.run(["docker", "build", "--platform", "linux/amd64", "-f", str(HERE / "Dockerfile"), "-t", guest, str(ROOT)], check=True)
    subprocess.run(["docker", "build", "-f", str(HERE / "disk-tools.Dockerfile"), "-t", helper, str(HERE / "disk-tools")], check=True)
    container = subprocess.check_output(["docker", "create", "--platform", "linux/amd64", guest], text=True).strip()
    try:
        with subprocess.Popen(["docker", "export", container], stdout=subprocess.PIPE) as export:
            cmd = ["docker", "run", "--rm", "-i", "-v", str(work) + ":/out", helper, "/make-disk"]
            subprocess.run(cmd, stdin=export.stdout, check=True)
            export.stdout.close()
            if export.wait():
                raise RuntimeError("Could not export the browser guest.")
    finally:
        subprocess.run(["docker", "rm", container], check=True)
    return work / "pdfer.qcow2"


def verify_capabilities(image):
    with (HERE / "capabilities.py").open("rb") as script:
        result = subprocess.run(["docker", "run", "--rm", "--platform", "linux/amd64", "-i",
                                 "--entrypoint", "/app/.venv/bin/python", image, "-"],
                                stdin=script, stdout=subprocess.PIPE, check=True)
    return json.loads(result.stdout)


def page_disk(file, engine):
    folder = engine / "disk"
    folder.mkdir()
    hasher = hashlib.sha256()
    parts = []
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(CHUNK), b""):
            name = hashlib.sha256(chunk).hexdigest()
            (folder / f"{name}.bin").write_bytes(chunk)
            parts.append(name)
            hasher.update(chunk)
    index = {"size": file.stat().st_size, "chunkSize": CHUNK, "sha256": hasher.hexdigest(), "parts": parts}
    (engine / "disk.json").write_text(json.dumps(index) + "\n")
    return index["sha256"]


def catalogs(out, python):
    code = HERE / "catalogs.py"
    cmd = [python] if python else ["uv", "run", "--frozen", "--project", str(ROOT / "backend"), "python"]
    env = {**os.environ, "PYTHONPATH": str(ROOT / "backend/src")}
    subprocess.run([*cmd, str(code), str(out)], env=env, check=True, cwd=ROOT)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--asset-cache", type=Path, default=HERE / ".cache")
    parser.add_argument("--disk", type=Path, help="Reuse a previously built guest disk with matching application code.")
    parser.add_argument("--verify-guest-image", help="Verify Office and OCR in the matching Docker image when reusing a guest disk.")
    parser.add_argument("--python", help="Python environment with this checkout's locked backend dependencies.")
    args = parser.parse_args()
    out = ROOT / "frontend/dist-browser"
    frontend = ROOT / "frontend"
    subprocess.run(["node", "node_modules/typescript/bin/tsc", "-p", "tsconfig.app.json", "--noEmit"], check=True, cwd=frontend)
    subprocess.run(["node", "node_modules/vite/bin/vite.js", "build", "--mode", "browser", "--base", "./", "--outDir", "dist-browser"], check=True, cwd=frontend)
    engine = out / "engine"
    engine.mkdir()
    assets(args.asset_cache.resolve(), engine)
    with tempfile.TemporaryDirectory(prefix="pdfer-browser-") as temp:
        disk = args.disk.resolve() if args.disk else guest_disk(Path(temp))
        disk_hash = page_disk(disk, engine)
    shutil.copyfile(HERE / "static/engine-worker.js", engine / "engine-worker.js")
    image = args.verify_guest_image if args.disk else "pdfer-browser-guest:local"
    capabilities = verify_capabilities(image) if image else {}
    (out / "capabilities.json").write_text(json.dumps(capabilities) + "\n")
    catalogs(out, args.python)
    version = hashlib.sha256(disk_hash.encode())
    for f in sorted(out.rglob("*")):
        if f.is_file() and (engine / "disk") not in f.parents:
            version.update(str(f.relative_to(out)).encode()); version.update(digest(f).encode())
    sw = (HERE / "static/browser-sw.js").read_text().replace("BUILD_HASH", version.hexdigest()[:16])
    (out / "browser-sw.js").write_text(sw)
    (out / "_headers").write_text("/*\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: credentialless\n  X-Content-Type-Options: nosniff\n")
    print(f"Static browser files are ready in {out}.")


if __name__ == "__main__":
    main()
