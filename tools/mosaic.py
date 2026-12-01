"""人が写っている写真・動画の顔にモザイクをかける。

使い方:
  py -m pip install opencv-python
  py tools/mosaic.py 入力.jpg  出力.jpg            # 写真
  py tools/mosaic.py 入力.mp4  出力.mp4            # 動画（音声は消える）
  py tools/mosaic.py 入力.jpg  出力.jpg --block 24 --grow 1.6
オプション:
  --block N   モザイクの粗さ（大きいほど粗い。既定 18 = 顔の幅を 18 分割）
  --grow  K   検出した顔の枠を K 倍に広げる（髪・横顔を含める。既定 1.5）
  --hold  N   動画で顔を見失っても N フレームは同じ位置にモザイクを残す（既定 12）

注意：自動検出は横顔・小さい顔・後ろ姿を取りこぼす。出力は必ず目で確認すること。
取りこぼしは --rect x,y,w,h（複数可）で手動指定できる。
ぼかしを目立たせたくないときは --soft 0.1（楕円ぼかし・縁をなじませる）。
誤検出（機械などにかかる）が多いときは --no-auto で自動検出を切り、--rect だけで指定する。
"""
import argparse, pathlib, sys
import cv2

def detectors():
    base = pathlib.Path(cv2.data.haarcascades)
    return [cv2.CascadeClassifier(str(base / n)) for n in
            ("haarcascade_frontalface_default.xml", "haarcascade_profileface.xml")]

def find_faces(img, dets):
    g = cv2.equalizeHist(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))
    h, w = g.shape
    mn = max(16, min(h, w) // 40)
    out = []
    for d in dets:
        out += list(d.detectMultiScale(g, 1.08, 4, minSize=(mn, mn)))
    flip = cv2.flip(g, 1)  # 反対向きの横顔
    for x, y, fw, fh in dets[1].detectMultiScale(flip, 1.08, 4, minSize=(mn, mn)):
        out.append((w - x - fw, y, fw, fh))
    return out

def pixelate(img, rects, block, grow):
    H, W = img.shape[:2]
    for x, y, w, h in rects:
        cx, cy = x + w / 2, y + h / 2
        w2, h2 = w * grow / 2, h * grow / 2
        x0, y0 = int(max(0, cx - w2)), int(max(0, cy - h2))
        x1, y1 = int(min(W, cx + w2)), int(min(H, cy + h2))
        if x1 - x0 < 2 or y1 - y0 < 2:
            continue
        roi = img[y0:y1, x0:x1]
        n = max(2, block)
        small = cv2.resize(roi, (n, max(2, int(n * (y1 - y0) / (x1 - x0)))), interpolation=cv2.INTER_LINEAR)
        img[y0:y1, x0:x1] = cv2.resize(small, (x1 - x0, y1 - y0), interpolation=cv2.INTER_NEAREST)
    return img

def soften(img, rects, grow, strength):
    """モザイクの代わりに、顔を楕円でぼかし、縁もなじませる（モザイクだと目立たない）"""
    import numpy as np
    H, W = img.shape[:2]
    out = img.astype(np.float32)
    for x, y, w, h in rects:
        cx, cy = x + w / 2, y + h / 2
        rw, rh = w * grow / 2, h * grow / 2
        pad = int(max(rw, rh) * 0.8)
        x0, y0 = int(max(0, cx - rw - pad)), int(max(0, cy - rh - pad))
        x1, y1 = int(min(W, cx + rw + pad)), int(min(H, cy + rh + pad))
        roi = out[y0:y1, x0:x1]
        s = max(2.0, min(w, h) * strength)           # ぼかしの強さ（顔の大きさに比例）
        blur = cv2.GaussianBlur(roi, (0, 0), s)
        mask = np.zeros(roi.shape[:2], np.float32)
        cv2.ellipse(mask, (int(cx - x0), int(cy - y0)), (int(rw), int(rh)), 0, 0, 360, 1.0, -1)
        mask = cv2.GaussianBlur(mask, (0, 0), max(2.0, min(rw, rh) * 0.35))[..., None]   # 縁をぼかす
        out[y0:y1, x0:x1] = roi * (1 - mask) + blur * mask
    return np.clip(out, 0, 255).astype(np.uint8)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src"); ap.add_argument("dst")
    ap.add_argument("--block", type=int, default=18)
    ap.add_argument("--grow", type=float, default=1.5)
    ap.add_argument("--hold", type=int, default=12)
    ap.add_argument("--rect", action="append", default=[], help="x,y,w,h を手動で追加")
    ap.add_argument("--no-auto", action="store_true", help="自動検出をしない（--rect だけ）")
    ap.add_argument("--soft", type=float, default=0, help="モザイクの代わりに楕円ぼかし（強さ。目安 0.08〜0.15）。縁もなじむ")
    a = ap.parse_args()
    manual = [tuple(int(v) for v in r.split(",")) for r in a.rect]
    dets = detectors()
    src = pathlib.Path(a.src)
    if src.suffix.lower() in (".mp4", ".mov", ".m4v", ".avi", ".webm"):
        cap = cv2.VideoCapture(str(src))
        fps = cap.get(cv2.CAP_PROP_FPS) or 30
        W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        out = cv2.VideoWriter(a.dst, cv2.VideoWriter_fourcc(*"mp4v"), fps, (W, H))
        recent, n, hits = [], 0, 0
        while True:
            ok, f = cap.read()
            if not ok:
                break
            faces = find_faces(f, dets)
            hits += bool(faces)
            recent = [(r, a.hold) for r in faces] + [(r, t - 1) for r, t in recent if t > 1]
            out.write(pixelate(f, [r for r, _ in recent] + manual, a.block, a.grow))
            n += 1
        out.release()
        print(f"{n} フレーム処理（顔を検出したフレーム {hits}）→ {a.dst}")
        print("※ 音声は消えています。ffmpeg -i 出力.mp4 -c:v libx264 -crf 20 -an 最終.mp4 で軽くしてください")
    else:
        img = cv2.imread(str(src))
        if img is None:
            sys.exit("読み込めません: " + a.src)
        faces = [] if a.no_auto else find_faces(img, dets)
        fx = (lambda im, r: soften(im, r, a.grow, a.soft)) if a.soft else (lambda im, r: pixelate(im, r, a.block, a.grow))
        cv2.imwrite(a.dst, fx(img, faces + manual))
        print(f"顔 {len(faces)} 件 + 手動 {len(manual)} 件 → {a.dst}")
        if not faces and not manual:
            print("警告：顔が見つかりませんでした。写っている人がいれば --rect で指定してください")

if __name__ == "__main__":
    main()
