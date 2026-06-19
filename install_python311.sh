#!/bin/bash
set -e

echo "=== Adding deadsnakes PPA for Python 3.11 ==="
sudo apt-get update -qq
sudo apt-get install -y software-properties-common -qq
sudo add-apt-repository -y ppa:deadsnakes/ppa
sudo apt-get update -qq
sudo apt-get install -y python3.11 python3.11-venv python3.11-dev -qq

echo "=== Python 3.11 installed ==="
python3.11 -V

echo "=== Installing pip for 3.11 ==="
curl -sS https://bootstrap.pypa.io/get-pip.py | python3.11

echo "=== Done ==="
python3.11 -m pip --version
