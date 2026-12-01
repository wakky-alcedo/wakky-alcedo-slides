# スライド → ESP32 自動操作プロトコル

スライドPC（Chrome / Edge の Web Serial）から USB シリアルでロボットの ESP32 に送る。

- 通信：115200 bps、8N1（スライドの設定画面で変更可）
- 1 行 1 コマンド、ASCII、改行 `\n` で終わる（`\r\n` も受け付けること）
- ESP32 から返す行はスライドの設定画面のログに表示される（返さなくても動く）

## コマンド

| コマンド | 送るタイミング | ロボットの動き |
| --- | --- | --- |
| `HELLO` | 設定画面のテストボタン | `OK <機体名>` を返す |
| `PING` | 接続中は 1 秒ごと | 何もしない（`PONG` を返してよい。ログには出さない） |
| `STOP` | 枠2 の最初・枠2 を離れたとき・切断時 | すべて止める。発射ローラも止める |
| `DEMO RAIL` | 枠2 ①レール移動 | レール上を左右に往復し続ける |
| `DEMO YAW` | 枠2 ②砲塔の旋回 | 砲塔を左右に振り続ける（レールは止める） |
| `DEMO SPEED` | 枠2 ③射出速度の調整 | 発射ローラの回転を 低→高→低 と変え続ける（玉は撃たない） |
| `DEMO FIRE` | 枠2 ④発射 | 一定間隔で発射し続ける（例：2 秒に 1 発） |
| `FIRE <n>` | 設定画面のテストボタン | n 発だけ撃って止まる |

- `DEMO ...` は **次のコマンドが来るまで続ける**（スライドの「次を押すまで動き続ける」）。新しい `DEMO` が来たら前の動きはやめて切り替える。
- **安全のため**：最後に何か受信してから 3 秒たったら `STOP` と同じ状態にする（ブラウザが落ちた・ケーブルが抜けた場合）。`PING` が 1 秒ごとに来るので、接続中は止まらない。
- コントローラの入力とデモが同時に来たときはコントローラを優先する、など本番の運用に合わせて決める。

## 受信側の例（Arduino / ESP32）

```cpp
// 既存のファームウェアの loop() から pollSlideSerial() を呼ぶ想定
enum DemoMode { DEMO_NONE, DEMO_RAIL, DEMO_YAW, DEMO_SPEED, DEMO_FIRE };
DemoMode demo = DEMO_NONE;
uint32_t lastRx = 0;
String line;

void handleCommand(const String& c) {
  if (c == "HELLO")            Serial.println("OK robot-1");
  else if (c == "PING")        Serial.println("PONG");
  else if (c == "STOP")        demo = DEMO_NONE;
  else if (c == "DEMO RAIL")   demo = DEMO_RAIL;
  else if (c == "DEMO YAW")    demo = DEMO_YAW;
  else if (c == "DEMO SPEED")  demo = DEMO_SPEED;
  else if (c == "DEMO FIRE")   demo = DEMO_FIRE;
  else if (c.startsWith("FIRE ")) { /* fireBalls(c.substring(5).toInt()); */ }
  else { Serial.print("ERR "); Serial.println(c); return; }
  if (c != "PING" && c != "HELLO") { Serial.print("ACK "); Serial.println(c); }
}

void pollSlideSerial() {
  while (Serial.available()) {
    char ch = Serial.read();
    lastRx = millis();
    if (ch == '\n') { line.trim(); if (line.length()) handleCommand(line); line = ""; }
    else if (ch != '\r' && line.length() < 64) line += ch;
  }
  if (demo != DEMO_NONE && millis() - lastRx > 3000) demo = DEMO_NONE;   // 見張り

  const float t = millis() / 1000.0f;
  switch (demo) {
    case DEMO_RAIL:  /* setRailTarget(sin(t * 1.2f));           */ break;
    case DEMO_YAW:   /* setYawTarget(0.6f * sin(t * 1.5f));     */ break;
    case DEMO_SPEED: /* setRollerSpeed(0.5f + 0.4f * sin(t));   */ break;
    case DEMO_FIRE:  /* 2 秒ごとに fireBalls(1);                 */ break;
    default:         /* stopAll(); */ break;
  }
}
```
