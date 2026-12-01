"""Build the locked NumPy source for the emulated CPU's conservative instruction set."""

import hashlib
from pathlib import Path
import subprocess
import sys
import tomllib
from urllib.request import urlopen


packages = tomllib.loads(Path("/build/uv.lock").read_text())["package"]
source = next(p["sdist"] for p in packages if p["name"] == "numpy")
with urlopen(source["url"], timeout=120) as response:
    data = response.read()
if "sha256:" + hashlib.sha256(data).hexdigest() != source["hash"]:
    raise ValueError("NumPy source checksum differs from the backend lockfile.")
archive = Path("/build") / source["url"].rsplit("/", 1)[1]
archive.write_bytes(data)
subprocess.run([
    sys.executable, "-m", "pip", "wheel", "--no-deps", "--wheel-dir=/wheels",
    "-Csetup-args=-Dcpu-baseline=none", "-Csetup-args=-Dcpu-dispatch=none",
    "-Csetup-args=-Dblas=blas", "-Csetup-args=-Dlapack=lapack", "-Ccompile-args=-j2", str(archive),
], check=True)
