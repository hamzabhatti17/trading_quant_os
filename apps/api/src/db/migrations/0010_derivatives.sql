CREATE TABLE IF NOT EXISTS "derivatives_1m" (
	"time" timestamp with time zone NOT NULL,
	"pair" varchar(20) NOT NULL,
	"mark_price" double precision,
	"index_price" double precision,
	"funding_rate" real,
	"next_funding_at" timestamp with time zone,
	"mark_seconds" smallint NOT NULL,
	"open_interest" double precision,
	"liq_long_qty" double precision NOT NULL,
	"liq_short_qty" double precision NOT NULL,
	"liq_long_usd" double precision NOT NULL,
	"liq_short_usd" double precision NOT NULL,
	"liq_count" integer NOT NULL,
	CONSTRAINT "derivatives_1m_pair_time_pk" PRIMARY KEY("pair","time")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "funding_rates" (
	"time" timestamp with time zone NOT NULL,
	"pair" varchar(20) NOT NULL,
	"rate" real NOT NULL,
	"mark_price" double precision,
	CONSTRAINT "funding_rates_pair_time_pk" PRIMARY KEY("pair","time")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "liquidations" (
	"time" timestamp with time zone NOT NULL,
	"pair" varchar(20) NOT NULL,
	"side" varchar(5) NOT NULL,
	"price" double precision NOT NULL,
	"qty" double precision NOT NULL,
	"usd" real NOT NULL,
	CONSTRAINT "liquidations_pair_time_side_price_pk" PRIMARY KEY("pair","time","side","price")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "liquidations_time_idx" ON "liquidations" ("time");