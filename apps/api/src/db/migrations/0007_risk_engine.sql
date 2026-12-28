CREATE TABLE IF NOT EXISTS "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" varchar(20) NOT NULL,
	"actor" varchar(255) NOT NULL,
	"message" text NOT NULL,
	"pair" varchar(20),
	"strategy_id" uuid,
	"signal_id" uuid,
	"detail" jsonb
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "risk_state" (
	"id" integer PRIMARY KEY NOT NULL,
	"limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"halted" boolean DEFAULT false NOT NULL,
	"halt_reason" text,
	"halted_at" timestamp with time zone,
	"halted_by" varchar(255),
	"resumed_at" timestamp with time zone,
	"strategies" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"telegram_chat_id" varchar(64),
	"telegram_chat_name" varchar(255)
);
--> statement-breakpoint
ALTER TABLE "signals" ADD COLUMN "risk_pct" numeric(6, 3);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_audit_log_at" ON "audit_log" ("at");