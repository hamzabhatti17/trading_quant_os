CREATE TABLE IF NOT EXISTS "exchange_account" (
	"id" integer PRIMARY KEY NOT NULL,
	"key_enc" text,
	"secret_enc" text,
	"key_hint" varchar(8),
	"enabled" boolean DEFAULT false NOT NULL,
	"enabled_at" timestamp with time zone,
	"frozen_reason" text,
	"strategy_ids" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "exchange_trades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"signal_id" uuid NOT NULL,
	"pair" varchar(20) NOT NULL,
	"direction" varchar(5) NOT NULL,
	"state" varchar(10) NOT NULL,
	"qty" numeric,
	"leverage" integer,
	"limit_price" numeric,
	"sl_price" numeric NOT NULL,
	"tp_price" numeric NOT NULL,
	"filled_qty" numeric,
	"entry_price" numeric,
	"exit_price" numeric,
	"exit_reason" varchar(200),
	"close_reason" varchar(200),
	"close_tries" integer DEFAULT 0 NOT NULL,
	"stop_on_exchange" boolean DEFAULT false NOT NULL,
	"first_trade_id" varchar(30),
	"pnl" numeric,
	"note" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"filled_at" timestamp with time zone,
	"flat_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	CONSTRAINT "exchange_trades_signal_id_unique" UNIQUE("signal_id")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_secret_enc" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_last_step" bigint;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "exchange_trades" ADD CONSTRAINT "exchange_trades_signal_id_signals_id_fk" FOREIGN KEY ("signal_id") REFERENCES "public"."signals"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_exchange_trades_state" ON "exchange_trades" ("state");