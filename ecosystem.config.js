module.exports = {
  apps: [
    {
      name: 'api',
      cwd: '/var/www/trading_quant/apps/api',
      script: 'node',
      args: '--import tsx src/server.ts',
      interpreter: 'none',
      env: { PORT: 8080 }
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
      // Runs from the repo root, where the engine reads .env
      cwd: '/var/www/trading_quant',
      script: 'apps/quant/venv/bin/python',
      args: '-m uvicorn apps.quant.main:app --host 0.0.0.0 --port 8000',
      interpreter: 'none'
    }
  ]
}
