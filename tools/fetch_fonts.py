"""Google Fonts をローカルに保存する（会場のネット回線に依存しないため）。
使い方:  py tools/fetch_fonts.py
出力:    shared/fonts/fonts.css と shared/fonts/*.woff2
"""
import re, pathlib, urllib.request, hashlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "shared" / "fonts"
OUT.mkdir(parents=True, exist_ok=True)
URL = ("https://fonts.googleapis.com/css2?"
       "family=Dela+Gothic+One&family=Bangers"
       "&family=M+PLUS+1p:wght@400;700;800&display=swap")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"

def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA})).read()

css = get(URL).decode()
def repl(m):
    url = m.group(1)
    name = hashlib.sha1(url.encode()).hexdigest()[:12] + ".woff2"
    p = OUT / name
    if not p.exists():
        p.write_bytes(get(url))
    return f"url({name})"
css = re.sub(r"url\((https://[^)]+)\)", repl, css)
(OUT / "fonts.css").write_text(css, encoding="utf-8")
print("saved", len(list(OUT.glob('*.woff2'))), "files")
