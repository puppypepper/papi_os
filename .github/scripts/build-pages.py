"""Assemble the static docs with content-addressed browser assets.

GitHub Pages caches responses for several minutes. Keeping the same JS URL
across deployments can pair new HTML with an older curriculum. Each asset's
SHA-256 becomes part of its published filename, so updated HTML always names
the matching bytes. Source HTML keeps simple paths for local development.
"""

import hashlib
import os
from pathlib import Path
import re
import shutil
import sys


root = Path(__file__).resolve().parents[2]
source = root / "docs"
output = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "_site"
output.mkdir(parents=True, exist_ok=True)
assets = (
    "roadmap.css",
    "roadmap.js",
    "roadmap-data.js",
    "roadmap-theme.js",
    "favicon.svg",
    "pr.css",
    "pr.js",
    "glossary-data.js",
    "glossary.js",
    "glossary-drawer.js",
    "glossary-drawer.css",
)
names = {}
for name in assets:
    content = (source / name).read_bytes()
    digest = hashlib.sha256(content).hexdigest()[:16]
    path = Path(name)
    names[name] = f"{path.stem}.{digest}{path.suffix}"
    (output / names[name]).write_bytes(content)
    # Older cached HTML still requests the original filenames. Keep these
    # aliases available while new HTML uses only fingerprinted asset URLs.
    shutil.copyfile(source / name, output / name)

for page in source.glob("*.html"):
    html = page.read_text(encoding="utf-8")
    for name, versioned in names.items():
        html = html.replace(f'"{name}"', f'"{versioned}"')
    revision = os.environ.get("GITHUB_SHA", "")
    if re.fullmatch(r"[0-9a-f]{40}", revision):
        # Publish only the commit id, never the environment or credentials.
        html = html.replace("</head>", f'<meta name="build-revision" content="{revision}">\n</head>')
    (output / page.name).write_text(html, encoding="utf-8")

print(f"Built {len(list(source.glob('*.html')))} pages with {len(names)} fingerprinted assets.")
