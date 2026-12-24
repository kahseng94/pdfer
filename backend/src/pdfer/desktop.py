"""Private desktop server: an OS-assigned loopback port and per-launch token.

The parent holds a pipe open on our standard input. Closing it shuts down this
server even if Electron dies. The ordinary browser CLI remains independent of
this entry point.
"""

import asyncio
import hmac
import json
import os
import socket
import sys
import threading
from pathlib import Path

import uvicorn
from starlette.responses import JSONResponse


class DesktopAccess:
    def __init__(self, app, token: str):
        self.app = app
        self.token = token.encode("ascii")

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            headers = dict(scope["headers"])
            if not hmac.compare_digest(headers.get(b"x-pdfer-token", b""), self.token):
                await JSONResponse({"detail": "Open this resource from pdfer."}, status_code=403)(scope, receive, send)
                return
            if scope["path"] == "/api/desktop/health":
                await JSONResponse({"ready": True})(scope, receive, send)
                return
        elif scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return
        await self.app(scope, receive, send)


def bundled_ocr() -> None:
    if not getattr(sys, "frozen", False):
        return
    root = Path(sys._MEIPASS)
    executable = root / "ocr" / ("tesseract.exe" if os.name == "nt" else "tesseract")
    os.environ["PDFER_TESSERACT"] = str(executable)
    os.environ["TESSDATA_PREFIX"] = str(root / "tessdata")


def private_parent_pipe() -> int:
    """Move the parent's pipe off standard input and return its new descriptor.

    A thread blocks reading this pipe for the life of the process. On Windows the C runtime keeps a descriptor
    locked while a read on it is blocked, and some native libraries inspect descriptor 0 as they load: NumPy's
    OpenBLAS does, while holding the system's DLL loader lock. Left on descriptor 0, the two deadlock the whole
    process the first time such a library is imported. Standard input becomes the null device instead, for this
    process and for every program it starts.
    """
    pipe = os.dup(0)
    null = os.open(os.devnull, os.O_RDONLY)
    try:
        os.dup2(null, 0)
    finally:
        os.close(null)
    return pipe


def main() -> None:
    token = os.environ.get("PDFER_DESKTOP_TOKEN", "")
    if len(token) < 32 or not token.isascii():
        raise SystemExit("The desktop backend must be started by the pdfer application.")
    try:
        parent = private_parent_pipe()
    except OSError:
        raise SystemExit("The desktop backend must be started by the pdfer application.") from None
    bundled_ocr()
    from pdfer.api import app

    class DesktopServer(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets)
            if self.started:
                print(json.dumps({"pdfer": "ready", "port": listener.getsockname()[1]}), flush=True)

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        config = uvicorn.Config(DesktopAccess(app, token), host="127.0.0.1", loop="asyncio", http="h11",
                                ws="none", access_log=False, log_level="warning", timeout_graceful_shutdown=3)
        server = DesktopServer(config)

        async def run():
            loop = asyncio.get_running_loop()

            def parent_closed():
                try:
                    while os.read(parent, 4096):
                        pass
                finally:
                    if not loop.is_closed():
                        loop.call_soon_threadsafe(setattr, server, "should_exit", True)

            threading.Thread(target=parent_closed, daemon=True).start()
            await server.serve(sockets=[listener])

        asyncio.run(run())


if __name__ == "__main__":
    main()
