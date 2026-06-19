#!/bin/bash
PROJECT_DIR='/mnt/c/Users/Hamza Faiz/Desktop/QuantTrading'
cd "$PROJECT_DIR" || exit 1

# Auto-detect Windows host IP for WSL2
HOST_IP=$(grep nameserver /etc/resolv.conf | awk '{print $2}')
# Update API_BASE_URL in the .env with detected host IP
sed -i "s|API_BASE_URL=http://localhost:4000|API_BASE_URL=http://$HOST_IP:4000|g" apps/quant/.env
echo "Using API_BASE_URL=http://$HOST_IP:4000"

exec python3 -m uvicorn apps.quant.main:app --host 0.0.0.0 --port 8000 --reload
