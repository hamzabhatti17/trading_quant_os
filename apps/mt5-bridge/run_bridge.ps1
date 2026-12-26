# Starts the MT5 bridge. Creates a virtualenv and installs dependencies on first run.
# Usage:  .\run_bridge.ps1            (backfill, then live)
#         .\run_bridge.ps1 --check    (test the MT5 connection only)
#         .\run_bridge.ps1 --backfill (history only)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$venvPython = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"

if (-not (Test-Path $venvPython)) {
    $python = Get-Command python -ErrorAction SilentlyContinue
    if (-not $python -or $python.Source -like "*WindowsApps*") {
        Write-Host "Windows Python is not installed. Install Python 3.11+ from https://www.python.org/downloads/ (tick 'Add python.exe to PATH'), then run this script again."
        exit 1
    }
    Write-Host "Creating virtualenv and installing dependencies..."
    python -m venv .venv
    & $venvPython -m pip install --upgrade pip
    & $venvPython -m pip install -r requirements.txt
}

& $venvPython bridge.py @args
