from functools import lru_cache
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from pdfer.developer.model import Tool
from pdfer.developer.routes import discover, execute_tool

from . import packs

router = APIRouter(prefix="/api/catalog")


@lru_cache
def catalog() -> dict[str, tuple[str, Tool]]:
    return discover(packs)


@router.get("/tools")
def list_tools():
    return [tool.describe(group) for group, tool in catalog().values()]


@router.post("/{slug}")
def run_catalog_tool(
    slug: str, values: Annotated[str, Form()] = "{}", files: Annotated[list[UploadFile] | None, File()] = None
):
    item = catalog().get(slug)
    if item is None:
        raise HTTPException(404, "This tool is unavailable.")
    group, tool = item
    limit = 256 * 1024 * 1024 if group in {"Media", "Files"} else 64 * 1024 * 1024
    return execute_tool(tool, values, files, max_input=limit)
