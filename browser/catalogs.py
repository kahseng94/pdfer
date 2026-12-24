"""Export the current checkout's public catalog definitions and bundled fonts."""
import json
import shutil
import sys
from pathlib import Path

from pdfer import fonts
from pdfer.api import font_list
from pdfer.catalog.routes import list_tools as catalog_tools
from pdfer.developer.routes import list_tools as developer_tools

if __name__ == "__main__":
    dest = Path(sys.argv[1])
    for name, data in [("catalog", catalog_tools()), ("developer", developer_tools()), ("fonts", font_list())]:
        (dest / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    folder = dest / "fonts"
    folder.mkdir(exist_ok=True)
    for name, value in fonts.fonts().items():
        shutil.copyfile(value.path, folder / name)
