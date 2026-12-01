"""Discover the tool groups present in this checkout."""

import importlib
import json
import pkgutil
from functools import lru_cache
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response

from . import packs
from .model import Download, FileInput, Tool

router = APIRouter(prefix="/api/developer")
MAX_INPUT = 64 * 1024 * 1024


def discover(package) -> dict[str, tuple[str, Tool]]:
    result = {}
    for entry in sorted(pkgutil.iter_modules(package.__path__), key=lambda e: e.name):
        if entry.name.startswith("_"):
            continue
        pack = importlib.import_module(f"{package.__name__}.{entry.name}")
        for tool in pack.TOOLS:
            if tool.slug in result:
                raise RuntimeError(f"Duplicate tool {tool.slug}")
            result[tool.slug] = (pack.GROUP, tool)
    return result


@lru_cache
def catalog() -> dict[str, tuple[str, Tool]]:
    return discover(packs)


@router.get("/tools")
def list_tools():
    return [tool.describe(group) for group, tool in catalog().values()]


@router.post("/{slug}")
def run_tool(
    slug: str, values: Annotated[str, Form()] = "{}", files: Annotated[list[UploadFile] | None, File()] = None
):
    if slug not in catalog():
        raise HTTPException(404, "This developer tool is unavailable.")
    _, tool = catalog()[slug]
    return execute_tool(tool, values, files)


def execute_tool(tool: Tool, values: str, files: list[UploadFile] | None, *, max_input: int = MAX_INPUT):
    if tool.run is None:
        raise HTTPException(400, "Open this tool in its workspace.")
    if len(values) > 8 * 1024 * 1024:
        raise HTTPException(413, "Use a text input smaller than 8 MiB.")
    try:
        raw = json.loads(values)
        if not isinstance(raw, dict):
            raise ValueError("Form values must be an object.")
        remaining = max_input
        uploads = []
        for item in files or ():
            data = item.file.read(remaining + 1)
            remaining -= len(data)
            if remaining < 0:
                raise HTTPException(413, f"Choose files totaling at most {max_input // (1024 * 1024)} MiB.")
            uploads.append(
                FileInput(item.filename or "input", data, item.content_type or "application/octet-stream")
            )
        answer = tool.run(tool.inputs(raw, uploads))
        headers = {"Cache-Control": "no-store"}
        if isinstance(answer, Download):
            headers["Content-Disposition"] = "attachment; filename*=UTF-8''" + quote(answer.name, safe="")
            return Response(answer.data, headers=headers, media_type=answer.media)
        return JSONResponse({"text": answer} if isinstance(answer, str) else answer, headers=headers)
    except (ValueError, TypeError, OverflowError, UnicodeError, RecursionError) as exc:
        raise HTTPException(400, str(exc) or "Invalid input.") from None
