from apps.quant.config import settings
print(f"API_BASE_URL: {settings.API_BASE_URL}")
print(f"DATABASE_URL: {settings.DATABASE_URL[:30]}...")
print(f"REDIS_URL: {settings.REDIS_URL[:30]}...")
print(f"NODE_ENV: {settings.NODE_ENV}")
print(f"OANDA_API_KEY set: {bool(settings.OANDA_API_KEY)}")
