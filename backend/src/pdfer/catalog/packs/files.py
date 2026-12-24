"""Local archive, folder and file inspection. Archive members are never written to disk."""

from __future__ import annotations

import codecs
import hashlib
import io
import json
import mimetypes
import re
import stat
import string
import struct
import unicodedata
import zipfile
import zlib
from collections import defaultdict
from pathlib import PurePosixPath

from pdfer.developer.model import Download, Tool, choice, field_spec as field, table, upload

GROUP = "Files"
MAX_ENTRIES = 15000
MAX_EXPANDED = 128 * 1024 * 1024
BATCH = [upload("Choose files", multiple=True), field("folder", "Or choose a folder", "directory")]
ARCHIVE = upload("ZIP archive", accept=".zip,application/zip")


def safe_path(name):
    """Accept portable relative archive paths, including multiple folder levels."""
    path = name.replace(chr(92), "/")
    if not path or path.startswith("/") or re.match(r"^[A-Za-z]:", path):
        raise ValueError(f"Unsafe relative path: {name!r}.")
    parts = []
    for part in path.split("/"):
        if part in ("", "."):
            continue
        if part == ".." or any(ord(c) < 32 or ord(c) == 127 for c in part):
            raise ValueError(f"Unsafe relative path: {name!r}.")
        # Preserve the contents of legal Unix filenames that cannot be created
        # on Windows. Any resulting collisions are resolved by unique_paths.
        part = re.sub(r'[<>:"|?*]', "_", part).rstrip(" .") or "_"
        if re.fullmatch(r"(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?", part, re.IGNORECASE):
            part = "_" + part
        parts.append(part)
    if not parts:
        raise ValueError("This archive entry has no relative filename.")
    return "/".join(parts)


def path_key(value):
    return unicodedata.normalize("NFC", value).casefold()


def unique_paths(names):
    names = [safe_path(n) for n in names]
    folders = {}
    for path in names:
        parent = ""
        for part in path.split("/")[:-1]:
            folder = "/".join(filter(None, (parent, part)))
            parent = folders.setdefault(path_key(folder), folder)
    used = set(folders)
    result = []
    for path in names:
        original = PurePosixPath(path)
        parent = folders.get(path_key(str(original.parent)), "")
        stem, ext = original.stem, original.suffix
        candidate = "/".join(filter(None, (parent, original.name)))
        i = 1
        while path_key(candidate) in used:
            i += 1
            candidate = "/".join(filter(None, (parent, f"{stem} ({i}){ext}")))
        used.add(path_key(candidate))
        result.append(candidate)
    return result


def zip_bytes(entries, compress=True):
    buf = io.BytesIO()
    with zipfile.ZipFile(
        buf, "w", compression=zipfile.ZIP_DEFLATED if compress else zipfile.ZIP_STORED
    ) as target:
        for name, data in entries:
            target.writestr(name, data)
    return buf.getvalue()


def require_files(v):
    if not v.files:
        raise ValueError("Choose files or a folder first.")
    if len(v.files) > MAX_ENTRIES:
        raise ValueError(f"Use at most {MAX_ENTRIES:,} entries at once.")
    return v.files


def zip_create(v):
    files = require_files(v)
    paths = unique_paths(f.name for f in files)
    return Download(
        "files.zip",
        zip_bytes(zip(paths, (f.content for f in files)), v.text("storage") != "Store"),
        "application/zip",
    )


def entry_type(info):
    try:
        safe_path(info.orig_filename)
    except ValueError:
        return "Unsafe path"
    mode = (info.external_attr >> 16) & 0xFFFF
    if stat.S_ISLNK(mode):
        return "Symbolic link"
    if info.is_dir():
        return "Folder"
    if info.create_system == 3 and stat.S_IFMT(mode) not in (0, stat.S_IFREG):
        return "Special file"
    return "File"


def inspect_directory_size(data):
    """Bound central-directory parsing before ZipFile allocates a ZipInfo per entry."""
    end = data.rfind(b"PK\x05\x06", max(0, len(data) - 65557))
    while end >= 0:
        if end + 22 <= len(data) and end + 22 + int.from_bytes(data[end + 20 : end + 22], "little") == len(
            data
        ):
            break
        end = data.rfind(b"PK\x05\x06", max(0, len(data) - 65557), end)
    if end < 0:
        raise ValueError("A complete ZIP directory was not found.")
    count = int.from_bytes(data[end + 10 : end + 12], "little")
    size = int.from_bytes(data[end + 12 : end + 16], "little")
    central_end = end
    if end >= 20 and data[end - 20 : end - 16] == b"PK\x06\x07":
        central_end = data.rfind(b"PK\x06\x06", max(0, end - 1024 * 1024), end - 20)
        if central_end < 0 or central_end + 56 > end - 20:
            raise ValueError("The ZIP64 directory is incomplete.")
        count = int.from_bytes(data[central_end + 32 : central_end + 40], "little")
        size = int.from_bytes(data[central_end + 40 : central_end + 48], "little")
    if count > MAX_ENTRIES or size > 24 * 1024 * 1024:
        raise ValueError("The ZIP directory exceeds 15,000 entries or 24 MiB.")
    offset = central_end - size
    if offset < 0:
        raise ValueError("The ZIP directory is incomplete.")
    seen = 0
    while offset + 46 <= central_end and data[offset : offset + 4] == b"PK\x01\x02":
        seen += 1
        if seen > MAX_ENTRIES:
            raise ValueError("The ZIP directory exceeds 15,000 entries.")
        offset += 46 + sum(struct.unpack_from("<HHH", data, offset + 28))


def archive(v, inspect=False):
    source = v.file()
    try:
        inspect_directory_size(source.content)
        with zipfile.ZipFile(io.BytesIO(source.content)) as z:
            infos = z.infolist()
            if len(infos) > MAX_ENTRIES:
                raise ValueError(f"This archive has more than {MAX_ENTRIES:,} members.")
            kinds = [entry_type(i) for i in infos]
            total = sum(i.file_size for i, kind in zip(infos, kinds) if kind == "File")
            if inspect or v.text("operation") == "Browse":
                return {
                    "text": f"{len(infos)} entries · {total:,} uncompressed file bytes",
                    **table(
                        ["ID", "Path", "Type", "Bytes", "Compressed", "CRC-32", "Encrypted"],
                        [
                            (
                                n,
                                i.orig_filename,
                                kinds[n],
                                i.file_size,
                                i.compress_size,
                                f"{i.CRC:08x}",
                                "Yes" if i.flag_bits & 1 else "No",
                            )
                            for n, i in enumerate(infos)
                        ],
                    ),
                }
            if v.text("operation") == "Extract all":
                ids = [i for i, kind in enumerate(kinds) if kind == "File"]
            else:
                raw = v.text("selection").strip()
                if not raw:
                    raise ValueError("Select one or more file entries first.")
                try:
                    ids = list(dict.fromkeys(int(k) for k in re.split(r"[\s,]+", raw)))
                except ValueError:
                    raise ValueError("Selection must contain numeric entry IDs.") from None
                if any(i < 0 or i >= len(infos) or kinds[i] != "File" for i in ids):
                    raise ValueError("Select regular files with safe relative paths.")
            if not ids:
                raise ValueError("This archive contains no extractable files.")
            if sum(infos[i].file_size for i in ids) > MAX_EXPANDED:
                raise ValueError("Select files totaling at most 128 MiB after extraction.")
            password = v.text("password").encode() or None
            names = unique_paths(infos[i].orig_filename for i in ids)
            remaining = MAX_EXPANDED

            def read(index):
                nonlocal remaining
                info = infos[index]
                with z.open(info, pwd=password) as member:
                    content = member.read(min(info.file_size, remaining) + 1)
                if len(content) != info.file_size or len(content) > remaining:
                    raise ValueError("An archive member exceeds its declared or allowed size.")
                remaining -= len(content)
                return content

            if len(ids) == 1:
                name = PurePosixPath(names[0]).name
                return Download(
                    name, read(ids[0]), mimetypes.guess_type(name)[0] or "application/octet-stream"
                )
            return Download(
                "extracted-files.zip",
                zip_bytes((name, read(index)) for name, index in zip(names, ids)),
                "application/zip",
            )
    except (zipfile.BadZipFile, NotImplementedError, RuntimeError, OSError, EOFError, zlib.error) as exc:
        raise ValueError(f"Cannot read this ZIP archive: {exc}") from exc


MAGIC = [
    (b"\x89PNG\r\n\x1a\n", "PNG image", "image/png"),
    (b"\xff\xd8\xff", "JPEG image", "image/jpeg"),
    (b"GIF87a", "GIF image", "image/gif"),
    (b"GIF89a", "GIF image", "image/gif"),
    (b"II*\0", "TIFF image", "image/tiff"),
    (b"MM\0*", "TIFF image", "image/tiff"),
    (b"BM", "Windows bitmap", "image/bmp"),
    (b"\0\0\x01\0", "Windows icon", "image/x-icon"),
    (b"%PDF-", "PDF document", "application/pdf"),
    (b"SQLite format 3\0", "SQLite database", "application/vnd.sqlite3"),
    (b"\x1f\x8b\x08", "gzip archive", "application/gzip"),
    (b"BZh", "bzip2 archive", "application/x-bzip2"),
    (b"\xfd7zXZ\0", "XZ archive", "application/x-xz"),
    (b"7z\xbc\xaf\x27\x1c", "7-Zip archive", "application/x-7z-compressed"),
    (b"Rar!\x1a\x07", "RAR archive", "application/vnd.rar"),
    (b"fLaC", "FLAC audio", "audio/flac"),
    (b"ID3", "MP3 audio", "audio/mpeg"),
    (b"OggS", "Ogg container", "application/ogg"),
    (b"\x1a\x45\xdf\xa3", "Matroska container", "video/x-matroska"),
    (b"wOFF", "WOFF font", "font/woff"),
    (b"wOF2", "WOFF2 font", "font/woff2"),
    (b"OTTO", "OpenType font", "font/otf"),
    (b"\0\x01\0\0", "TrueType font", "font/ttf"),
    (b"\0asm", "WebAssembly module", "application/wasm"),
    (b"\x7fELF", "ELF binary", "application/x-elf"),
    (b"MZ", "DOS/Windows binary", "application/x-msdownload"),
    (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", "OLE compound document", "application/x-ole-storage"),
]
ZIP_TYPES = [
    (
        "word/document.xml",
        "Word document",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    (
        "xl/workbook.xml",
        "Excel workbook",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
    (
        "ppt/presentation.xml",
        "PowerPoint deck",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ),
    ("AndroidManifest.xml", "Android package", "application/vnd.android.package-archive"),
    ("META-INF/MANIFEST.MF", "Java archive", "application/java-archive"),
]


def signature(data):
    head = data[:8192]
    if head.startswith((b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")):
        try:
            inspect_directory_size(data)
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                if len(z.infolist()) <= MAX_ENTRIES:
                    for name, label, mime in ZIP_TYPES:
                        if name in z.NameToInfo:
                            return label, mime, "ZIP contents"
                    if "mimetype" in z.NameToInfo and z.getinfo("mimetype").file_size <= 150:
                        kind = z.read("mimetype")
                        if kind == b"application/epub+zip":
                            return "EPUB book", kind.decode(), "ZIP contents"
                        if kind.startswith(b"application/vnd.oasis.opendocument."):
                            return "OpenDocument", kind.decode("ascii", "replace"), "ZIP contents"
        except (
            zipfile.BadZipFile,
            RuntimeError,
            NotImplementedError,
            EOFError,
            OSError,
            ValueError,
            zlib.error,
        ):
            pass
        return "ZIP archive", "application/zip", "Signature"
    if head[:4] == b"RIFF" and head[8:12] in (b"WEBP", b"WAVE", b"AVI "):
        label, mime = {
            b"WEBP": ("WebP image", "image/webp"),
            b"WAVE": ("WAV audio", "audio/wav"),
            b"AVI ": ("AVI video", "video/x-msvideo"),
        }[head[8:12]]
        return label, mime, "Container signature"
    if head[4:8] == b"ftyp":
        brand = head[8:12]
        if brand in (b"avif", b"avis"):
            return "AVIF image", "image/avif", "Container signature"
        if brand in (b"heic", b"heix", b"hevc", b"mif1", b"msf1"):
            return "HEIF image", "image/heif", "Container signature"
        if brand == b"qt  ":
            return "QuickTime movie", "video/quicktime", "Container signature"
        if brand in (b"M4A ", b"M4B "):
            return "MPEG-4 audio", "audio/mp4", "Container signature"
        return "MPEG-4 container", "video/mp4", "Container signature"
    if head.startswith(b"OggS"):
        for marker, label, mime in [
            (b"OpusHead", "Opus audio", "audio/ogg"),
            (b"\x01vorbis", "Vorbis audio", "audio/ogg"),
            (b"theora", "Theora video", "video/ogg"),
        ]:
            if marker in head:
                return label, mime, "Container signature"
    if head.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in head[:128]:
        return "WebM container", "video/webm", "Container signature"
    if head[257:262] == b"ustar":
        return "tar archive", "application/x-tar", "Signature"
    for marker, label, mime in MAGIC:
        if head.startswith(marker):
            return label, mime, "Signature"
    if not head:
        return "Empty file", "application/octet-stream", "Empty"
    try:
        if head.startswith((b"\xff\xfe", b"\xfe\xff")):
            codecs.getincrementaldecoder("utf-16")(errors="strict").decode(head, final=len(head) == len(data))
            return "UTF-16 text", "text/plain", "Unicode byte-order mark"
        text = (
            codecs.getincrementaldecoder("utf-8-sig")(errors="strict")
            .decode(head, final=len(head) == len(data))
            .lstrip()
        )
        if re.match(r"(?:<\?xml[^>]*>\s*)?(?:<!--.*?-->\s*)*<svg(?:\s|>)", text, re.IGNORECASE | re.DOTALL):
            return "SVG image", "image/svg+xml", "Text structure"
        if re.match(r"(?:<!doctype\s+html\b|<html[\s>])", text, re.IGNORECASE):
            return "HTML document", "text/html", "Text structure"
        if text.startswith("<?xml"):
            return "XML document", "application/xml", "Text structure"
        if len(data) <= 1_000_000 and text[:1] in ("[", "{"):
            try:
                json.loads(data)
                return "JSON document", "application/json", "Parsed content"
            except (ValueError, RecursionError):
                pass
        if not any(ord(c) < 32 and c not in "\r\n\t\f" for c in text):
            return "UTF-8 text", "text/plain", "Text structure"
    except UnicodeDecodeError:
        pass
    return "Unknown binary", "application/octet-stream", "Unrecognized"


def detect(v):
    rows = []
    for file in require_files(v):
        label, mime, basis = signature(file.content)
        rows.append([file.name, label, mime, basis, file.content[:16].hex(" ")])
    return table(["File", "Detected type", "MIME type", "Evidence", "First bytes"], rows)


def analyze(v, overview=False):
    files = require_files(v)
    paths = [safe_path(f.name) for f in files]
    sizes = [len(f.content) for f in files]
    total = sum(sizes)
    dirs = {str(p) for n in paths for p in PurePosixPath(n).parents if str(p) != "."}
    rows = []
    if overview or v.text("group") != "Individual files":
        groups = defaultdict(lambda: [0, 0])
        for path, file, size in zip(paths, files, sizes):
            if overview:
                key = signature(file.content)[1]
            elif v.text("group") == "Containing folder":
                key = str(PurePosixPath(path).parent)
            else:
                key = PurePosixPath(path).suffix.lower() or "(no extension)"
            groups[key][0] += 1
            groups[key][1] += size
        for label, (count, size) in sorted(groups.items(), key=lambda e: (-e[1][1], e[0])):
            rows.append([label, count, size, f"{size * 100 / total:.1f}%" if total else "0%"])
        cols = ["Detected file type" if overview else v.text("group"), "Files", "Bytes", "Share"]
    else:
        rows = [
            [path, size, f"{size * 100 / total:.1f}%" if total else "0%"]
            for path, size in sorted(zip(paths, sizes), key=lambda e: (-e[1], e[0]))
        ]
        cols = ["File", "Bytes", "Share"]
    return {"text": f"{len(files):,} files · {len(dirs):,} folders · {total:,} bytes", **table(cols, rows)}


def rename(v):
    files = require_files(v)
    pattern = v.text("pattern")
    try:
        parsed = list(string.Formatter().parse(pattern))
    except ValueError as exc:
        raise ValueError("Use a valid rename pattern.") from exc
    for _, key, fmt, conversion in parsed:
        if key is not None and (key not in ("name", "ext", "n") or fmt or conversion):
            raise ValueError("Use {name}, {ext} and {n} in the filename pattern.")
    start = v.number("start", 0, 999999999, integer=True)
    width = v.number("digits", 1, 12, integer=True)
    wanted = []
    for i, file in enumerate(files):
        path = PurePosixPath(safe_path(file.name))
        stem = path.stem
        if v.text("find"):
            stem = stem.replace(v.text("find"), v.text("replace"))
        stem = {"Keep": str, "Lowercase": str.lower, "Uppercase": str.upper, "Title case": str.title}[
            v.text("case")
        ](stem)
        name = pattern.format(name=stem, ext=path.suffix, n=str(start + i).zfill(width))
        if "/" in name or "\\" in name:
            raise ValueError("The rename pattern must produce a filename, not a path.")
        wanted.append(str(path.parent / name) if v.text("folders") == "Keep folders" else name)
    outputs = unique_paths(wanted)
    if v.text("action") == "Preview":
        return table(["Source", "Output"], [(f.name, n) for f, n in zip(files, outputs)])
    return Download(
        "renamed-files.zip", zip_bytes((n, f.content) for n, f in zip(outputs, files)), "application/zip"
    )


def duplicates(v):
    files = require_files(v)
    groups = defaultdict(list)
    for f in files:
        groups[len(f.content)].append(f)
    results = []
    wasted = 0
    group = 0
    for size, same_size in sorted(groups.items(), reverse=True):
        if len(same_size) < 2:
            continue
        hashes = defaultdict(list)
        for f in same_size:
            hashes[hashlib.sha256(f.content).hexdigest()].append(f.name)
        for digest, names in hashes.items():
            if len(names) < 2:
                continue
            group += 1
            wasted += (len(names) - 1) * size
            results.extend([group, n, size, digest] for n in names)
    return {
        "text": f"{group} duplicate groups · {wasted:,} duplicate bytes",
        **table(["Group", "File", "Bytes", "SHA-256"], results),
    }


TOOLS = [
    Tool(
        "zip-tool",
        "ZIP Extractor",
        archive,
        [
            ARCHIVE,
            choice("operation", "Action", ["Browse", "Extract selection", "Extract all"]),
            field("selection", "Entry IDs"),
            field("password", "Archive password (optional)", "password"),
        ],
        "Open archive",
    ),
    Tool(
        "zip-create",
        "ZIP Creator",
        zip_create,
        [*BATCH, choice("storage", "Compression", ["Deflate", "Store"])],
        "Create ZIP",
    ),
    Tool(
        "file-type-detector",
        "File Type Detector",
        detect,
        [upload("Files to identify", multiple=True)],
        "Detect by content",
    ),
    Tool(
        "file-size-analyzer",
        "File Size Analyzer",
        analyze,
        [*BATCH, choice("group", "Group by", ["Individual files", "Containing folder", "Extension"])],
        "Analyze sizes",
    ),
    Tool(
        "batch-rename",
        "Batch Rename",
        rename,
        [
            *BATCH,
            field(
                "pattern",
                "Filename pattern",
                default="{name}-{n}{ext}",
                hint="Use {name} for the base name, {ext} for the extension including its dot, and {n} for the sequence.",
            ),
            field("start", "First number", "number", 1),
            field("digits", "Minimum digits", "number", 3),
            field("find", "Find in base name"),
            field("replace", "Replace with"),
            choice("case", "Letter case", ["Keep", "Lowercase", "Uppercase", "Title case"]),
            choice("folders", "Folders", ["Keep folders", "Flatten"]),
            choice("action", "Output", ["Preview", "Download ZIP"]),
        ],
        "Apply pattern",
    ),
    Tool("duplicate-files", "Duplicate File Finder", duplicates, BATCH, "Find duplicates"),
    Tool("folder-inspector", "Folder Overview", lambda v: analyze(v, True), BATCH, "Inspect folder"),
    Tool("zip-browser", "Archive Browser", lambda v: archive(v, True), [ARCHIVE], "Browse ZIP"),
]
