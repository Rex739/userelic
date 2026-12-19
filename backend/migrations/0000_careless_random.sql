CREATE TABLE "assets" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"issuer" text,
	"contract_id" text NOT NULL,
	"decimals" integer NOT NULL,
	"kind" text NOT NULL,
	"provider" text NOT NULL,
	"exposure" text NOT NULL,
	"min_buy" text,
	"notes" text DEFAULT '' NOT NULL,
	"capabilities" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flow_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"flow_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"signing" jsonb,
	"result" jsonb,
	"error" jsonb,
	"next_check_at" timestamp with time zone,
	CONSTRAINT "flow_steps_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "flow_steps_flow_id_position_unique" UNIQUE("flow_id","position")
);
--> statement-breakpoint
CREATE TABLE "flows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"type" text NOT NULL,
	"market_id" text,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text NOT NULL,
	"current_step" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"side" text NOT NULL,
	"asset_id" text NOT NULL,
	"amount_in" text NOT NULL,
	"amount_out" text NOT NULL,
	"min_out" text NOT NULL,
	"price_impact_pct" text NOT NULL,
	"fees" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"raw" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"chain" text NOT NULL,
	"kind" text NOT NULL,
	"hash" text,
	"xdr_hash" text,
	"status" text NOT NULL,
	"quote_id" uuid,
	"flow_step_id" uuid,
	"result" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transactions_hash_unique" UNIQUE("hash"),
	CONSTRAINT "transactions_xdr_hash_unique" UNIQUE("xdr_hash")
);
--> statement-breakpoint
ALTER TABLE "flow_steps" ADD CONSTRAINT "flow_steps_flow_id_flows_id_fk" FOREIGN KEY ("flow_id") REFERENCES "public"."flows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_flow_step_id_flow_steps_id_fk" FOREIGN KEY ("flow_step_id") REFERENCES "public"."flow_steps"("id") ON DELETE no action ON UPDATE no action;