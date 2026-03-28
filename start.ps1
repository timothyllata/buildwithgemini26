# Start BALLytics — backend + frontend (PowerShell)

$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Starting BALLytics backend..." -ForegroundColor Yellow
$backend = Start-Process -FilePath "python" `
  -ArgumentList "-m", "uvicorn", "main:app", "--reload", "--port", "8000" `
  -WorkingDirectory "$root\backend" `
  -PassThru -NoNewWindow

Write-Host "Starting BALLytics frontend..." -ForegroundColor Yellow
$frontend = Start-Process -FilePath "npm" `
  -ArgumentList "run", "dev" `
  -WorkingDirectory "$root\frontend" `
  -PassThru -NoNewWindow

Write-Host ""
Write-Host "BALLytics is running:" -ForegroundColor Green
Write-Host "  Frontend: http://localhost:5173"
Write-Host "  Backend:  http://localhost:8000"
Write-Host ""
Write-Host "Press Enter to stop both servers."
Read-Host

$backend | Stop-Process -ErrorAction SilentlyContinue
$frontend | Stop-Process -ErrorAction SilentlyContinue
Write-Host "Servers stopped." -ForegroundColor Red
