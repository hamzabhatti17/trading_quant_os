$projectDir = "C:\Users\Hamza Faiz\Desktop\QuantTrading"
wsl -e bash -c "cd '/mnt/c/Users/Hamza Faiz/Desktop/QuantTrading' && python3 -m uvicorn apps.quant.main:app --host 0.0.0.0 --port 8000 --reload"
