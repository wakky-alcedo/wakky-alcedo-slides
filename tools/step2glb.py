"""STEP → GLB 変換（スライドの3Dシーン用）。部品名を STEP から復元して GLB のノード名に入れる。

準備:  py -m pip install cascadio
使い方:
  py tools/step2glb.py 入力.step 出力.glb            # 変換して部品名の一覧を表示
  py tools/step2glb.py 入力.step 出力.glb --tol 0.2  # 粗く（軽く）する。既定 0.1 mm 相当
  py tools/step2glb.py 入力.step --list              # 変換せず部品名の一覧だけ
  py tools/step2glb.py 入力.step 出力.glb --exclude-electronics   # チップ部品・コネクタを除く
  py tools/step2glb.py 入力.step 出力.glb --exclude "正規表現"     # 部品名で除く（複数可）

Inventor からは「名前を付けて保存 → STEP（AP214 推奨）」で、アセンブリ（.iam）ごと書き出す。
ノード名は「部品名|NAUO番号」になる。deck.js の scene.groups で部品名を正規表現で指定する。
"""
import argparse, json, re, struct, pathlib, collections, sys, tempfile, os

def step_names(text):
    """NAUO の名前 → 子部品の PRODUCT 名"""
    ent = {}
    for m in re.finditer(r"#(\d+)\s*=\s*([A-Z_0-9]+)\s*\((.*?)\)\s*;", text, re.S):
        ent[m.group(1)] = (m.group(2), m.group(3))
    def refs(s): return re.findall(r"#(\d+)", s)
    def first_str(s):
        m = re.match(r"\s*'((?:[^']|'')*)'", s)
        return m.group(1).replace("''", "'") if m else ""
    def decode(s):  # STEP の \X2\....\X0\ （UTF-16）を戻す
        def x2(m):
            h = m.group(1)
            return "".join(chr(int(h[i:i + 4], 16)) for i in range(0, len(h), 4))
        return re.sub(r"\\X2\\([0-9A-Fa-f]+)\\X0\\", x2, s)
    prod_of_pd = {}
    for k, (t, a) in ent.items():
        if t.startswith("PRODUCT_DEFINITION") and t in ("PRODUCT_DEFINITION", "PRODUCT_DEFINITION_WITH_ASSOCIATED_DOCUMENTS"):
            for r in refs(a):
                if r in ent and ent[r][0].startswith("PRODUCT_DEFINITION_FORMATION"):
                    for r2 in refs(ent[r][1]):
                        if r2 in ent and ent[r2][0] == "PRODUCT":
                            prod_of_pd[k] = decode(first_str(ent[r2][1]))
    out = {}
    for k, (t, a) in ent.items():
        if t == "NEXT_ASSEMBLY_USAGE_OCCURRENCE":
            nm = first_str(a)
            rr = refs(a)
            if len(rr) >= 2 and rr[1] in prod_of_pd:
                out[nm] = prod_of_pd[rr[1]]
    return out

def rename_glb(path, names):
    b = pathlib.Path(path).read_bytes()
    magic, ver, total = struct.unpack_from("<4sII", b, 0)
    assert magic == b"glTF"
    jlen, jtype = struct.unpack_from("<II", b, 12)
    js = json.loads(b[20:20 + jlen].decode("utf-8"))
    rest = b[20 + jlen:]
    count = collections.Counter()
    for n in js.get("nodes", []):
        nm = n.get("name", "")
        base = re.sub(r"_\d+$", "", nm)
        if base in names:
            n["name"] = f"{names[base]}|{nm}"
            count[names[base]] += 1
    nj = json.dumps(js, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    nj += b" " * ((4 - len(nj) % 4) % 4)
    out = struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(nj) + len(rest)) + struct.pack("<II", len(nj), 0x4E4F534A) + nj + rest
    pathlib.Path(path).write_bytes(out)
    return count

# 細かい電子部品（KiCad のフットプリント名）
ELECTRONICS = [
    r"^[RCL]_\d{4}_", r"^LED_\d{4}_", r"^CP_Elec", r"^D_SOD", r"^D_SMA", r"^SOT-", r"^TO-\d", r"^SOIC", r"^TSSOP", r"^QFN", r"^LQFP",
    r"^PinSocket", r"^PinHeader", r"^JST_", r"^IDC-Header", r"^SW_DIP", r"^AMASS_", r"^Conn_", r"^TerminalBlock", r"^Fuse_", r"^Crystal",
]

def prune_glb(path, patterns):
    """部品名が patterns に当たるノードを消し、使われなくなったメッシュ・データも捨てて詰め直す"""
    b = pathlib.Path(path).read_bytes()
    jlen = struct.unpack_from("<I", b, 12)[0]
    js = json.loads(b[20:20 + jlen].decode("utf-8"))
    off = 20 + jlen
    blen = struct.unpack_from("<I", b, off)[0]
    bin_ = b[off + 8: off + 8 + blen]
    res = [re.compile(p, re.I) for p in patterns]
    nodes = js["nodes"]
    def part(n): return n.get("name", "").split("|")[0]
    drop = set()
    def mark(i):
        drop.add(i)
        for c in nodes[i].get("children", []): mark(c)
    for i, n in enumerate(nodes):
        if any(r.search(part(n)) for r in res): mark(i)
    removed = collections.Counter(part(nodes[i]) for i in drop if any(r.search(part(nodes[i])) for r in res))
    # 残すノードの番号を詰める
    keep = [i for i in range(len(nodes)) if i not in drop]
    nmap = {o: k for k, o in enumerate(keep)}
    newnodes = []
    for i in keep:
        n = dict(nodes[i])
        if "children" in n:
            ch = [nmap[c] for c in n["children"] if c in nmap]
            if ch: n["children"] = ch
            else: n.pop("children")
        newnodes.append(n)
    for sc in js.get("scenes", []):
        sc["nodes"] = [nmap[i] for i in sc.get("nodes", []) if i in nmap]
    js["nodes"] = newnodes
    # 使われているメッシュ → アクセサ → bufferView
    used_mesh = sorted({n["mesh"] for n in newnodes if "mesh" in n})
    mmap = {o: k for k, o in enumerate(used_mesh)}
    for n in newnodes:
        if "mesh" in n: n["mesh"] = mmap[n["mesh"]]
    meshes = [js["meshes"][i] for i in used_mesh]
    acc_used = set()
    for m in meshes:
        for pr in m["primitives"]:
            acc_used.update(pr["attributes"].values())
            if "indices" in pr: acc_used.add(pr["indices"])
    acc_used = sorted(acc_used)
    amap = {o: k for k, o in enumerate(acc_used)}
    for m in meshes:
        for pr in m["primitives"]:
            pr["attributes"] = {k: amap[v] for k, v in pr["attributes"].items()}
            if "indices" in pr: pr["indices"] = amap[pr["indices"]]
    accs = [js["accessors"][i] for i in acc_used]
    # アクセサごとに必要なバイトだけを新しい bufferView にコピー（元は大きな bufferView を共有しているため）
    CN = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
    CS = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
    newbin, newbvs = bytearray(), []
    for a in accs:
        if "bufferView" not in a: continue
        bv = js["bufferViews"][a["bufferView"]]
        elem = CN[a["type"]] * CS[a["componentType"]]
        stride = bv.get("byteStride") or elem
        start = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        if stride == elem:
            data = bin_[start: start + elem * a["count"]]
        else:
            data = b"".join(bin_[start + i * stride: start + i * stride + elem] for i in range(a["count"]))
        while len(newbin) % 4: newbin += bytes(1)
        nbv = {"buffer": 0, "byteOffset": len(newbin), "byteLength": len(data)}
        if "target" in bv: nbv["target"] = bv["target"]
        newbin += data
        a["bufferView"] = len(newbvs); a.pop("byteOffset", None)
        newbvs.append(nbv)
    while len(newbin) % 4: newbin += bytes(1)
    js["meshes"], js["accessors"], js["bufferViews"] = meshes, accs, newbvs
    js["buffers"] = [{"byteLength": len(newbin)}]
    nj = json.dumps(js, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    nj += b" " * ((4 - len(nj) % 4) % 4)
    out = struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(nj) + 8 + len(newbin)) + struct.pack("<II", len(nj), 0x4E4F534A) + nj + struct.pack("<II", len(newbin), 0x004E4942) + bytes(newbin)
    pathlib.Path(path).write_bytes(out)
    return removed

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src"); ap.add_argument("dst", nargs="?")
    ap.add_argument("--tol", type=float, default=0.1, help="面の細かさ [mm]（大きいほど軽い）")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--exclude", action="append", default=[], help="除く部品名の正規表現")
    ap.add_argument("--exclude-electronics", action="store_true", help="チップ部品・コネクタなどを除く")
    a = ap.parse_args()
    text = pathlib.Path(a.src).read_text(encoding="latin-1", errors="replace")
    names = step_names(text)
    if a.list or not a.dst:
        for k, v in collections.Counter(names.values()).most_common():
            print(f"{v:4d}  {k}")
        return
    import cascadio
    # cascadio は単位を m で出す。tol は mm 指定を m に直す
    cascadio.step_to_glb(a.src, a.dst, tol_linear=a.tol, tol_angular=0.5)
    count = rename_glb(a.dst, names)
    pats = a.exclude + (ELECTRONICS if a.exclude_electronics else [])
    if pats:
        removed = prune_glb(a.dst, pats)
        print(f"除いた部品 {sum(removed.values())} 個: " + ", ".join(sorted(removed)))
        for k in removed: count.pop(k, None)
    for k, v in count.most_common():
        print(f"{v:4d}  {k}")
    size = os.path.getsize(a.dst) / 1024 / 1024
    print(f"→ {a.dst}  {size:.1f} MB、名前を付けた部品 {sum(count.values())} 個")
    if size > 25:
        print("※ 重いので --tol を大きくするか、ねじ・電子部品などを除いてから書き出すと良い")

if __name__ == "__main__":
    main()
