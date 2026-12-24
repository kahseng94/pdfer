"""Serve the pdfer ASGI application inside the browser VM, without a network interface."""

import asyncio
import fcntl
import json
import os
import struct
import sys
import termios
import tty
from urllib.parse import unquote, urlsplit

HEADER_BYTES = 64 * 1024
DISK_BYTES = 1024 * 1024 * 1024
BLKFLSBUF = 0x1261


async def handle(meta, source, size, target):
    from pdfer.api import app

    parsed = urlsplit(meta["path"])
    if parsed.scheme or parsed.netloc or not parsed.path.startswith("/api/"):
        raise ValueError("Unknown API path.")
    headers = [(b"host", b"localhost")]
    for key, value in meta["headers"]:
        if key.lower() not in {"host", "origin", "sec-fetch-site"}:
            headers.append((key.lower().encode("ascii"), value.encode("latin-1")))
    scope = {
        "type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"},
        "http_version": "1.1", "scheme": "http", "method": meta["method"], "path": unquote(parsed.path),
        "raw_path": parsed.path.encode(), "root_path": "", "query_string": parsed.query.encode(),
        "server": ("localhost", 80), "client": ("127.0.0.1", 1), "headers": headers,
    }
    remaining, sent = size, 0
    delivered, reply = False, None
    target.seek(HEADER_BYTES)

    async def receive():
        nonlocal remaining, delivered
        if delivered:
            await asyncio.Event().wait()
        block = source.read(min(remaining, 65536))
        remaining -= len(block)
        delivered = not remaining
        return {"type": "http.request", "body": block, "more_body": not delivered}

    async def send(event):
        nonlocal reply, sent
        if event["type"] == "http.response.start":
            reply = {"status": event["status"], "headers": [
                (k.decode("latin-1"), v.decode("latin-1")) for k, v in event["headers"]
            ]}
        elif event["type"] == "http.response.body":
            data = event.get("body", b"")
            if sent + len(data) > DISK_BYTES - HEADER_BYTES:
                raise ValueError("The result exceeds the browser disk capacity.")
            target.write(data)
            sent += len(data)

    await app(scope, receive, send)
    if reply is None:
        raise ValueError("The tool returned no response.")
    return {**reply, "size": sent}


def run_job(source, target, request_id, flush_input=True):
    if flush_input:
        # The host has replaced the virtual disk's data since the last request.
        fcntl.ioctl(source.fileno(), BLKFLSBUF)
    source.seek(0)
    length = struct.unpack(">I", source.read(4))[0]
    if length + 4 > HEADER_BYTES:
        raise ValueError("Request metadata exceeds 64 KiB.")
    meta = json.loads(source.read(length))
    if meta["id"] != request_id or not 0 <= meta["size"] <= DISK_BYTES - HEADER_BYTES:
        raise ValueError("Invalid request identifier or body length.")
    source.seek(HEADER_BYTES)
    info = asyncio.run(handle(meta, source, meta["size"], target))
    result = json.dumps({**info, "id": request_id}).encode()
    if len(result) + 4 > HEADER_BYTES:
        raise ValueError("Response metadata exceeds 64 KiB.")
    target.seek(0)
    target.write(struct.pack(">I", len(result)) + result)
    target.flush()


def serve():
    if os.isatty(sys.stdin.fileno()):
        tty.setraw(sys.stdin.fileno(), termios.TCSANOW)
    with open("/dev/vdb", "rb", buffering=0) as source, open("/dev/vdc", "r+b", buffering=0) as target:
        print("PDFER1 READY", flush=True)
        for line in sys.stdin.buffer:
            if not line.startswith(b"PDFER1 RUN "):
                continue
            try:
                request_id = int(line.split()[-1])
                run_job(source, target, request_id)
                os.fsync(target.fileno())
                print(f"PDFER1 DONE {request_id}", flush=True)
            except Exception as error:  # noqa: BLE001 - report any failed job to the page and keep serving
                print("PDFER1 ERROR " + json.dumps(str(error)), flush=True)


if __name__ == "__main__":
    serve()
