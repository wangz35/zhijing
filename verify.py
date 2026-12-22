"""Validate distribution layout without access to the learning key."""
import base64
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent / "site"
FILES = {"index.html", "style.css", "mark.svg", "ridge.svg", "vault.js", "worker.js", "workspace.json"}


def verify(root=ROOT):
    primary = {p.name for p in root.iterdir() if p.name != "vendor"}
    if primary != FILES or any(p.is_symlink() for p in root.rglob("*")):
        raise ValueError("Unexpected files or links in distribution")
    record = json.loads((root / "workspace.json").read_text(encoding="utf-8"))
    if set(record) != {"version", "iv", "salt", "box"} or record["version"] != 1:
        raise ValueError("Expected a sealed version 1 package")
    for field, size in (("iv", 12), ("salt", 16), ("box", None)):
        raw = base64.b64decode(record[field], validate=True)
        if (size is not None and len(raw) != size) or (size is None and len(raw) < 16):
            raise ValueError("Invalid encrypted package")
    index = (root / "index.html").read_text(encoding="utf-8")
    if 'id="unlock"' not in index or 'type="password"' not in index:
        raise ValueError("Missing unlock form")
    for url in re.findall(r'(?:src|href)="([^"]+)"', index):
        if url.startswith("/") or ".." in url or not (root / url.split("?")[0]).is_file():
            raise ValueError("Missing or non-relative page resource")
    for name in ("py/pyodide.asm.wasm", "ts/typescript.js", "ace/ace.js"):
        if not (root / "vendor" / name).is_file():
            raise ValueError("Missing runtime")
    print("Verified sealed package format and relative assets.")


if __name__ == "__main__":
    verify()
