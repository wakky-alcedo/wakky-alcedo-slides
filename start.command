#!/bin/sh
# Mac 用：ダブルクリックでスライドのサーバーを起動（python3 を使う）。このウィンドウを閉じると止まる。
cd "$(dirname "$0")"
PORT=8765
(sleep 1; open "http://localhost:$PORT/") &
exec python3 -m http.server "$PORT" --bind 127.0.0.1
