CREATE TABLE "categories" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'EXPENSE' NOT NULL,
	"color" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "installment_plans" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"category_id" text,
	"description" text NOT NULL,
	"total_amount_cents" bigint NOT NULL,
	"installment_count" integer NOT NULL,
	"start_date" date NOT NULL,
	"created_by_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payee_rules" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"normalized_pattern" text NOT NULL,
	"display_payee" text NOT NULL,
	"category_id" text NOT NULL,
	"hit_count" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "occurred_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "ledger_entries" SET "occurred_at" = "created_at";--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "category_id" text;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "status" text DEFAULT 'CLEARED' NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "installment_plan_id" text;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "installment_index" integer;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "installment_total" integer;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "transfer_group_id" text;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "import_hash" text;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "attachment_ref" text;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payee_rules" ADD CONSTRAINT "payee_rules_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payee_rules" ADD CONSTRAINT "payee_rules_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "categories_workspace_name_idx" ON "categories" USING btree ("workspace_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "payee_rules_workspace_pattern_idx" ON "payee_rules" USING btree ("workspace_id","normalized_pattern");--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_installment_plan_id_installment_plans_id_fk" FOREIGN KEY ("installment_plan_id") REFERENCES "public"."installment_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_entries_account_import_hash_idx" ON "ledger_entries" USING btree ("account_id","import_hash") WHERE "ledger_entries"."import_hash" is not null;
