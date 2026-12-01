"""QRコードを SVG で作る。 使い方: py tools/make_qr.py <URL> <出力.svg>"""
import sys, qrcode
url, out = sys.argv[1], sys.argv[2]
q = qrcode.QRCode(border=0, error_correction=qrcode.constants.ERROR_CORRECT_M)
q.add_data(url); q.make(fit=True)
m = q.get_matrix(); n = len(m)
d = "".join(f"M{x} {y}h1v1h-1z" for y, row in enumerate(m) for x, v in enumerate(row) if v)
open(out, "w", encoding="utf-8").write(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n} {n}" shape-rendering="crispEdges">'
    f'<path fill="currentColor" d="{d}"/></svg>')
print(out, n)
