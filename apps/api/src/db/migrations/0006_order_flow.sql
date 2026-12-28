CREATE TABLE IF NOT EXISTS "order_flow_1m" (
	"time" timestamp with time zone NOT NULL,
	"pair" varchar(20) NOT NULL,
	"mid" double precision,
	"spread_pct" real,
	"bid_depth" real,
	"ask_depth" real,
	"bid_depth_1pct" real,
	"ask_depth_1pct" real,
	"bid_wall_price" double precision,
	"bid_wall_size" real,
	"ask_wall_price" double precision,
	"ask_wall_size" real,
	"buy_volume" double precision NOT NULL,
	"sell_volume" double precision NOT NULL,
	"trades" integer NOT NULL,
	"seconds" smallint NOT NULL,
	CONSTRAINT "order_flow_1m_pair_time_pk" PRIMARY KEY("pair","time")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "order_flow_1s" (
	"time" timestamp with time zone NOT NULL,
	"pair" varchar(20) NOT NULL,
	"mid" double precision,
	"spread_pct" real,
	"bid_depth" real,
	"ask_depth" real,
	"bid_depth_1pct" real,
	"ask_depth_1pct" real,
	"bid_wall_price" double precision,
	"bid_wall_size" real,
	"ask_wall_price" double precision,
	"ask_wall_size" real,
	"buy_volume" double precision NOT NULL,
	"sell_volume" double precision NOT NULL,
	"trades" integer NOT NULL,
	CONSTRAINT "order_flow_1s_pair_time_pk" PRIMARY KEY("pair","time")
);
--> statement-breakpoint
ALTER TABLE "market_data" ADD COLUMN "taker_buy_volume" numeric(30, 8);