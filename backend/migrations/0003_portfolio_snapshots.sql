CREATE TABLE "portfolio_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "portfolio_snapshots_address_at" ON "portfolio_snapshots" USING btree ("address","at");