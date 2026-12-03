# スライド → ESP32 自動操作プロトコル（最終版）

スライドPC（Chrome / Edge の Web Serial）から USB シリアルでロボット（デモ機）の ESP32 に送る。
受信側はデモ機のファームウェアに実装済み。

- 通信：115200 bps、8N1（スライドの設定画面で変更可）
- 1 行 1 コマンド、ASCII、改行 `\n` で終わる（`\r\n` も受け付ける）
- ESP32 から返る行はスライドの設定画面のログに表示される（スライドは中身を見ない。返さなくても動く）

## コマンド（PC → ESP32）

| コマンド | 動き | 返事 |
| --- | --- | --- |
| `HELLO` | — | `OK ArTe-robot0` |
| `PING` | — | `PONG` |
| `STOP` | すべて止める（ローラーも） | `ACK STOP` |
| `ROLLER STOP` | 射出ローラーを止める | `ACK ROLLER STOP` |
| `DEMO RAIL [振幅mm]` | 横移動を正弦波で振る（既定 ±150 mm・周期 7 秒） | `ACK DEMO RAIL` |
| `DEMO YAW [振幅°]` | 旋回を正弦波で振る（既定 ±20°・周期 2.5 秒） | `ACK DEMO YAW` |
| `DEMO SPEED` | ローラーを 低→高→低 と変え続ける | `ACK DEMO SPEED` |
| `DEMO FIRE` | 照準点を順に回り、各点で 1 発 | `ACK DEMO FIRE` |
| `DEMO AIM` | 照準点を順に回るだけ | `ACK DEMO AIM` |
| `AIM <k>` | 照準点 k に合わせる | `ACK AIM <k>` → `DONE AIM <k>` |
| `SHOOT <k>` | 照準点 k に合わせて 1 発 | `ACK SHOOT <k>` → `DONE SHOOT <k>` |
| `FIRE <n>` | 今の向きのまま n 発 | `ACK FIRE <n>` → `DONE FIRE <n>` |
| `POINT SAVE <k>` | 今の姿勢を照準点 k として覚える | `POINT <k> <rail> <yaw> <speed>`、`ACK POINT SAVE <k>` |
| `POINT LIST` | 覚えている点の一覧 | `POINT <k> <rail> <yaw> <speed>` を 1 行ずつ、最後に `ACK POINT LIST` |
| `POINT RESET` | 初期値の 4 か所に戻す | `ACK POINT RESET` |

### 数の単位

- `rail`：mm　`yaw`：°
- `speed`：ローラーの速さ。ポテンショと同じ 0〜1。
- 撃てるのは `speed` が **0.67 以上**のとき。`POINT SAVE` のときはポテンショをそれ以上にしておく。

### デモ機から勝手に送る行

| 行 | 意味 |
| --- | --- |
| `STOPPED CONTROLLER` | コントローラで上書きされた |
| `STOP timeout` | 3 秒何も届かず止めた |
| `ERR SHOOT <k> ROLLER` | ローラーが撃てる速さにならなかった |
| `ERR SHOOT <k> FEED` | 撃ち終わらなかった（弾詰まり・弾切れ） |
| `ERR <コマンド>` | 分からないコマンド・範囲外の数 |

## スライド側の送り方

| いつ | 送るもの |
| --- | --- |
| `moves.robot`（枠2 の最初） | `STOP` |
| `moves.rail` | `DEMO RAIL` |
| `moves.yaw` | `DEMO YAW` |
| `moves.speed` | `DEMO SPEED` |
| `moves.fire` | `SHOOT 1`。R を押すたびに `SHOOT 2` → `3` → `4` → `1` …（設定画面の「照準点の数」で一周） |
| 枠2 を離れたとき | `STOP` |
| 接続中ずっと | 1 秒ごとに `PING` |
| 設定画面 | テストボタン・「今の姿勢を照準点 n に保存」（`POINT SAVE n`）・自由入力 |

- R（もう一度）を押すと、そのステップのコマンドをもう一度送る（デモのやり直し）。
- 振幅つきの `DEMO RAIL` / `DEMO YAW` はスライドからは送らない（既定値を使う）。必要なら `deck.js` の `serial` に書く。

## 安全

- 最後に何か受信してから 3 秒たったら止まる（`STOP timeout`）。接続中は `PING` が 1 秒ごとに届くので止まらない。
- コントローラが優先。自動の動きの最中に操作されたら止めて `STOPPED CONTROLLER`。
