CREATE TABLE IF NOT EXISTS "push_devices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "push_token" varchar(200) NOT NULL UNIQUE,
  "platform" varchar(10) NOT NULL,
  "app_version" varchar(20),
  "is_active" boolean NOT NULL DEFAULT true,
  "registered_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen_at" timestamp with time zone NOT NULL DEFAULT now()
);
