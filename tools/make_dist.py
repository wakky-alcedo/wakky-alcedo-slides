"""Cloudflare Pages に上げる公開用フォルダ dist/ を作る（README・作業メモ・tools を除く）。
使い方:  py tools/make_dist.py   →  dist/ をそのまま Pages にアップロード
"""
import pathlib, shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
SKIP_DIRS = {"tools", "firmware", "dist", ".git", ".wrangler", "node_modules"}
SKIP_FILES = {"README.md", ".gitignore"}

if DIST.exists():
    shutil.rmtree(DIST)
for p in ROOT.rglob("*"):
    rel = p.relative_to(ROOT)
    if rel.parts[0] in SKIP_DIRS or p.name in SKIP_FILES or p.is_dir():
        continue
    dst = DIST / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(p, dst)
n = sum(1 for _ in DIST.rglob("*") if _.is_file())
print(f"dist/ に {n} ファイル")
