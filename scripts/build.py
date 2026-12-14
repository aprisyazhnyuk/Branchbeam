"""Bundle Branchbeam as a standalone HTML editor."""

import argparse
import base64
import json
import tempfile
from html import escape
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "src" / "web"
PYTHON = ROOT / "src" / "python"
VENDOR = ROOT / "vendor"
RUNTIME_ASSETS = {
    "atlas-runtime-loader": "pyodide.js",
    "atlas-runtime-module": "pyodide.asm.js",
    "atlas-runtime-wasm": "pyodide.asm.wasm",
    "atlas-runtime-stdlib": "python_stdlib.zip",
    "atlas-runtime-lock": "pyodide-lock.json",
}


def python_bundle() -> bytes:
    bundle = BytesIO((VENDOR / "sqlglot-30.25.0.zip").read_bytes())
    with ZipFile(bundle, "a") as archive:
        for source in sorted((PYTHON / "lineage").glob("*.py")):
            # fixed metadata makes the bundle independent of file timestamps
            entry = ZipInfo(source.relative_to(PYTHON).as_posix())
            archive.writestr(entry, source.read_bytes())
    return bundle.getvalue()


def binary_script(script_id: str, data: bytes) -> str:
    encoded = base64.b64encode(data).decode("ascii")
    return (
        f'<script type="application/octet-stream" id="{script_id}">{encoded}</script>'
    )


def build_html() -> str:
    project = json.loads((WEB / "empty-project.json").read_text(encoding="utf-8"))
    project["name"] = "Untitled project"
    project_json = json.dumps(project, ensure_ascii=False, separators=(",", ":"))
    project_json = project_json.replace("<", "\\u003c")
    payloads = [
        '<script type="application/json" id="atlas-offline-project" data-workspace-id="line-up">'
        f"{project_json}</script>",
        *(
            binary_script(script_id, (VENDOR / "pyodide" / filename).read_bytes())
            for script_id, filename in RUNTIME_ASSETS.items()
        ),
        binary_script("atlas-python", python_bundle()),
        binary_script("atlas-worker", (WEB / "worker.js").read_bytes()),
    ]
    template = WEB / "line-up.html"
    styles = (WEB / "line-up.css").read_text(encoding="utf-8")
    scripts = {
        "OFFLINE": "offline.js",
        "REVIEW": "line-up-review.js",
        "CANVAS": "line-up-canvas.js",
        "GUIDE": "line-up-example.js",
        "APP": "line-up.js",
    }
    favicon = base64.b64encode((WEB / "favicon.svg").read_bytes()).decode("ascii")
    license_text = "\n\n".join(
        (ROOT / name).read_text(encoding="utf-8").strip()
        for name in ("NOTICE", "LICENSE", "LICENSE-SQL-ATLAS.txt")
    )
    example_files = [
        {"name": name, "text": (ROOT / "examples" / name).read_text(encoding="utf-8")}
        for name in ("echo-base.sql", "echo-base-boarding.sql")
    ]
    example_json = json.dumps(example_files).replace("<", "\\u003c")
    contents = {
        "FAVICON": f'<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,{favicon}">',
        "STYLES": f"<style>\n{styles}</style>",
        "LICENSE": escape(license_text, quote=False),
        "NOTICES": escape((VENDOR / "THIRD_PARTY_NOTICES.txt").read_text(encoding="utf-8"), quote=False),
        "EXAMPLE": (
            '<script type="application/json" id="example-sql">'
            f"{example_json}</script>"
        ),
        "PAYLOADS": "\n".join(payloads),
    }
    for name, filename in scripts.items():
        source = (WEB / filename).read_text(encoding="utf-8")
        attribute = ' id="review-script"' if name == "REVIEW" else ""
        contents[name] = f"<script{attribute}>\n{source}</script>"
    html = template.read_text(encoding="utf-8")
    for name, content in contents.items():
        marker = f"<!-- ATLAS_{name} -->"
        if html.count(marker) != 1:
            raise ValueError(f"Expected one {marker} in {template}")
        html = html.replace(marker, content, 1)
    return html


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, nargs="?")
    args = parser.parse_args()
    output = args.output or ROOT / "outputs" / "Branchbeam.html"
    html = build_html()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", newline="\n", dir=output.parent, delete=False
    ) as temporary:
        temporary_path = Path(temporary.name)
        try:
            temporary.write(html)
            temporary.close()
            temporary_path.replace(output)
        finally:
            temporary_path.unlink(missing_ok=True)
    print(f"Built {output}")


if __name__ == "__main__":
    main()
