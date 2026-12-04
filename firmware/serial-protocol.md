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
| `ROLLER <v>` | 今すぐローラーを速さ v で回す。`ROLLER STOP` か `STOP` まで回しっぱなし | `ACK ROLLER <v>` |
| `DEMO RAIL [振幅mm]` | 横移動を正弦波で振る（既定 ±150 mm・周期 7 秒） | `ACK DEMO RAIL` |
| `DEMO YAW [振幅°]` | 旋回を正弦波で振る（既定 ±20°・周期 2.5 秒） | `ACK DEMO YAW` |
| `DEMO SPEED` | ローラーを 低→高→低 と変え続ける | `ACK DEMO SPEED` |
| `DEMO FIRE` | 照準点を順に回り、各点で 1 発（止めるまで繰り返す） | `ACK DEMO FIRE`、1 発ごとに `DONE SHOOT <k>` |
| `DEMO FIRE <n>` | 照準点 1 から順に回り、各点で 1 発。**n 発撃ったら自分で止まる**（繰り返さない）。途中で `STOP` を受けたらすぐ止まる | `ACK DEMO FIRE <n>`、1 発ごとに `DONE SHOOT <k>`、撃ち終わったら `DONE DEMO FIRE` |
| `DEMO AIM` | 照準点を順に回るだけ | `ACK DEMO AIM` |
| `DEMO SHOW` | 枠2 ① の動画と同じ動きを 1 回だけ（下の表）。照準は合わせず、今いる位置で 1 発撃つ | `ACK DEMO SHOW`、撃ったら `DONE SHOOT 0`、全部終わったら `DONE DEMO SHOW` |

`DEMO SHOW` の時間割（受け取った時刻を 0 秒とする。動画の 1.00 秒＝0 秒）：

| 時刻 | 動き |
| --- | --- |
| 0〜2.35 秒 | レールを 右 → 左（終わりは元の位置） |
| 2.35〜4.45 秒 | 旋回を 右 → 左（終わりは元の向き） |
| 4.45〜7.25 秒 | ローラーの速度を上げる（撃てる速度 0.67 以上まで） |
| 7.25 秒 | 今いる位置で 1 発 |
| `AIM <k>` | 照準点 k に合わせる | `ACK AIM <k>` → `DONE AIM <k>` |
| `SHOOT <k>` | 照準点 k に合わせて 1 発 | `ACK SHOOT <k>` → `DONE SHOOT <k>` |
| `FIRE <n>` | 今の向きのまま n 発 | `ACK FIRE <n>` → 全部撃ち終わったら `DONE FIRE <n>` |
| `POINT SAVE <k>` | 今の姿勢を照準点 k として覚える | `POINT <k> <rail> <yaw> <speed>`、`ACK POINT SAVE <k>` |
| `POINT LIST` | 覚えている点の一覧 | `POINT <k> <rail> <yaw> <speed>` を 1 行ずつ、最後に `ACK POINT LIST` |
| `SPEED <k> <v>` | 照準点 k のローラーの速さを v にして覚える。位置は変えない | `ACK SPEED <k>` |
| `POINT RESET` | 初期値の 4 か所に戻す | `ACK POINT RESET` |
| `STAT` | 状態を返す | （デモ機の実装どおり） |

- 照準点 k は **1〜8**。初期値は 4 か所。

### 数の単位

- `rail`：mm　`yaw`：°
- `speed`・`v`：ローラーの速さ。ポテンショと同じ 0〜1。
- 撃てるのは `speed` が **0.67 以上**のとき。`POINT SAVE` のときはポテンショをそれ以上にしておく。

### 撃っている最中に来たコマンド

- 発射ボタンを押してから撃ち終わるまで（約 1.5 秒）に来たコマンドは `BUSY <コマンド>` を返して捨てる。今の 1 発は最後まで撃つ。
- ただし `STOP`・`PING`・`HELLO`・`STAT`・`POINT LIST` は撃っている最中でも受け付ける（`STOP` は安全のため）。
- 照準中（撃つ前）なら、次の `SHOOT` ですぐ切り替える。

### デモ機から勝手に送る行

| 行 | 意味 |
| --- | --- |
| `STOPPED CONTROLLER` | コントローラで上書きされた |
| `STOP timeout` | 3 秒何も届かず止めた |
| `ERR SHOOT <k> ROLLER` | ローラーが撃てる速さにならなかった |
| `ERR SHOOT <k> FEED` | 撃ち終わらなかった（弾詰まり・弾切れ） |
| `ERR <コマンド>` | 分からないコマンド・範囲外の数 |
| `BUSY <コマンド>` | 撃っている最中なので、そのコマンドを捨てた |

## スライド側の送り方

| いつ | 送るもの |
| --- | --- |
| `moves.move`（枠2 ①） | `DEMO SHOW`（動画と同時に同じ動き）。R でもう一度 `DEMO SHOW` |
| `moves.fire`（枠2 ②） | 幕が上がって 1 秒後に `DEMO FIRE <n>`（n＝「発射の場面で撃つ数」、既定 6）。ロボットは n 発で自分で止まる。`DONE SHOOT` が n 回か `DONE DEMO FIRE` が返ったら、予備に `STOP`。撃っている最中に ② に戻っても送り直さない。R で `STOP` → 1.8 秒後に `DEMO FIRE <n>` |
| 枠2 を離れたとき | `STOP`。ただし `DEMO FIRE <n>` で撃っている最中は送らない（撃ち切ってから上の予備の `STOP`） |
| 接続中ずっと | 1 秒ごとに `PING` |
| 設定画面 | テストボタン・「今の姿勢を照準点 n に保存」（`POINT SAVE n`）・自由入力 |

- R（もう一度）を押すと、そのステップのコマンドをもう一度送る（デモのやり直し）。
- `STOPPED CONTROLLER` / `STOP timeout` が返ったら、スライドは数えるのをやめる。
- ロボットには照準点を「撃つ数」だけ覚えさせておく（6 なら `POINT SAVE 5`・`POINT SAVE 6` を追加）。
- 振幅つきの `DEMO RAIL` / `DEMO YAW` はスライドからは送らない（既定値を使う）。必要なら `deck.js` の `serial` に書く。

## 安全

- 最後に何か受信してから 3 秒たったら止まる（`STOP timeout`）。接続中は `PING` が 1 秒ごとに届くので止まらない。
- コントローラが優先。自動の動きの最中に操作されたら止めて `STOPPED CONTROLLER`。
