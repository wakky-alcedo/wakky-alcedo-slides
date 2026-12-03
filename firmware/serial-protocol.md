# スライド → ESP32 自動操作プロトコル

スライドPC（Chrome / Edge の Web Serial）から USB シリアルでロボットの ESP32 に送る。

- 通信：115200 bps、8N1（スライドの設定画面で変更可）
- 1 行 1 コマンド、ASCII、改行 `\n` で終わる（`\r\n` も受け付けること）
- ESP32 から返す行はスライドの設定画面のログに表示される（返さなくても動く）

## コマンド（PC → ESP32）

| コマンド | 動き | 送るタイミング |
| --- | --- | --- |
| `HELLO` | `OK <機体名>` を返す | 設定画面のテストボタン |
| `PING` | 何もしない（`PONG` を返す。ログには出さない） | 接続中は 1 秒ごと |
| `STOP` | すべて止める。発射ローラも止める | `moves.robot`・枠2 を離れたとき・切断時 |
| `DEMO RAIL` | 横移動を正弦波で往復させ続ける | `moves.rail` |
| `DEMO YAW` | 旋回を正弦波で振り続ける | `moves.yaw` |
| `DEMO SPEED` | 射出ローラーを 低→高→低 と変え続ける（撃たない） | `moves.speed` |
| `DEMO FIRE` | 照準点を順に回る。爆速で合わせて 1 発撃ち、次へ（繰り返す） | 設定画面のテストボタン |
| `DEMO AIM` | 照準点を順に回るだけ（撃たない、繰り返す） | 設定画面のテストボタン |
| `AIM <k>` | 照準点 k に合わせるだけ | 設定画面のテストボタン |
| `SHOOT <k>` | 照準点 k に合わせて 1 発撃つ | `moves.fire`（入ったとき k=1、R を押すたびに k+1） |
| `FIRE <n>` | 今の向きのまま n 発撃つ | 設定画面のテストボタン |
| `POINT SAVE <k>` | 今の姿勢（横位置・旋回角・ローラ速度）を照準点 k として覚える | 会場での調整（設定画面のログ欄から手入力など） |
| `POINT LIST` | 覚えている照準点を `POINT <k> <rail> <yaw> <speed>` の形で全部返す | 設定画面のテストボタン |
| `POINT RESET` | 照準点を初期値（4 か所）に戻す | 必要なとき |

- `DEMO …` は **次のコマンドが来るまで続ける**。新しいコマンドが来たら前の動きはやめて切り替える。
- `AIM` / `SHOOT` / `FIRE` は 1 回きりの動き。終わったら `DONE …` を返して止まる（`DEMO` 中に来たら `DEMO` はやめる）。
- k は 1 から数える。覚えていない k が来たら `ERR …` を返して何もしない。
- 照準点の初期値は 4 か所。`POINT SAVE` で覚えた値は ESP32 の不揮発メモリ（Preferences / NVS）に保存し、電源を切っても残す。

## スライド側の送り方

- ステップに入ったとき、そのステップの `serial`（`deck.js`）を送る。
- **R（もう一度）を押すと同じコマンドをもう一度送る**。デモの場面ではデモをやり直す。
- `moves.fire` は `SHOOT {k}`。入ったとき `SHOOT 1`、R を押すたびに `SHOOT 2` → `SHOOT 3` → … と次の照準点へ。
  設定画面の「照準点の数」（初期値 4）を超えたら 1 に戻る。照準点の数を変えたら、ここも合わせる。

## 返事（ESP32 → PC）

| 返事 | いつ |
| --- | --- |
| `OK <機体名>` | `HELLO` を受けたとき |
| `PONG` | `PING` を受けたとき |
| `ACK <コマンド>` | `PING` / `HELLO` 以外のコマンドを受け付けたとき |
| `ERR <コマンド>` | 知らないコマンド・範囲外の k など |
| `DONE <コマンド>` | `AIM` / `SHOOT` / `FIRE` の動きが終わったとき（例 `DONE SHOOT 2`） |
| `STOPPED CONTROLLER` | コントローラが操作されて、デモや自動の動きを止めたとき |
| `STOP timeout` | 3 秒何も届かず、見張りで止まったとき |
| `POINT <k> <rail> <yaw> <speed>` | `POINT LIST` への返事（1 点 1 行） |

## 安全

- 最後に何か受信してから 3 秒たったら `STOP` と同じ状態にする（ブラウザが落ちた・ケーブルが抜けた場合）。
  `PING` が 1 秒ごとに来るので、接続中は止まらない。
- **コントローラが優先**。自動の動き（`DEMO` / `AIM` / `SHOOT` / `FIRE`）の最中にコントローラが操作されたら、
  自動の動きをやめて `STOPPED CONTROLLER` を返し、コントローラの操作に従う。

## 受信側の例（Arduino / ESP32）

```cpp
// 既存のファームウェアの loop() から pollSlideSerial() を呼ぶ想定
#include <Preferences.h>

struct AimPoint { float rail, yaw, speed; };
const int MAX_POINTS = 8;
AimPoint points[MAX_POINTS];
int nPoints = 4;
const AimPoint DEFAULT_POINTS[4] = {   // 初期値（会場で POINT SAVE で変える）
  {-0.6f, -0.3f, 0.7f}, {-0.2f, 0.1f, 0.7f}, {0.2f, -0.1f, 0.7f}, {0.6f, 0.3f, 0.7f},
};
Preferences prefs;

enum Mode { M_NONE, M_RAIL, M_YAW, M_SPEED, M_FIRE, M_AIM_LOOP, M_AIM, M_SHOOT, M_FIRE_N };
Mode mode = M_NONE;
int target = 0, shotsLeft = 0, loopIdx = 0;
String current;                 // DONE で返す元のコマンド
uint32_t lastRx = 0;
String line;

void loadPoints() {
  prefs.begin("aim", false);
  nPoints = prefs.getInt("n", 0);
  if (nPoints <= 0 || nPoints > MAX_POINTS) { nPoints = 4; memcpy(points, DEFAULT_POINTS, sizeof(DEFAULT_POINTS)); }
  else prefs.getBytes("p", points, sizeof(AimPoint) * nPoints);
}
void savePoints() { prefs.putInt("n", nPoints); prefs.putBytes("p", points, sizeof(AimPoint) * nPoints); }

bool validK(int k) { return k >= 1 && k <= nPoints; }
void reply(const char* head, const String& c) { Serial.print(head); Serial.println(c); }

void handleCommand(const String& c) {
  if (c == "HELLO") { Serial.println("OK robot-1"); return; }
  if (c == "PING")  { Serial.println("PONG"); return; }
  current = c;
  if      (c == "STOP")        mode = M_NONE;
  else if (c == "DEMO RAIL")   mode = M_RAIL;
  else if (c == "DEMO YAW")    mode = M_YAW;
  else if (c == "DEMO SPEED")  mode = M_SPEED;
  else if (c == "DEMO FIRE")   { mode = M_FIRE; loopIdx = 0; }
  else if (c == "DEMO AIM")    { mode = M_AIM_LOOP; loopIdx = 0; }
  else if (c.startsWith("AIM "))   { int k = c.substring(4).toInt(); if (!validK(k)) return reply("ERR ", c); target = k - 1; mode = M_AIM; }
  else if (c.startsWith("SHOOT ")) { int k = c.substring(6).toInt(); if (!validK(k)) return reply("ERR ", c); target = k - 1; mode = M_SHOOT; }
  else if (c.startsWith("FIRE "))  { shotsLeft = max(1, (int)c.substring(5).toInt()); mode = M_FIRE_N; }
  else if (c.startsWith("POINT SAVE ")) {
    int k = c.substring(11).toInt(); if (k < 1 || k > MAX_POINTS) return reply("ERR ", c);
    points[k - 1] = { /* getRail(), getYaw(), getRollerSpeed() */ 0, 0, 0 };
    if (k > nPoints) nPoints = k;
    savePoints();
  }
  else if (c == "POINT LIST") {
    for (int i = 0; i < nPoints; i++) Serial.printf("POINT %d %.3f %.3f %.3f\n", i + 1, points[i].rail, points[i].yaw, points[i].speed);
  }
  else if (c == "POINT RESET") { nPoints = 4; memcpy(points, DEFAULT_POINTS, sizeof(DEFAULT_POINTS)); savePoints(); }
  else return reply("ERR ", c);
  reply("ACK ", c);
}

void pollSlideSerial() {
  while (Serial.available()) {
    char ch = Serial.read();
    lastRx = millis();
    if (ch == '\n') { line.trim(); if (line.length()) handleCommand(line); line = ""; }
    else if (ch != '\r' && line.length() < 64) line += ch;
  }
  if (mode != M_NONE && millis() - lastRx > 3000) { mode = M_NONE; Serial.println("STOP timeout"); }   // 見張り
  if (mode != M_NONE && /* controllerActive() */ false) { mode = M_NONE; Serial.println("STOPPED CONTROLLER"); }

  const float t = millis() / 1000.0f;
  switch (mode) {
    case M_RAIL:  /* setRailTarget(sin(t * 1.2f));         */ break;
    case M_YAW:   /* setYawTarget(0.6f * sin(t * 1.5f));   */ break;
    case M_SPEED: /* setRollerSpeed(0.5f + 0.4f * sin(t)); */ break;
    case M_FIRE:      // 爆速で照準点 loopIdx に合わせる → 合ったら 1 発 → 次の点へ
      /* if (aimAt(points[loopIdx], FAST) && fireOnce()) loopIdx = (loopIdx + 1) % nPoints; */ break;
    case M_AIM_LOOP:  // 照準点を順に回る（合ったら少し止まって次へ）
      /* if (aimAt(points[loopIdx]) && dwell(800)) loopIdx = (loopIdx + 1) % nPoints; */ break;
    case M_AIM:       /* if (aimAt(points[target]))                         { mode = M_NONE; reply("DONE ", current); } */ break;
    case M_SHOOT:     /* if (aimAt(points[target], FAST) && fireOnce())     { mode = M_NONE; reply("DONE ", current); } */ break;
    case M_FIRE_N:    /* if (fireOnce() && --shotsLeft == 0)                { mode = M_NONE; reply("DONE ", current); } */ break;
    default:          /* stopAll(); */ break;
  }
}
// setup() で loadPoints() を呼ぶ
```
