from prometheus_client import Gauge, Counter, Histogram

# 1. quant_paper_trades_active (gauge, labels: pair)
paper_trades_active = Gauge(
    'quant_paper_trades_active',
    'Number of active paper trades',
    ['pair']
)

# 2. quant_scanner_runs_total (counter, labels: strategies_scanned)
scanner_runs_total = Counter(
    'quant_scanner_runs_total',
    'Total number of scanner runs',
    ['strategies_scanned']
)

# 3. quant_signals_rejected_rr_floor_total (counter)
signals_rejected_rr_floor_total = Counter(
    'quant_signals_rejected_rr_floor_total',
    'Total number of signals rejected due to Risk-Reward ratio floor'
)

# 4. quant_data_sync_duration_seconds (histogram, labels: asset_class)
data_sync_duration_seconds = Histogram(
    'quant_data_sync_duration_seconds',
    'Duration of data sync in seconds',
    ['asset_class']
)

# 5. quant_backtest_duration_seconds (histogram)
backtest_duration_seconds = Histogram(
    'quant_backtest_duration_seconds',
    'Duration of backtest execution in seconds'
)
