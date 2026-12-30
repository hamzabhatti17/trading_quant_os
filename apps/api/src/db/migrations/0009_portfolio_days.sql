CREATE TABLE IF NOT EXISTS "portfolio_days" (
	"strategy" varchar(20) NOT NULL,
	"day" date NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"equity" double precision NOT NULL,
	"price_pnl" double precision NOT NULL,
	"funding_pnl" double precision NOT NULL,
	"costs" double precision NOT NULL,
	"turnover" double precision NOT NULL,
	"positions" jsonb NOT NULL,
	"trades" jsonb NOT NULL,
	"halted" boolean NOT NULL,
	CONSTRAINT "portfolio_days_strategy_day_pk" PRIMARY KEY("strategy","day")
);
