# wakky-alcedo-slides

HTML スライド置き場（Cloudflare Pages で公開）。ビルド不要・依存なし。

```
index.html                     トップページ（スライド一覧）
shared/                        全スライド共通
  theme.css                    カラーパレット・書体・部品
  engine.css / engine.js       スライドの土台（段階表示・寄り道・動画・カメラ・シリアル・全体表示・設定）
  presenter.css / presenter.js 発表者画面
  fonts/                       Google Fonts をローカル保存したもの（会場の回線に頼らない）
20261204-makers-colosseum/     第2回メーカーズコロシアム
  index.html                   スライド本体（音声なし、1920×1080）
  presenter.html               発表者画面
  deck.js                      スライドの段階・原稿・予定時刻・ロボットへのコマンド
  deck.css                     見た目
  media/                       動画・画像（下の一覧）
  vendor/gearcore.js           歯車列の探索プログラム（設計計算シート v38 を同梱）
firmware/serial-protocol.md    スライド → ESP32 のコマンド仕様と受信側の例
tools/                         補助スクリプト（公開しない）
```

## 動かし方

### ネットにつながっているとき
公開版（Cloudflare Pages の URL）を Chrome / Edge で開く。

### ネットが不安定なとき（2通り）
- **A：一度開けば保存される** — 公開版を一度開くと、全ファイル（動画・3Dモデル・フォントも）がブラウザに保存され、
  以降はネットが切れても同じ URL で動く。トップページか設定（S）の「オフライン」で「済」になっていれば保存完了。
  本番の PC では、会場に行く前に一度開いておく。ブラウザのキャッシュを消すと消える。
- **B：そのPCでサーバーを起動** — このフォルダ（GitHub の「Code → Download ZIP」を解凍したもの、USB でも可）の
  `start.bat` をダブルクリック。インストール不要（Windows 標準の PowerShell で動く）。ブラウザが自動で開く。
  黒いウィンドウを閉じると止まる。Mac は `start.command`（python3 を使う）。

どちらもカメラ・ロボットのシリアル・発表者画面の同期が使える。
`file://` で直接 HTML を開くと、3D・カメラ・シリアル・同期が動かないので、必ず上のどちらかで開く。
ブラウザは **Chrome か Edge**（Web Serial を使うため）。

開発中は `py -m http.server 8765` でもよい → <http://localhost:8765/>

### 本番の手順

1. スライド画面を開き、プロジェクタ側に移して `F` で全画面。
2. `P`（または右下の「発表者」）で発表者画面を開き、手元のディスプレイへ。
3. `S` で設定 → カメラを選んでトリミング、ロボットの「接続」でポートを選ぶ（初回だけ。次回から自動接続）。
4. 「デモあり／なし」を選ぶ。なしにすると枠2はカメラの代わりに `02-robot.mp4` を流し、シリアルは送らない。
5. タイトルから進むと発表タイマーが自動で始まる。質疑画面に入ると質疑タイマーに切り替わる。

### キー操作（スライド画面・発表者画面共通）

| キー | 動作 |
| --- | --- |
| → / Space / Enter / PageDown | 進む（プレゼンターのボタンもこれ） |
| ← / PageUp | 戻る |
| R | もう一度再生（動画の区間・アニメーション・ロボットへのコマンドをやり直す） |
| O | 全体を表示（クリックでジャンプ） |
| Q | 質疑応答の画面へ |
| B | 黒画面 |
| F | 全画面 |
| S | 設定 |
| P | 発表者画面を開く |

## 素材の置き場所（`20261204-makers-colosseum/media/`）

ファイルを置くだけで差し替わる。無いものは「素材待ち＋ファイル名」が表示される。
**人が写っているものは顔にモザイク**：`py tools/mosaic.py 入力 出力`（自動検出なので必ず目視確認。取りこぼしは `--rect x,y,w,h`）。

| ファイル | 枠 | 内容 | 形式の目安 |
| --- | --- | --- | --- |
| `01-hook.mp4` | 1 | 子どもたちが対戦している映像（17秒） | 1920×1080、H.264、音声なし |
| `02-robot.mp4` | 2 | デモなし用：レール移動・旋回・発射 | 16:9 |
| `02-controller.mp4` | 2 | コントローラの操作。**ステップごとの区間**を `index.html` の `data-segs` に書く | 約 5:4 |
| `03-koudaisai.jpg` / `03-ochasai.jpg` / `03-toshimakko.jpg` | 3 | 各イベントの代表写真 | 4:3、横 1200px 程度 |
| `04-rhythm.mp4` | 4 | 前回の空間リズムゲーム（ループ再生） | 16:9 |
| `robot.glb` | 5〜8 | ロボット（会場）の3Dモデル。下の「3D シーン」の手順で作る | GLB |
| `05-real.mp4` | 5 | CADが組み上がった後に切り替わる実物の映像（発射まで） | 1920×1080、CADと同じ構図で始める |
| `06-schematic.png` / `06-board.png` | 6 | AIで作った回路図／人力で配線した基板 | 横 1600px 程度 |
| `09-field.mp4` | 9 | 当日の様子（薄く背景に流す、ループ） | 1920×1080 |
| `a1-pv.mp4` | A1 | 30秒PV（質疑用） | 1920×1080 |
| `a2-system.png` | A2 | システム構成図 | 16:9 |

動画の区間（秒）は `index.html` の `<video ... data-segs="0:0-6,2:6-12,4:12-end">` で指定する。
「ステップ番号:開始-終了」。区間のないステップでは動画はそのまま流れ続ける／止まったまま。
5〜8 を1本の動画にする場合は、同じファイルを各スライドで指定して区間だけ変えればよい。

軽くする例：`ffmpeg -i in.mov -vf scale=1920:-2 -c:v libx264 -crf 22 -preset slow -an -movflags +faststart out.mp4`

## 3D シーン（枠5〜8）

枠5〜8 は 1 つの 3D 空間を共有し、ステップごとにカメラが部品へ飛ぶ・部品が組み上がる・注目部品以外が薄くなる。

1. Inventor で `ShootingRobot.iam`（できればレール・コントローラ・LEDディスプレイ・的も入れた会場全体）を STEP（AP214）で書き出す。
   SolidWorks のコントローラ・的も STEP にして、同じ座標で並べるか、`deck.js` の `models` に位置を書いて並べる。
2. `py -m pip install cascadio` のあと `py tools/step2glb.py robot.step 20261204-makers-colosseum/media/robot.glb`
   → 部品名の一覧が出る。重ければ `--tol 0.3`。
3. `deck.js` の `scene.models` に url を書き、`scene.groups` に「クランク＝この部品名」などを正規表現で書く。
4. スライド画面で枠5〜8 を開き `E`（編集モード）。マウスで良い構図にして `C` でショットをコピー → `scene.shots` に貼る。
   部品をクリックすると部品名がコピーされる（groups を書くときに使う）。寄り道中のショットは `shift: [0.22, 0]` で被写体を左に寄せる。

ステップ側の指定（`deck.js`）：`shot`（カメラ）、`focus`（強調するグループ、null で全部）、`build`（`assembly` の先頭から何個組み上がっているか）、
`buildFrom` / `shotFrom`（そのステップに入った瞬間だけ、組み立て前・遠くから始める）。書いていない項目は前のステップを引き継ぐ。

## Tailscale から見る

`py -m http.server 8765 --bind <このPCのTailscale IP>` で、tailnet 内の端末から `http://<IP>:8765/` で開ける。
ただし http なのでカメラ・シリアルは使えない（ブラウザが https か localhost でしか許さない）。
それらも使うなら `tailscale serve --bg 8765` で https にする（tailnet 内だけに公開される）。

## 公開（Cloudflare Pages）

```
py tools/make_dist.py         # dist/ に公開用ファイルだけをまとめる（README・tools・firmware・start.bat は入れない）
                              # オフライン保存用に、sw.js へ版とファイル一覧を書き込む（素材を変えたら必ず作り直す）
```
- ダッシュボードの Pages → 「Direct Upload」で `dist/` をアップロード、または
- Node.js を入れて `npx wrangler pages deploy dist --project-name <名前>`

## スライドの仕組み（編集するとき）

- スライドは `index.html` の `<section class="slide" data-id="...">`、順番・段階・原稿は `deck.js`。
- 段階表示：要素に `data-in="2"`（ステップ2から表示）、`data-out="3"`（ステップ3で消える）、`data-only="1"`（ステップ1だけ）。
  出方は `pop` / `rise` / `slide-l` クラス。
- 寄り道：`deck.js` のステップに `detour: 'gear'` → `.detour[data-for="gear"]` が出て、映像が左下に縮む。
- 質疑用スライドは `hidden: true`（通常の送りでは飛ばし、質疑画面・全体表示から行ける）。
- 色は `shared/theme.css` の変数だけで変わる。
