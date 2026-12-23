CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"privy_user_id" text NOT NULL,
	"wallet_id" text NOT NULL,
	"address" text NOT NULL,
	"funding_hash" text,
	"funding_stroops" text,
	"funded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_privy_user_id_unique" UNIQUE("privy_user_id"),
	CONSTRAINT "users_wallet_id_unique" UNIQUE("wallet_id"),
	CONSTRAINT "users_address_unique" UNIQUE("address")
);
