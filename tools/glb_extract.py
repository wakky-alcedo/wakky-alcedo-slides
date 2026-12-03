"""GLB から一部の部品だけを抜き出して、小さい GLB を作る（位置はそのまま）。

使い方:
  py tools/glb_extract.py 入力.glb 出力.glb --root "ルート名" --under "1_loading-and-muzzle:1" --keep "正規表現" [--keep ...]
    --under: この名前（| の後ろのインスタンス名）のノードの中だけを探す
    --keep : 残す部品（ノード名「部品名|インスタンス名」）の正規表現。どれかに当たれば残す
    --root : 出力のいちばん上のノード名（deck.js の groups で「この GLB の部品」と見分けるのに使う）

例（枠5 ツインモータの前の、シングルホイールの射出部分）:
  py tools/step2glb.py ShootingRobot_singlewheel.stp single-full.glb --exclude-electronics
  py tools/glb_extract.py single-full.glb media/robot-single.glb --root "single|single:1" --under "1_loading-and-muzzle:1" ^
     --keep "^1000KV" --keep "^Ar27_GT-(2|3|13|15|16|17|19|20)_" --keep "^SFL68[56]ZZ" --keep "^Spacer_M3D6L60_1" ^
     --align media/robot.glb
"""
import argparse, json, re, struct
import numpy as np


def read_glb(path):
    b = open(path, 'rb').read()
    jlen = struct.unpack_from('<I', b, 12)[0]
    js = json.loads(b[20:20 + jlen].decode('utf-8'))
    off = 20 + jlen
    blen = struct.unpack_from('<I', b, off)[0]
    return js, b[off + 8: off + 8 + blen]


def local_matrix(n):
    if 'matrix' in n:
        return np.array(n['matrix'], dtype=float).reshape(4, 4).T
    t = np.array(n.get('translation', [0, 0, 0]), dtype=float)
    x, y, z, w = n.get('rotation', [0, 0, 0, 1])
    r = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    s = np.array(n.get('scale', [1, 1, 1]), dtype=float)
    m = np.eye(4); m[:3, :3] = r * s; m[:3, 3] = t
    return m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src'); ap.add_argument('dst')
    ap.add_argument('--root', required=True)
    ap.add_argument('--under', required=True)
    ap.add_argument('--keep', action='append', required=True)
    ap.add_argument('--align', help='この GLB の同じ名前の --under ノードの位置に合わせる（別の版の CAD を重ねるとき）')
    a = ap.parse_args()
    js, binbuf = read_glb(a.src)
    nodes = js['nodes']
    parent = {}
    for i, n in enumerate(nodes):
        for c in n.get('children', []): parent[c] = i

    def world(i):
        m = local_matrix(nodes[i])
        while i in parent:
            i = parent[i]; m = local_matrix(nodes[i]) @ m
        return m

    under = [i for i, n in enumerate(nodes) if n.get('name', '').split('|')[-1] == a.under]
    assert under, f'{a.under} が見つかりません'
    pats = [re.compile(p) for p in a.keep]
    picked = [c for c in nodes[under[0]].get('children', []) if any(p.search(nodes[c].get('name', '')) for p in pats)]

    # 新しい GLB：ルートの下に、選んだ部品をワールド行列つきで並べる（部品の中の階層はそのまま）
    out_nodes, mesh_map, acc_map, bv_map = [], {}, {}, {}
    out_meshes, out_acc, out_bv = [], [], []
    blob = bytearray()

    def copy_bv(k):
        if k in bv_map: return bv_map[k]
        bv = dict(js['bufferViews'][k])
        data = binbuf[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']]
        while len(blob) % 4: blob.append(0)
        bv['byteOffset'] = len(blob); bv['buffer'] = 0
        blob.extend(data)
        bv_map[k] = len(out_bv); out_bv.append(bv)
        return bv_map[k]

    def copy_acc(k):
        if k in acc_map: return acc_map[k]
        acc = dict(js['accessors'][k])
        if 'bufferView' in acc: acc['bufferView'] = copy_bv(acc['bufferView'])
        acc_map[k] = len(out_acc); out_acc.append(acc)
        return acc_map[k]

    def copy_mesh(k):
        if k in mesh_map: return mesh_map[k]
        m = json.loads(json.dumps(js['meshes'][k]))
        for pr in m['primitives']:
            pr['attributes'] = {s: copy_acc(v) for s, v in pr['attributes'].items()}
            if 'indices' in pr: pr['indices'] = copy_acc(pr['indices'])
        mesh_map[k] = len(out_meshes); out_meshes.append(m)
        return mesh_map[k]

    def copy_node(i, mat=None):
        n = {k: v for k, v in nodes[i].items() if k not in ('children', 'matrix', 'translation', 'rotation', 'scale', 'mesh')}
        m = mat if mat is not None else local_matrix(nodes[i])
        n['matrix'] = [float(x) for x in m.T.reshape(-1)]
        if 'mesh' in nodes[i]: n['mesh'] = copy_mesh(nodes[i]['mesh'])
        idx = len(out_nodes); out_nodes.append(n)
        ch = [copy_node(c) for c in nodes[i].get('children', [])]
        if ch: n['children'] = ch
        return idx

    root = {'name': a.root, 'children': []}
    if a.align:
        # 別の版の CAD は砲塔の向き・位置が違うので、--under のサブアセンブリどうしが重なるように全体を動かす
        tj, _ = read_glb(a.align); tn = tj['nodes']; tp = {}
        for i, n in enumerate(tn):
            for c in n.get('children', []): tp[c] = i
        ti = [i for i, n in enumerate(tn) if n.get('name', '').split('|')[-1] == a.under][0]
        tw = local_matrix(tn[ti]); k = ti
        while k in tp: k = tp[k]; tw = local_matrix(tn[k]) @ tw
        T = tw @ np.linalg.inv(world(under[0]))
        root['matrix'] = [float(x) for x in T.T.reshape(-1)]
    out_nodes.append(root)
    for c in picked: root['children'].append(copy_node(c, world(c)))
    out = {'asset': js['asset'], 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': out_nodes, 'meshes': out_meshes,
           'accessors': out_acc, 'bufferViews': out_bv, 'buffers': [{'byteLength': len(blob)}]}
    if 'materials' in js: out['materials'] = js['materials']
    jb = json.dumps(out, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    while len(jb) % 4: jb += b' '
    while len(blob) % 4: blob.append(0)
    total = 12 + 8 + len(jb) + 8 + len(blob)
    with open(a.dst, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<II', len(jb), 0x4E4F534A)); f.write(jb)
        f.write(struct.pack('<II', len(blob), 0x004E4942)); f.write(blob)
    print(f'{len(picked)} 部品 → {a.dst}  {total / 1e6:.1f} MB')
    for c in picked: print('  ', nodes[c].get('name'))


if __name__ == '__main__':
    main()
