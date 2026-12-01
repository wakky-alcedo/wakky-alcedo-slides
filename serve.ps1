# スライドをこのPCだけで動かすための小さなサーバー（インストール不要。Windows 標準の PowerShell で動く）
# start.bat から呼ばれる。直接なら:  powershell -ExecutionPolicy Bypass -File serve.ps1 [-Port 8765]
param([int]$Port = 8765)

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Mime = @{
  '.html' = 'text/html; charset=utf-8'; '.htm' = 'text/html; charset=utf-8'
  '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'
  '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'; '.webp' = 'image/webp'; '.gif' = 'image/gif'; '.ico' = 'image/x-icon'
  '.mp4' = 'video/mp4'; '.webm' = 'video/webm'; '.mov' = 'video/quicktime'
  '.glb' = 'model/gltf-binary'; '.gltf' = 'model/gltf+json'
  '.woff2' = 'font/woff2'; '.woff' = 'font/woff'; '.md' = 'text/plain; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8'
}

# 空いているポートを探す
$listener = $null
for ($p = $Port; $p -lt $Port + 20; $p++) {
  try {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://localhost:$p/")
    $l.Start()
    $listener = $l; $Port = $p; break
  } catch { }
}
if (-not $listener) { Write-Host "ポートが空いていません（$Port〜）"; Read-Host 'Enter で終了'; exit 1 }

$url = "http://localhost:$Port/"
Write-Host ""
Write-Host "  スライドのサーバーを起動しました： $url"
Write-Host "  このウィンドウを閉じると止まります。"
Write-Host ""
Start-Process $url

while ($listener.IsListening) {
  try { $ctx = $listener.GetContext() } catch { break }
  $req = $ctx.Request; $res = $ctx.Response
  try {
    $rel = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath).TrimStart('/')
    $path = [System.IO.Path]::GetFullPath((Join-Path $Root $rel))
    if (-not $path.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) { $res.StatusCode = 403; $res.Close(); continue }
    if (Test-Path $path -PathType Container) {
      if (-not $req.Url.AbsolutePath.EndsWith('/')) { $res.Redirect($req.Url.AbsolutePath + '/'); $res.Close(); continue }
      $path = Join-Path $path 'index.html'
    }
    if (-not (Test-Path $path -PathType Leaf)) { $res.StatusCode = 404; $res.Close(); continue }

    $ext = [System.IO.Path]::GetExtension($path).ToLower()
    $res.ContentType = if ($Mime.ContainsKey($ext)) { $Mime[$ext] } else { 'application/octet-stream' }
    $res.Headers['Accept-Ranges'] = 'bytes'
    $res.Headers['Cache-Control'] = 'no-cache'
    $fs = [System.IO.File]::OpenRead($path)
    try {
      $len = $fs.Length; $start = 0; $end = $len - 1
      # 動画のシーク用（Range）
      $range = $req.Headers['Range']
      if ($range -and $range -match 'bytes=(\d*)-(\d*)') {
        if ($matches[1] -ne '') { $start = [int64]$matches[1] }
        if ($matches[2] -ne '') { $end = [Math]::Min([int64]$matches[2], $len - 1) }
        if ($matches[1] -eq '' -and $matches[2] -ne '') { $start = $len - [int64]$matches[2]; $end = $len - 1 }
        $res.StatusCode = 206
        $res.Headers['Content-Range'] = "bytes $start-$end/$len"
      }
      $count = $end - $start + 1
      $res.ContentLength64 = $count
      if ($req.HttpMethod -ne 'HEAD') {
        $fs.Seek($start, 'Begin') | Out-Null
        $buf = New-Object byte[] 65536
        while ($count -gt 0) {
          $n = $fs.Read($buf, 0, [Math]::Min($buf.Length, $count))
          if ($n -le 0) { break }
          $res.OutputStream.Write($buf, 0, $n); $count -= $n
        }
      }
    } finally { $fs.Close() }
  } catch {
    # ブラウザが途中で読み込みをやめた場合など（動画のシークで普通に起こる）
  } finally {
    try { $res.Close() } catch { }
  }
}
