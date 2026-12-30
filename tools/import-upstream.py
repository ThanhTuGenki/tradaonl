#!/usr/bin/env python3
"""One-time import of the upstream projects tradaonl is built from.

Copies the code of three upstream checkouts into this repository and renames
their branding to tradaonl. Run it once, on an empty repository:

    python3 -I tools/import-upstream.py <herdr-powertools> <herdr-over9k> <herdr-architect>

Running it again overwrites packages/, docs/ and layouts/: anything changed by
hand since then is lost. The upstream licenses are copied unchanged to LICENSES/.
"""

import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

SKIP_NAMES = {".git", ".github", "node_modules", "__pycache__", ".DS_Store", ".coderabbit.yaml",
              "CODE_OF_CONDUCT.md", "CONTRIBUTING.md", "SECURITY.md", "FUNDING.yml"}
# Files kept byte for byte: licenses and binary assets.
KEEP_AS_IS = {"LICENSE", "NOTICE", "go.sum"}

POWERTOOLS = [
    ("stefanoginella/herdr-powertools", "ThanhTuGenki/tradaonl"),
    ("herdr-powertools", "tradaonl"),
    ("Power Tools Settings", "tradaonl Settings"),
    ("PowerToolsSettings", "TradaonlSettings"),
    ("POWER TOOLS", "TRADAONL"),
    ("Power Tools", "tradaonl"),
    ("power-tools", "tradaonl"),
    ("PowerTools", "Tradaonl"),
    ("POWERTOOLS", "TRADAONL"),
    ("Powertools", "Tradaonl"),
    ("powertools", "tradaonl"),
]
OVER9K = [
    ("over9k-todos", "todos"),
    ("over9k-extensions", "extensions"),
    ("OVER9K", "TRADAONL"),
    ("Over9k", "tradaonl"),
    ("over9k", "tradaonl"),
]
ARCHITECT = [
    ("jordyvanvorselen/herdr-architect", "ThanhTuGenki/tradaonl"),
]


def rename(text, pairs):
    for old, new in pairs:
        text = text.replace(old, new)
    return text


def copy_tree(src, dst, pairs, drop=()):
    """Copy src to dst, renaming paths and text content with pairs."""
    for path in sorted(src.rglob("*")):
        rel = path.relative_to(src)
        if any(part in SKIP_NAMES for part in rel.parts):
            continue
        if any(rel.as_posix() == d or rel.as_posix().startswith(d + "/") for d in drop):
            continue
        target = dst / Path(*[rename(part, pairs) for part in rel.parts])
        if path.is_dir():
            target.mkdir(parents=True, exist_ok=True)
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        data = path.read_bytes()
        if path.name not in KEEP_AS_IS:
            try:
                data = rename(data.decode("utf-8"), pairs).encode("utf-8")
            except UnicodeDecodeError:
                pass  # binary: copied as is
        target.write_bytes(data)
        shutil.copymode(path, target)


def main():
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    pt, o9, ar = (Path(p).resolve() for p in sys.argv[1:])

    # herdr-powertools: everything but Spotify Mini and the author's project files.
    copy_tree(pt, ROOT, POWERTOOLS, drop=(
        "packages/spotify-mini", "docs/spotify-mini.md", "docs/agents/spotify-mini.md",
        "docs/screenshots/spotify-osascript.sh", "README.md", "LICENSE", "NOTICE", "CLAUDE.md",
    ))

    # Over9k: the To-do and Extensions panels (their standalone builds).
    for part, name in (("over9k-todo", "todos"), ("over9k-extensions", "extensions")):
        copy_tree(o9 / part, ROOT / "packages" / name, OVER9K)

    # Architect: the mod and its tests.
    copy_tree(ar / "mods", ROOT / "packages" / "architect" / "mods", ARCHITECT)
    copy_tree(ar / "test", ROOT / "packages" / "architect" / "test", ARCHITECT)
    for name in ("RECIPE.md", "package.json"):
        copy_tree_file(ar / name, ROOT / "packages" / "architect" / name, ARCHITECT)

    # Licenses, unchanged.
    lic = ROOT / "LICENSES"
    lic.mkdir(exist_ok=True)
    shutil.copy2(pt / "LICENSE", lic / "Apache-2.0-herdr-powertools.txt")
    shutil.copy2(pt / "NOTICE", lic / "NOTICE-herdr-powertools.txt")
    shutil.copy2(o9 / "LICENSE", lic / "MIT-herdr-over9k.txt")
    shutil.copy2(ar / "LICENSE", lic / "MIT-herdr-architect.txt")
    print("imported into", ROOT)


def copy_tree_file(src, dst, pairs):
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(rename(src.read_text(encoding="utf-8"), pairs), encoding="utf-8")


if __name__ == "__main__":
    main()
