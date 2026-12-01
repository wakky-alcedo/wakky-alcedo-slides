"""Cloudflare Pages に上げる公開用フォルダ dist/ を作る（README・作業メモ・tools を除く）。
使い方:  py tools/make_dist.py   →  dist/ をそのまま Pages にアップロード
"""
import pathlib, shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
SKIP_DIRS = {"tools", "firmware", "dist", ".git", ".wrangler", "node_modules"}
SKIP_FILES = {"README.md", ".gitignore", ".gitattributes", "serve.ps1", "start.bat", "start.command", "wrangler.jsonc"}

if DIST.exists():
    shutil.rmtree(DIST)
for p in ROOT.rglob("*"):
    rel = p.relative_to(ROOT)
    if rel.parts[0] in SKIP_DIRS or p.name in SKIP_FILES or p.is_dir():
        continue
    dst = DIST / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(p, dst)
# オフライン用：sw.js に版（全ファイルのハッシュ）と保存するファイルの一覧を書き込む
import hashlib, json
files = sorted(p.relative_to(DIST).as_posix() for p in DIST.rglob("*") if p.is_file() and p.name != "sw.js")
h = hashlib.sha1()
for f in files:
    h.update(f.encode()); h.update((DIST / f).read_bytes())
sw = (DIST / "sw.js").read_text(encoding="utf-8")
sw = sw.replace("const VERSION = 'dev';", f"const VERSION = '{h.hexdigest()[:12]}';", 1)
sw = sw.replace("const FILES = [];", "const FILES = " + json.dumps(files, ensure_ascii=False) + ";", 1)
(DIST / "sw.js").write_text(sw, encoding="utf-8")
n = sum(1 for _ in DIST.rglob("*") if _.is_file())
print(f"dist/ に {n} ファイル")
