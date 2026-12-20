"""index.html と js/*.js の読み込み URL に ?v=<バージョン> を付ける（ブラウザや CDN に古いファイルを使わせないため）。

バージョンは css/style.css と js/*.js の中身（?v= の部分を除く）から計算した短いハッシュ。
中身が変わったときだけ番号が変わる。CSS・JS を編集したら、コミット前にこれを実行する:

    python3 scripts/set_asset_version.py
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JS = sorted((ROOT / "js").glob("*.js"))
CSS = ROOT / "css" / "style.css"
HTML = ROOT / "index.html"

VERSION_RE = re.compile(r"\?v=[0-9a-f]+")
IMPORT_RE = re.compile(r'(from\s+"\./[\w-]+\.js)(\?v=[0-9a-f]+)?(")')


def content_hash() -> str:
    h = hashlib.sha256()
    for path in [CSS, *JS]:
        h.update(path.name.encode())
        h.update(VERSION_RE.sub("", path.read_text(encoding="utf-8")).encode())
    return h.hexdigest()[:8]


def main() -> None:
    v = content_hash()
    for path in JS:
        text = path.read_text(encoding="utf-8")
        new = IMPORT_RE.sub(lambda m: f"{m.group(1)}?v={v}{m.group(3)}", text)
        if new != text:
            path.write_text(new, encoding="utf-8")
    html = HTML.read_text(encoding="utf-8")
    html = re.sub(r'href="\./css/style\.css(\?v=[0-9a-f]+)?"', f'href="./css/style.css?v={v}"', html)
    html = re.sub(r'src="\./js/main\.js(\?v=[0-9a-f]+)?"', f'src="./js/main.js?v={v}"', html)
    HTML.write_text(html, encoding="utf-8")
    print(f"asset version: {v}")


if __name__ == "__main__":
    main()
