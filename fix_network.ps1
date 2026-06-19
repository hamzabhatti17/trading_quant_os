$projectDir = "C:\Users\Hamza Faiz\Desktop\QuantTrading"
$envFile = Join-Path $projectDir ".env"

# 1. Get WSL2 IP (where quant engine will run)
$wslIP = wsl bash -c "hostname -I | awk '{print \$1}'" 2>&1
Write-Host "WSL2 IP: $wslIP"

# 2. Get Windows Host IP (where API server runs, for quant engine to call back)
$hostIP = wsl bash -c "grep nameserver /etc/resolv.conf | awk '{print \$2}'" 2>&1
Write-Host "Windows Host IP: $hostIP"

# 3. Update .env files
# Root .env - QUANT_ENGINE_URL for API server
(Get-Content $envFile) -replace 'QUANT_ENGINE_URL=http://.*?:8000', "QUANT_ENGINE_URL=http://$wslIP`:8000" | Set-Content $envFile
Write-Host "Updated QUANT_ENGINE_URL to http://$wslIP`:8000"

# Quant engine .env - API_BASE_URL for quant engine to call API
$quantEnv = Join-Path $projectDir "apps\quant\.env"
(Get-Content $quantEnv) -replace 'API_BASE_URL=http://.*?:4000', "API_BASE_URL=http://$hostIP`:4000" | Set-Content $quantEnv
Write-Host "Updated API_BASE_URL to http://$hostIP`:4000"

Write-Host "`nStarting services..."
Write-Host "Make sure API server is running (port 4000) and quant engine in WSL (port 8000)"
