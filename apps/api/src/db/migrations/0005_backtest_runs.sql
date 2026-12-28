CREATE TABLE IF NOT EXISTS "backtest_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"strategy_id" uuid NOT NULL,
	"pair" varchar(20) NOT NULL,
	"settings_hash" varchar(64) NOT NULL,
	"official" boolean NOT NULL,
	"passed" boolean NOT NULL,
	"total_trades" integer NOT NULL,
	"win_rate" numeric(10, 4) NOT NULL,
	"report" jsonb NOT NULL,
	"trades" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "signals" ADD COLUMN "backtest_run_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "backtest_runs" ADD CONSTRAINT "backtest_runs_strategy_id_strategies_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategies"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_backtest_runs_strategy" ON "backtest_runs" ("strategy_id","pair","created_at");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "signals" ADD CONSTRAINT "signals_backtest_run_id_backtest_runs_id_fk" FOREIGN KEY ("backtest_run_id") REFERENCES "public"."backtest_runs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_backtest_run" ON "signals" ("backtest_run_id");