module.exports = {
  apps: [
    {
      name: 'api',
      cwd: '/var/www/trading_quant/apps/api',
      script: 'node_modules/.bin/tsx',
      args: 'src/server.ts',
      env: { PORT: 4000 }
    },
    {
      name: 'web',
      cwd: '/var/www/trading_quant/apps/web',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3002',
      env: { PORT: 3002 }
    },
    {
      name: 'quant',
      cwd: '/var/www/trading_quant/apps/quant',
      script: '/var/www/trading_quant/apps/quant/venv/bin/uvicorn',
      args: 'main:app --host 0.0.0.0 --port 8000',
      interpreter: 'python3',
      env: { PYTHONPATH: '/var/www/trading_quant' }
    }
  ]
}
