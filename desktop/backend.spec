# Build on each target OS/architecture. Native dependencies are never cross-built.
import os
import subprocess
import sys
from pathlib import Path
from PyInstaller.utils.hooks import collect_data_files, collect_submodules, copy_metadata

root = Path(SPECPATH).parent
sys.path.insert(0, str(root / "desktop"))
from collect_licenses import license_files
tesseract = Path(os.environ["PDFER_BUILD_TESSERACT"])
tessdata = Path(os.environ["PDFER_BUILD_TESSDATA"])
datas = collect_data_files("pdfer", includes=["fonts/*", "catalog/packs/*.txt", "catalog/packs/**/*.txt", "catalog/packs/**/*.json"])
for package in ("cron_descriptor", "tzdata"):
    datas += collect_data_files(package)
for name in ("eng.traineddata", "osd.traineddata"):
    datas.append((str(tessdata / name), "tessdata"))
if (tessdata / "pdf.ttf").is_file():
    # Tesseract 4 loads this glyphless font at runtime when producing PDF text.
    datas.append((str(tessdata / "pdf.ttf"), "tessdata"))
for name in ("configs", "tessconfigs"):
    if (tessdata / name).is_dir():
        datas.append((str(tessdata / name), "tessdata/" + name))
for package in ("pikepdf", "Pillow", "pi_heif", "fonttools", "img2pdf", "openpyxl", "et_xmlfile", "pdfplumber", "pdfminer.six", "fastapi", "uvicorn"):
    datas += copy_metadata(package)
# pdfplumber renders pages with pypdfium2 only for its debugging images, imported lazily; table finding never
# needs it, so it stays excluded below.
# HEIC photos need libheif with its HEVC decoder, which pi-heif's wheels carry themselves and PyInstaller's binary
# analysis follows from the _pi_heif extension: pi_heif/.dylibs on macOS, DLLs beside the .pyd on Windows, and the
# pi_heif.libs folder on its RPATH on Linux. The package's licence notices come along with its metadata.
binaries = [(str(tesseract), "ocr")]
if os.name == "nt":
    binaries += [(str(path), "ocr") for path in tesseract.parent.glob("*.dll")]

# Keep the FFmpeg executable in the location used by the platform-specific wheel.
import imageio_ffmpeg
ffmpeg_dir = Path(imageio_ffmpeg.__file__).parent / 'binaries'
ffmpeg_binary = next(file for file in ffmpeg_dir.glob('ffmpeg-*') if file.is_file())
binaries.append((str(ffmpeg_binary), "imageio_ffmpeg/binaries"))
media_notice = root / "desktop/build/ffmpeg-build.txt"
media_notice.parent.mkdir(parents=True, exist_ok=True)
media_notice.write_bytes(subprocess.check_output([str(ffmpeg_binary), "-version"]) +
                        subprocess.check_output([str(ffmpeg_binary), "-hide_banner", "-L"]))
datas.append((str(media_notice), "licenses/native/ffmpeg"))
datas.extend((str(notice), "licenses/native/ffmpeg") for notice in (root / "desktop/licenses/ffmpeg").glob("COPYING.*"))
datas += collect_data_files("imageio_ffmpeg", includes=["binaries/*.txt", "binaries/*LICENSE*", "binaries/*.md"])
datas += collect_data_files("reportlab", includes=["fonts/*"])
a = Analysis([str(root / "desktop/backend_entry.py")], pathex=[str(root / "backend/src")],
             binaries=binaries, datas=datas,
             hiddenimports=["uvicorn.logging", "uvicorn.loops.asyncio", "uvicorn.protocols.http.h11_impl",
                            "uvicorn.lifespan.on"] + collect_submodules("pdfer.developer.packs") + collect_submodules("pdfer.catalog.packs") + collect_submodules("ua_parser_builtins"),
             excludes=["pytest", "pypdfium2", "tkinter"], noarchive=False)
a.datas += [(str(Path(destination) / Path(source).name), source, "DATA") for source, destination in license_files(a.binaries)]
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="pdfer-backend", console=True,
          debug=False, strip=False, upx=False)
coll = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name="pdfer-backend")
