CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apikey" (
	"id" text PRIMARY KEY NOT NULL,
	"config_id" text DEFAULT 'default' NOT NULL,
	"name" text,
	"start" text,
	"reference_id" text NOT NULL,
	"prefix" text,
	"key" text NOT NULL,
	"refill_interval" integer,
	"refill_amount" integer,
	"last_refill_at" timestamp,
	"enabled" boolean DEFAULT true,
	"rate_limit_enabled" boolean DEFAULT true,
	"rate_limit_time_window" integer DEFAULT 60000,
	"rate_limit_max" integer DEFAULT 120,
	"request_count" integer DEFAULT 0,
	"remaining" integer,
	"last_request" timestamp,
	"expires_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"permissions" text,
	"metadata" text
);
--> statement-breakpoint
CREATE TABLE "auth_rate_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL,
	CONSTRAINT "auth_rate_limit_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "passkey" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"public_key" text NOT NULL,
	"user_id" text NOT NULL,
	"credential_id" text NOT NULL,
	"counter" integer NOT NULL,
	"device_type" text NOT NULL,
	"backed_up" boolean NOT NULL,
	"transports" text,
	"created_at" timestamp,
	"aaguid" text
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hub_node" (
	"sha256" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"manifest" jsonb NOT NULL,
	"manifest_verified" boolean DEFAULT false NOT NULL,
	"size_bytes" integer NOT NULL,
	"module" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "hub_node_sha256_format" CHECK ("hub_node"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "hub_node_size_bytes_range" CHECK ("hub_node"."size_bytes" between 1 and 4194304)
);
--> statement-breakpoint
CREATE TABLE "hub_pipeline" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"pipeline" jsonb NOT NULL,
	"tool" jsonb,
	"visibility" text DEFAULT 'public' NOT NULL,
	"fork_of" uuid,
	"star_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "hub_pipeline_slug_unique" UNIQUE("slug"),
	CONSTRAINT "hub_pipeline_visibility_check" CHECK ("hub_pipeline"."visibility" in ('public', 'unlisted')),
	CONSTRAINT "hub_pipeline_star_count_nonnegative" CHECK ("hub_pipeline"."star_count" >= 0),
	CONSTRAINT "hub_pipeline_slug_format" CHECK ("hub_pipeline"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "hub_pipeline_title_length" CHECK (char_length("hub_pipeline"."title") between 1 and 80),
	CONSTRAINT "hub_pipeline_description_length" CHECK (char_length("hub_pipeline"."description") <= 500)
);
--> statement-breakpoint
CREATE TABLE "hub_star" (
	"user_id" text NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hub_star_user_id_pipeline_id_pk" PRIMARY KEY("user_id","pipeline_id")
);
--> statement-breakpoint
CREATE TABLE "rate_limit" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "rate_limit_key_window_start_pk" PRIMARY KEY("key","window_start"),
	CONSTRAINT "rate_limit_count_positive" CHECK ("rate_limit"."count" > 0)
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apikey" ADD CONSTRAINT "apikey_reference_id_user_id_fk" FOREIGN KEY ("reference_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkey" ADD CONSTRAINT "passkey_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_node" ADD CONSTRAINT "hub_node_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_pipeline" ADD CONSTRAINT "hub_pipeline_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_pipeline" ADD CONSTRAINT "hub_pipeline_fork_of_hub_pipeline_id_fk" FOREIGN KEY ("fork_of") REFERENCES "public"."hub_pipeline"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_star" ADD CONSTRAINT "hub_star_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_star" ADD CONSTRAINT "hub_star_pipeline_id_hub_pipeline_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "public"."hub_pipeline"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_userId_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "apikey_configId_idx" ON "apikey" USING btree ("config_id");--> statement-breakpoint
CREATE INDEX "apikey_referenceId_idx" ON "apikey" USING btree ("reference_id");--> statement-breakpoint
CREATE INDEX "apikey_key_idx" ON "apikey" USING btree ("key");--> statement-breakpoint
CREATE INDEX "passkey_userId_idx" ON "passkey" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "passkey_credentialID_idx" ON "passkey" USING btree ("credential_id");--> statement-breakpoint
CREATE INDEX "session_userId_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "hub_node_owner_idx" ON "hub_node" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "hub_node_created_idx" ON "hub_node" USING btree ("created_at","sha256");--> statement-breakpoint
CREATE INDEX "hub_node_name_trgm_idx" ON "hub_node" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "hub_pipeline_owner_idx" ON "hub_pipeline" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "hub_pipeline_fork_of_idx" ON "hub_pipeline" USING btree ("fork_of");--> statement-breakpoint
CREATE INDEX "hub_pipeline_created_idx" ON "hub_pipeline" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "hub_pipeline_stars_idx" ON "hub_pipeline" USING btree ("star_count","created_at","id");--> statement-breakpoint
CREATE INDEX "hub_pipeline_title_trgm_idx" ON "hub_pipeline" USING gin ("title" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "hub_pipeline_description_trgm_idx" ON "hub_pipeline" USING gin ("description" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "hub_star_pipeline_idx" ON "hub_star" USING btree ("pipeline_id");--> statement-breakpoint
CREATE INDEX "rate_limit_window_start_idx" ON "rate_limit" USING btree ("window_start");
