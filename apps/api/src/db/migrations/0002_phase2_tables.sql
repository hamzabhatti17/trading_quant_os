-- Phase 2: Add ai_insights table for AI-generated strategy insights
CREATE TABLE IF NOT EXISTS "ai_insights" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "strategy_id" uuid NOT NULL,
  "category" varchar(30) NOT NULL,
  "severity" varchar(20) NOT NULL,
  "title" varchar(255) NOT NULL,
  "detail" text NOT NULL,
  "data_points" integer NOT NULL DEFAULT 0,
  "action_recommended" text,
  "is_dismissed" boolean NOT NULL DEFAULT false,
  "dismissed_at" timestamp with time zone,
  "generated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_insights" ADD CONSTRAINT "ai_insights_strategy_id_strategies_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ai_insights_strategy_generated" ON "ai_insights" ("strategy_id","generated_at" desc);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ai_insights_dismissed_severity" ON "ai_insights" ("is_dismissed","severity");
