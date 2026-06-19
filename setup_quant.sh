#!/bin/bash
set -e

# Move to project directory
cd "/mnt/c/Users/Hamza Faiz/Desktop/QuantTrading"

echo "=== Installing pip ==="
curl -sS https://bootstrap.pypa.io/get-pip.py -o /tmp/get-pip.py
python3 /tmp/get-pip.py --break-system-packages

echo "=== Installing quant requirements ==="
python3 -m pip install -r apps/quant/requirements.txt --break-system-packages -q

echo "=== SETUP COMPLETE ==="
echo "=== Starting Quant Engine on port 8000 ==="
python3 -m uvicorn apps.quant.main:app --host 0.0.0.0 --port 8000 --reload
