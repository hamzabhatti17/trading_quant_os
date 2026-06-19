DO $$ BEGIN
 CREATE TYPE "public"."asset_class" AS ENUM('crypto', 'forex', 'gold', 'stock');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."signal_outcome" AS ENUM('win', 'loss', 'breakeven', 'early_exit', 'expired', 'not_taken');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."signal_status" AS ENUM('generated', 'ai_analyzed', 'pending_review', 'approved', 'rejected', 'not_taken_missed', 'not_taken_skipped', 'executed', 'closed_win', 'closed_loss', 'closed_early_exit', 'closed_breakeven', 'expired');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."signal_type" AS ENUM('backtest', 'paper', 'live');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."strategy_status" AS ENUM('draft', 'historical_passed', 'forward_testing', 'live_approved', 'active', 'degrading', 'under_review', 'retired');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "strategies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	"description" text,
	"version" integer DEFAULT 1 NOT NULL,
	"status" "strategy_status" DEFAULT 'draft' NOT NULL,
	"rules_json" jsonb NOT NULL,
	"asset_classes" text[] NOT NULL,
	"supported_pairs" text[] NOT NULL,
	"sessions" text[],
	"min_rr_to_generate" numeric(10, 4) DEFAULT '2.0000' NOT NULL,
	"preferred_rr" numeric(10, 4) DEFAULT '3.0000' NOT NULL,
	"signal_expiry_minutes" integer DEFAULT 240 NOT NULL,
	"min_winrate" numeric(10, 4) DEFAULT '0.4500' NOT NULL,
	"min_profit_factor" numeric(10, 4) DEFAULT '1.4000' NOT NULL,
	"max_drawdown" numeric(10, 4) DEFAULT '0.2000' NOT NULL,
	"early_exit_allowed" boolean DEFAULT true NOT NULL,
	"r_capture_threshold" numeric(10, 4) DEFAULT '0.6500' NOT NULL,
	"parent_id" uuid,
	"notes" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "signals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"strategy_id" uuid NOT NULL,
	"strategy_version" integer NOT NULL,
	"asset_class" "asset_class" NOT NULL,
	"pair" varchar(20) NOT NULL,
	"type" "signal_type" NOT NULL,
	"status" "signal_status" DEFAULT 'generated' NOT NULL,
	"entry_price" numeric(20, 8) NOT NULL,
	"sl_price" numeric(20, 8) NOT NULL,
	"tp_price" numeric(20, 8) NOT NULL,
	"planned_rr" numeric(10, 4) NOT NULL,
	"actual_rr" numeric(10, 4),
	"early_exit_price" numeric(20, 8),
	"early_exit_reason" varchar(50),
	"early_exit_zone_type" varchar(50),
	"max_favorable_r" numeric(10, 4),
	"max_adverse_r" numeric(10, 4),
	"exit_validated" boolean,
	"exit_validation_reason" text,
	"not_taken_reason" varchar(50),
	"skip_validated" boolean,
	"expiry_minutes" integer DEFAULT 240 NOT NULL,
	"expired_at" timestamp with time zone,
	"session" varchar(20) NOT NULL,
	"asset_class_spread" numeric(10, 6),
	"market_regime" varchar(30),
	"htf_bias" varchar(20),
	"news_impact_level" varchar(20),
	"ai_confidence" numeric(5, 2),
	"ai_market_summary" text,
	"ai_exit_analysis" text,
	"human_notes" text,
	"outcome" "signal_outcome",
	"actual_pnl" numeric(20, 8),
	"triggered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"executed_at" timestamp with time zone,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "strategy_health" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"strategy_id" uuid NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"total_signals" integer DEFAULT 0 NOT NULL,
	"win_rate" numeric(10, 4) DEFAULT '0.0000',
	"profit_factor" numeric(10, 4) DEFAULT '0.0000',
	"max_drawdown" numeric(10, 4) DEFAULT '0.0000',
	"avg_rr" numeric(10, 4) DEFAULT '0.0000',
	"backtest_wr" numeric(10, 4) DEFAULT '0.0000',
	"live_wr" numeric(10, 4) DEFAULT '0.0000',
	"deviation" numeric(10, 4) DEFAULT '0.0000',
	"health_score" numeric(5, 2) DEFAULT '0.00',
	"is_degrading" boolean DEFAULT false NOT NULL,
	"market_regime" varchar(30),
	"avg_planned_rr" numeric(10, 4) DEFAULT '0.0000',
	"avg_actual_rr" numeric(10, 4) DEFAULT '0.0000',
	"r_capture_rate" numeric(10, 4) DEFAULT '0.0000',
	"early_exit_count" integer DEFAULT 0,
	"early_exit_accuracy" numeric(10, 4) DEFAULT '0.0000',
	"skip_count" integer DEFAULT 0,
	"skip_accuracy" numeric(10, 4) DEFAULT '0.0000',
	"expired_count" integer DEFAULT 0,
	"expired_tp_hit_rate" numeric(10, 4) DEFAULT '0.0000',
	"avg_max_favorable_r" numeric(10, 4) DEFAULT '0.0000',
	"missed_r_per_trade" numeric(10, 4) DEFAULT '0.0000'
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "signal_exit_analysis" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"signal_id" uuid NOT NULL,
	"exit_price" numeric(20, 8) NOT NULL,
	"exit_r" numeric(10, 4) NOT NULL,
	"tp_r" numeric(10, 4) NOT NULL,
	"max_r_after_exit" numeric(10, 4),
	"price_hit_tp_after" boolean,
	"time_to_tp_after_exit" integer,
	"exit_zone_type" varchar(50),
	"exit_correct" boolean,
	"validation_method" varchar(50),
	"ai_analysis" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "market_data" (
	"time" timestamp with time zone NOT NULL,
	"pair" varchar(20) NOT NULL,
	"timeframe" varchar(5) NOT NULL,
	"open" numeric(20, 8) NOT NULL,
	"high" numeric(20, 8) NOT NULL,
	"low" numeric(20, 8) NOT NULL,
	"close" numeric(20, 8) NOT NULL,
	"volume" numeric(30, 8) NOT NULL,
	CONSTRAINT "market_data_time_pair_timeframe_pk" PRIMARY KEY("time","pair","timeframe")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "strategies" ADD CONSTRAINT "strategies_parent_id_strategies_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."strategies"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "signals" ADD CONSTRAINT "signals_strategy_id_strategies_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategies"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "strategy_health" ADD CONSTRAINT "strategy_health_strategy_id_strategies_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "signal_exit_analysis" ADD CONSTRAINT "signal_exit_analysis_signal_id_signals_id_fk" FOREIGN KEY ("signal_id") REFERENCES "public"."signals"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_strategy_id" ON "signals" ("strategy_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_status" ON "signals" ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_pair" ON "signals" ("pair");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_outcome" ON "signals" ("outcome");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_triggered_at" ON "signals" ("triggered_at" desc);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_strategy_health_strategy_calc" ON "strategy_health" ("strategy_id","calculated_at" desc);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_market_data_pair_tf_time" ON "market_data" ("pair","timeframe","time" desc);
