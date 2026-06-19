$src = 'C:\Users\Hamza Faiz\Desktop\QuantTrading'
$destFolder = 'D:\SAAS Products\Quant_Trading\backups'
$timestamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$zipPath = Join-Path $destFolder "QuantTradingBackup_$timestamp.zip"

# Directories to exclude from the backup
$excludeDirs = @('node_modules','dist','.git','venv','__pycache__','.venv','.venv_quant','.turbo','.kiro')
# Build a regex pattern that matches any of the excluded directory names in a full path
$excludePattern = ($excludeDirs -join '|')

# Gather all files, silently ignoring errors (e.g., broken symlinks) and filter out any path that contains an excluded folder
$files = Get-ChildItem -Path $src -File -Recurse -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch $excludePattern -and -not ($_.Attributes -band [System.IO.FileAttributes]::ReparsePoint) } |
    Select-Object -ExpandProperty FullName -Unique |
    ForEach-Object { Get-Item $_ -ErrorAction SilentlyContinue } |
    Where-Object { $_ -ne $null }

# Create the zip archive
Compress-Archive -Path $files -DestinationPath $zipPath -CompressionLevel Optimal
