CREATE TABLE IF NOT EXISTS "ai_insights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"strategy_id" uuid NOT NULL,
	"category" varchar(30) NOT NULL,
	"severity" varchar(20) NOT NULL,
	"title" varchar(255) NOT NULL,
	"detail" text NOT NULL,
	"data_points" integer DEFAULT 0 NOT NULL,
	"action_recommended" text,
	"is_dismissed" boolean DEFAULT false NOT NULL,
	"dismissed_at" timestamp with time zone,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_strategy_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	"hypothesis" text NOT NULL,
	"entry_conditions" text[] NOT NULL,
	"exit_conditions" text[] NOT NULL,
	"session_recommendation" text[] NOT NULL,
	"pair_recommendation" text[] NOT NULL,
	"expected_rr" numeric(10, 4) NOT NULL,
	"confidence_in_hypothesis" numeric(5, 2) NOT NULL,
	"reasoning" text NOT NULL,
	"warnings" text[] NOT NULL,
	"rules_json_draft" jsonb NOT NULL,
	"inspiration_type" varchar(50) NOT NULL,
	"source_strategy_id" uuid,
	"is_approved" boolean DEFAULT false NOT NULL,
	"is_rejected" boolean DEFAULT false NOT NULL,
	"rejection_reason" text,
	"generated_strategy_id" uuid,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "push_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"push_token" varchar(200) NOT NULL,
	"platform" varchar(10) NOT NULL,
	"app_version" varchar(20),
	"is_active" boolean DEFAULT true NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_devices_push_token_unique" UNIQUE("push_token")
);
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_signals_triggered_at";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_strategy_health_strategy_calc";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_market_data_pair_tf_time";--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_insights" ADD CONSTRAINT "ai_insights_strategy_id_strategies_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_strategy_drafts" ADD CONSTRAINT "ai_strategy_drafts_source_strategy_id_strategies_id_fk" FOREIGN KEY ("source_strategy_id") REFERENCES "public"."strategies"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_strategy_drafts" ADD CONSTRAINT "ai_strategy_drafts_generated_strategy_id_strategies_id_fk" FOREIGN KEY ("generated_strategy_id") REFERENCES "public"."strategies"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ai_insights_strategy_generated" ON "ai_insights" ("strategy_id","generated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ai_insights_dismissed_severity" ON "ai_insights" ("is_dismissed","severity");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_strategy_session" ON "signals" ("strategy_id","session");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_closed_at" ON "signals" ("closed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_type_outcome" ON "signals" ("type","outcome");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_expiry" ON "signals" ("triggered_at","expiry_minutes");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_signals_triggered_at" ON "signals" ("triggered_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_strategy_health_strategy_calc" ON "strategy_health" ("strategy_id","calculated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_market_data_pair_tf_time" ON "market_data" ("pair","timeframe","time");